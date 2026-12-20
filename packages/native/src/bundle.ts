import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, realpath } from 'node:fs/promises';
import { createRequire, isBuiltin } from 'node:module';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type ComputeCrate,
  computeBindings,
  createCompilerHost,
  writeComputeContract,
} from '@joinbud/compiler';
import {
  type AddonPackage,
  addonDiagnostic,
  addonWarning,
  type CompatibilityDiagnostic,
  type CompatibilityPackage,
  type CompatibilityTarget,
  compatibilityReport,
  currentCompatibilityTarget,
  importDiagnostic,
  isServerOnlyFile,
  type NativeRuntime,
  serverOnlyDiagnostic,
} from '@joinbud/native-compat';
import { hostTags as rendererHostTags } from '@joinbud/native-react';
import * as esbuild from 'esbuild';
import ts from 'typescript';
import { compileFunction, maxInput } from './compile.ts';
import { atSource, type NativeDiagnostic, NativeDiagnosticsError } from './diagnostics.ts';

const worker = fileURLToPath(import.meta.resolve('@joinbud/native-react/worker'));
const reactDomShim = fileURLToPath(import.meta.resolve('@joinbud/native-react/react-dom'));
// The built package ships invoke.js; running from src finds the TypeScript source.
const invokeBuilt = fileURLToPath(new URL('invoke.js', import.meta.url));
const invoke = existsSync(invokeBuilt)
  ? invokeBuilt
  : fileURLToPath(new URL('invoke.ts', import.meta.url));

function chain(inputs: esbuild.Metafile['inputs'], start: string, target: string): string[] {
  const queue = [[start]];
  const seen = new Set([start]);
  for (const path of queue) {
    const current = path[path.length - 1];
    if (current === target) return path;
    for (const { path: next, external } of inputs[current]?.imports ?? []) {
      if (!external && !seen.has(next)) {
        seen.add(next);
        queue.push([...path, next]);
      }
    }
  }
  return [start, target];
}

async function readPackage(directory: string): Promise<CompatibilityPackage | undefined> {
  try {
    const { name, version } = JSON.parse(
      await readFile(resolve(directory, 'package.json'), 'utf8'),
    ) as {
      name?: unknown;
      version?: unknown;
    };
    if (typeof name === 'string' && typeof version === 'string') return { name, version };
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
}

async function importedPackages(
  root: string,
  inputs: esbuild.Metafile['inputs'],
  addons: ReadonlyMap<string, CompatibilityPackage>,
) {
  const packages = new Map<string, CompatibilityPackage & { entrypoints: Set<string> }>();
  const directories = new Map<string, Promise<CompatibilityPackage | undefined>>();
  function inDirectory(path: string): Promise<CompatibilityPackage | undefined> {
    if (!path.includes(`${sep}node_modules${sep}`)) return Promise.resolve(undefined);
    let pkg = directories.get(path);
    if (!pkg) {
      pkg = readPackage(path).then((found) => found ?? inDirectory(dirname(path)));
      directories.set(path, pkg);
    }
    return pkg;
  }
  for (const edge of Object.values(inputs).flatMap(({ imports }) => imports)) {
    const pkg = edge.external
      ? addons.get(edge.path)
      : /^[\w-]{2,}:/.test(edge.path)
        ? undefined
        : await inDirectory(dirname(resolve(root, edge.path)));
    if (!pkg) continue;
    const key = `${pkg.name}@${pkg.version}`;
    const record = packages.get(key) ?? { ...pkg, entrypoints: new Set<string>() };
    if (edge.original) record.entrypoints.add(edge.original);
    if (edge.external) record.entrypoints.add(edge.path);
    packages.set(key, record);
  }
  return [...packages]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, pkg]) => ({
      ...pkg,
      entrypoints: [...pkg.entrypoints].sort(),
    }));
}

type ScriptLoader = 'js' | 'jsx' | 'ts' | 'tsx';
const loaders: Partial<Record<string, ScriptLoader>> = {
  '.js': 'js',
  '.jsx': 'jsx',
  '.mjs': 'js',
  '.cjs': 'js',
  '.ts': 'ts',
  '.tsx': 'tsx',
  '.mts': 'ts',
  '.cts': 'ts',
};
const hostTags = new Set<string>(rendererHostTags);
const diagnosticStub = { contents: 'module.exports = {};', loader: 'js' } as const;

function resolveDependency(specifier: string, from: string): string | undefined {
  try {
    return createRequire(from).resolve(specifier);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'MODULE_NOT_FOUND'))
      throw error;
  }
}

// Loaders that locate a compiled `.node` binary at run time, which bundling would break.
const addonLoaders = [
  'bindings',
  'node-gyp-build',
  'node-gyp-build-optional-packages',
  'prebuild-install',
  '@mapbox/node-pre-gyp',
  'node-pre-gyp',
];

async function containsBinary(directory: string, depth: number): Promise<boolean> {
  let entries: import('node:fs').Dirent[];
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith('.node')) return true;
  }
  if (depth === 0) return false;
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
      if (await containsBinary(join(directory, entry.name), depth - 1)) return true;
    }
  }
  return false;
}

/** The package a bare specifier names, found from the importing file the way Node finds it. */
async function addonPackage(
  specifier: string,
  importer: string,
  cache: Map<string, Promise<AddonPackage | undefined>>,
): Promise<AddonPackage | undefined> {
  const parts = specifier.split('/');
  const name = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  for (let dir = dirname(importer); ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) {
      let found = cache.get(candidate);
      if (!found) {
        found = (async () => {
          const manifest = JSON.parse(await readFile(join(candidate, 'package.json'), 'utf8'));
          const dependencies = Object.keys({
            ...manifest.dependencies,
            ...manifest.optionalDependencies,
          });
          const addon =
            manifest.gypfile === true ||
            manifest.binary !== undefined ||
            dependencies.some((dependency) => addonLoaders.includes(dependency)) ||
            existsSync(join(candidate, 'binding.gyp')) ||
            (await containsBinary(candidate, 3));
          if (!addon) return undefined;
          return { name, version: manifest.version, os: manifest.os, cpu: manifest.cpu };
        })();
        cache.set(candidate, found);
      }
      return found;
    }
    if (dir === dirname(dir)) return undefined;
  }
}

async function locatedImport(
  file: string,
  specifier: string,
  issue: CompatibilityDiagnostic,
  importChain: string[],
  overlays: ReadonlyMap<string, string>,
): Promise<NativeDiagnostic> {
  const message = `${issue.message}\nImport chain: ${importChain.join(' -> ')}`;
  const text = overlays.get(file) ?? (await readFile(file, 'utf8'));
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  function find(node: ts.Node): ts.StringLiteralLike | undefined {
    let imported: ts.Expression | undefined;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
      imported = node.moduleSpecifier;
    if (ts.isExternalModuleReference(node)) imported = node.expression;
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword || isRequire(node))
    ) {
      [imported] = node.arguments;
    }
    if (imported && ts.isStringLiteralLike(imported) && imported.text === specifier)
      return imported;
    return ts.forEachChild(node, find);
  }
  const literal = find(source);
  return atSource(source, literal?.getStart(source) ?? 0, literal?.end ?? 0, issue.code, message);
}

function isRequire(call: ts.CallExpression): boolean {
  return ts.isIdentifier(call.expression) && call.expression.text === 'require';
}

function checkApplication(
  file: string,
  text: string,
  loader: ScriptLoader,
  isEntry: boolean,
): NativeDiagnostic[] {
  const kinds = {
    js: ts.ScriptKind.JS,
    jsx: ts.ScriptKind.JSX,
    ts: ts.ScriptKind.TS,
    tsx: ts.ScriptKind.TSX,
  };
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kinds[loader]);
  const diagnostics: NativeDiagnostic[] = [];

  function report(node: ts.Node, code: string, message: string) {
    diagnostics.push(atSource(source, node.getStart(source), node.end, code, message));
  }

  function visit(node: ts.Node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      // Any HTML or SVG tag renders; only the native widget names are a closed set.
      if (
        (tag.startsWith('native-') && !hostTags.has(tag)) ||
        ts.isJsxNamespacedName(node.tagName)
      ) {
        report(node.tagName, 'NATIVE_HOST_TAG', `Unsupported GPUI element <${tag}>`);
      }
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments;
      if (!specifier || !ts.isStringLiteralLike(specifier)) {
        report(node, 'NATIVE_DYNAMIC_IMPORT', 'Use a string literal for a native dynamic import');
      }
    }
    if (ts.isCallExpression(node) && isRequire(node)) {
      const [specifier] = node.arguments;
      if (!specifier || !ts.isStringLiteralLike(specifier)) {
        report(node, 'NATIVE_DYNAMIC_REQUIRE', 'Use a string literal for a native require call');
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(source);
  if (
    isEntry &&
    !source.statements.some(
      (statement) =>
        (ts.isExportAssignment(statement) && !statement.isExportEquals) ||
        (ts.canHaveModifiers(statement) &&
          ts
            .getModifiers(statement)
            ?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)) ||
        (ts.isExportDeclaration(statement) &&
          statement.exportClause &&
          ts.isNamedExports(statement.exportClause) &&
          statement.exportClause.elements.some((element) => element.name.text === 'default')),
    )
  ) {
    diagnostics.push(
      atSource(
        source,
        0,
        0,
        'NATIVE_ENTRY',
        'The native React entry needs a default component export',
      ),
    );
  }
  return diagnostics;
}

function bundleDiagnostic(
  root: string,
  entry: string,
  { location, text }: esbuild.Message,
): NativeDiagnostic {
  const fallback = { file: entry, line: 1, column: 1, code: 'NATIVE_RESOLVE', message: text };
  if (!location?.file) return fallback;
  const line = Buffer.from(location.lineText ?? '');
  const column = line.subarray(0, location.column).toString().length + 1;
  const endColumn = line.subarray(0, location.column + location.length).toString().length + 1;
  return {
    ...fallback,
    file: resolve(root, location.file),
    line: location.line,
    column,
    endColumn,
  };
}

/** What the worker runs on and which Rust compute crates it calls. */
export interface BundleOptions {
  /** Runtime of the worker. Defaults to `node`. */
  runtime?: NativeRuntime;
  /** Absolute directories of the application's compute crates. */
  compute?: readonly string[];
}

const targets = new Map<NativeRuntime, CompatibilityTarget>();

/** The runtime and machine the worker will run on, asked of the runtime itself when this
 * process is another one. */
function runtimeTarget(runtime: NativeRuntime): CompatibilityTarget {
  const here = currentCompatibilityTarget();
  if (here.runtime === runtime) return here;
  let target = targets.get(runtime);
  if (!target) {
    const result = spawnSync(
      process.env.JOINBUD_NATIVE_RUNTIME ?? runtime,
      [
        '-e',
        'console.log(JSON.stringify([process.versions.bun ?? process.versions.node, process.versions.modules, process.versions.napi ?? ""]))',
      ],
      { encoding: 'utf8', timeout: 10_000 },
    );
    const [version, modules, napi] =
      result.status === 0 ? JSON.parse(result.stdout) : ['unknown', '', ''];
    target = { ...here, runtime, version, modules, napi };
    targets.set(runtime, target);
  }
  return target;
}

const computePrefix = 'virtual:joinbud/compute/';
const computeProcess = 'joinbud:compute-process';
// Bindings import @joinbud/compute from this package's own dependencies.
const ownDirectory = fileURLToPath(new URL('.', import.meta.url));

async function crateFingerprint(root: string): Promise<string> {
  const hash = createHash('sha256');
  async function visit(dir: string) {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'target' && !entry.name.startsWith('.')) await visit(path);
      } else if (/\.rs$|^Cargo\.(toml|lock)$/.test(entry.name)) {
        hash.update(path).update(await readFile(path));
      }
    }
  }
  await visit(root);
  return hash.digest('hex');
}

/** Read each compute crate's contract and write its TypeScript declarations. */
async function discoverCompute(root: string, crates: readonly string[]) {
  if (!crates.length) return [];
  const host = createCompilerHost({ binary: process.env.JOINBUD_COMPILER });
  try {
    const build = host.beginBuild();
    const found: (ComputeCrate & { fingerprint: string })[] = [];
    for (const crate of crates) {
      const contract = await host.discoverCompute(crate, build);
      for (const d of contract.diagnostics) {
        console.warn(`${relative(root, crate)}/${d.file}: ${d.item} is not exported: ${d.message}`);
      }
      if (found.some(({ found: other }) => other.module === contract.module)) {
        throw new Error(`Two compute crates are named ${contract.module}`);
      }
      const record = { root: crate, found: contract, fingerprint: await crateFingerprint(crate) };
      await writeComputeContract(root, record);
      found.push(record);
    }
    return found;
  } finally {
    host.close();
  }
}

export async function bundle(
  project: string,
  entryFile: string,
  nativeFile?: string,
  overlays: ReadonlyMap<string, string> = new Map(),
  { runtime = 'node', compute = [] }: BundleOptions = {},
) {
  const [root, entry, native] = await Promise.all([
    realpath(project),
    realpath(entryFile),
    nativeFile ? realpath(nativeFile) : undefined,
  ]);
  const source = native && relative(root, native);
  const entryName = relative(root, entry);
  const diagnostics: NativeDiagnostic[] = [];
  const rejectedImports: { from: string; specifier: string; issue: CompatibilityDiagnostic }[] = [];
  const serverFiles = new Set<string>();
  const target = runtimeTarget(runtime);
  const addonCache = new Map<string, Promise<AddonPackage | undefined>>();
  const addons = new Map<string, AddonPackage>();
  const crates = await discoverCompute(root, compute);
  let compiled: ReturnType<typeof compileFunction> | undefined;
  let compileError: NativeDiagnosticsError | undefined;
  let result: esbuild.BuildResult<{ write: false; metafile: true }>;
  try {
    result = await esbuild.build({
      absWorkingDir: root,
      entryPoints: [worker],
      outfile: 'worker.cjs',
      write: false,
      bundle: true,
      format: 'cjs',
      platform: 'node',
      target: 'node24',
      // Bun resolves the `bun` export condition first; Node never sees it.
      conditions: runtime === 'bun' ? ['bun'] : [],
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"production"' },
      metafile: true,
      logLevel: 'silent',
      plugins: [
        {
          name: 'joinbud-native',
          setup(build: esbuild.PluginBuild) {
            build.onResolve({ filter: /^joinbud:entry$/ }, () => ({ path: entry }));
            // react-dom and react-dom/client become the native renderer's portals and roots.
            build.onResolve({ filter: /^react-dom(?:\/client)?$/ }, () => ({ path: reactDomShim }));
            build.onResolve({ filter: /^react(?:\/|$)/ }, ({ path }) => {
              // React's hooks and the reconciler must share the app's dispatcher.
              const consumer = resolveDependency(path, resolve(root, 'package.json'));
              if (consumer) return { path: consumer };
            });
            build.onResolve({ filter: /^virtual:joinbud\/compute\// }, ({ path }) => ({
              path,
              namespace: 'joinbud-compute',
            }));
            build.onResolve({ filter: /^joinbud:compute-process$/ }, ({ path }) => ({
              path,
              namespace: 'joinbud-compute',
            }));
            build.onLoad({ filter: /.*/, namespace: 'joinbud-compute' }, ({ path }) => {
              if (path === computeProcess) {
                // One persistent process per worker, beside worker.cjs in the build generation.
                return {
                  contents: `import { join } from 'node:path';
import { provideComputeProcess } from '@joinbud/compute/process';
provideComputeProcess(join(__dirname, 'compute-server' + (process.platform === 'win32' ? '.exe' : '')));`,
                  loader: 'js',
                  resolveDir: ownDirectory,
                };
              }
              const name = path.slice(computePrefix.length);
              const crate = crates.find(({ found }) => found.module === name);
              if (!crate) {
                return {
                  errors: [
                    {
                      text: `Unknown compute module "${name}". List its crate in "joinbud": { "compute" } in package.json.`,
                    },
                  ],
                };
              }
              return {
                contents: `import ${JSON.stringify(computeProcess)};\n${computeBindings(crate.found, undefined)}`,
                loader: 'js',
                resolveDir: ownDirectory,
              };
            });
            build.onResolve({ filter: /.*/ }, async ({ path, importer, namespace }) => {
              if (namespace === 'joinbud-compute') return;
              if (runtime === 'bun' && (path === 'bun' || path.startsWith('bun:'))) {
                return { path, external: true };
              }
              let issue = importDiagnostic(path, runtime);
              if (
                !issue &&
                importer &&
                !isBuiltin(path) &&
                /^(?:@[^/]+\/)?[^./@][^:]*$/.test(path)
              ) {
                const pkg = await addonPackage(path, importer, addonCache);
                if (pkg) {
                  issue = addonDiagnostic(pkg, target);
                  if (!issue) {
                    addons.set(path, pkg);
                    return { path, external: true };
                  }
                }
              }
              if (issue) {
                rejectedImports.push({ from: importer || entry, specifier: path, issue });
                return { path, namespace: 'joinbud-rejected-import' };
              }
            });
            build.onLoad(
              { filter: /.*/, namespace: 'joinbud-rejected-import' },
              () => diagnosticStub,
            );
            build.onLoad(
              { filter: /\.[cm]?[jt]sx?$|\.css$|\.server\.[^/\\]+$/ },
              async ({ path }) => {
                const local = relative(root, path);
                const isProjectFile =
                  local !== '..' &&
                  !local.startsWith(`..${sep}`) &&
                  !isAbsolute(local) &&
                  !local.split(sep).includes('node_modules');
                if (!isProjectFile && path !== native && path !== entry) return;

                if (isServerOnlyFile(path)) {
                  serverFiles.add(path);
                  return diagnosticStub;
                }

                if (path.endsWith('.css')) return { contents: '', loader: 'empty' };
                const loader = loaders[extname(path)];
                if (!loader) return;
                const text = overlays.get(path) ?? (await readFile(path, 'utf8'));
                if (path !== native || source === undefined) {
                  diagnostics.push(...checkApplication(path, text, loader, path === entry));
                  return { contents: text, loader, resolveDir: dirname(path) };
                }
                try {
                  compiled = compileFunction(source, text);
                } catch (error) {
                  if (!(error instanceof NativeDiagnosticsError)) throw error;
                  compileError = error;
                  // Keep collecting the importer graph. This stub is never written out.
                  return diagnosticStub;
                }
                const bridge = compiled.name === 'invoke' ? 'invokeNative' : 'invoke';
                return {
                  contents: `import { invoke as ${bridge} } from ${JSON.stringify(invoke)};
              export function ${compiled.name}(...args) {
                return ${bridge}(args, ${compiled.arity}, ${maxInput});
              }`,
                  loader: 'js',
                };
              },
            );
          },
        },
      ],
    });
  } catch (error) {
    if (!(error instanceof Error && 'errors' in error && Array.isArray(error.errors))) throw error;
    throw new NativeDiagnosticsError([
      ...diagnostics,
      ...(error.errors as esbuild.Message[]).map((item) => bundleDiagnostic(root, entry, item)),
    ]);
  }
  const inputs = result.metafile.inputs;
  for (const item of diagnostics) {
    if (item.code === 'NATIVE_DYNAMIC_IMPORT' || item.code === 'NATIVE_DYNAMIC_REQUIRE') {
      item.message += `\nImport chain: ${chain(inputs, entryName, relative(root, item.file)).join(' -> ')}`;
    }
  }
  for (const { from, specifier, issue } of rejectedImports) {
    const importChain = [...chain(inputs, entryName, relative(root, from)), specifier];
    diagnostics.push(await locatedImport(from, specifier, issue, importChain, overlays));
  }
  for (const path of serverFiles) {
    const target = relative(root, path);
    const importChain = chain(inputs, entryName, target);
    const importer = importChain[importChain.length - 2];
    const specifier =
      inputs[importer]?.imports.find((edge) => edge.path === target)?.original ?? target;
    diagnostics.push(
      await locatedImport(
        importer ? resolve(root, importer) : path,
        specifier,
        serverOnlyDiagnostic(target),
        importChain,
        overlays,
      ),
    );
  }
  if (native && source !== undefined && compileError) {
    const importChain = chain(inputs, entryName, source).join(' -> ');
    diagnostics.push(
      ...compileError.diagnostics.map((item) => ({
        ...item,
        file: native,
        message: `${item.message}\nImport chain: ${importChain}`,
      })),
    );
  }
  if (native && !compiled && !compileError) {
    diagnostics.push({
      file: native,
      line: 1,
      column: 1,
      code: 'NATIVE_UNUSED_MODULE',
      message: `Native module ${source} is not imported by ${entryName}`,
    });
  }
  if (result.outputFiles.length !== 1) {
    diagnostics.push({
      file: entry,
      line: 1,
      column: 1,
      code: 'NATIVE_ASSET',
      message: 'This preview accepts native style inputs and a single JavaScript bundle',
    });
  }
  if (diagnostics.length) {
    diagnostics.sort(
      (a, b) =>
        a.file.localeCompare(b.file) ||
        a.line - b.line ||
        a.column - b.column ||
        a.code.localeCompare(b.code),
    );
    throw new NativeDiagnosticsError(diagnostics);
  }
  const inputFiles = Object.keys(inputs);
  const edges = Object.values(inputs).flatMap(({ imports }) => imports);
  const packages = await importedPackages(root, inputs, addons);
  const addonPackages = [...new Map([...addons.values()].map((pkg) => [pkg.name, pkg])).values()];
  return {
    worker: result.outputFiles[0].contents,
    compiled,
    inputs: inputFiles,
    javascriptEntries: inputFiles
      .filter((path) => path !== source && !path.endsWith('.css'))
      .sort(),
    javascriptPackages: packages.map(({ name, version }) => ({ name, version })),
    compatibility: compatibilityReport({
      packages,
      imports: edges.filter(({ external }) => external).map(({ path }) => path),
      profile: native || crates.length ? 'hybrid' : 'compatibility',
      addons: addonPackages.map(({ name }) => name),
      target,
    }),
    warnings: addonPackages.map((pkg) => addonWarning(pkg, target)),
    runtime,
    compute: crates.map(({ root: crate, found, fingerprint }) => ({
      root: crate,
      module: found.module,
      exports: found.exports.map(({ id }) => id),
      fingerprint,
    })),
    externalImports: [
      ...new Set(edges.filter(({ external }) => external).map(({ path }) => path)),
    ].sort(),
  };
}
