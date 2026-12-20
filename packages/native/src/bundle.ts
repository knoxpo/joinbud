import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type CompatibilityDiagnostic,
  type CompatibilityPackage,
  compatibilityReport,
  currentCompatibilityTarget,
  importDiagnostic,
  isServerOnlyFile,
  nativeAddon,
  qualifyNativeAddon,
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
  addon?: CompatibilityPackage,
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
      ? edge.path === addon?.name
        ? addon
        : undefined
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

async function addonResolution(root: string) {
  const resolved = resolveDependency(nativeAddon, resolve(root, 'package.json'));
  if (!resolved || extname(resolved) !== '.node') return;
  const path = await realpath(resolved);
  const pkg = await readPackage(dirname(path));
  if (pkg?.name !== nativeAddon) return;
  const qualification = qualifyNativeAddon(nativeAddon, pkg.version);
  if (!qualification) return;
  const hash = createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
  if (hash === qualification.sha256) return { path, pkg };
}

async function resolvesAddonFrom(path: string, importer: string) {
  const resolved = resolveDependency(nativeAddon, importer);
  return resolved !== undefined && path === (await realpath(resolved));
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

export async function bundle(
  project: string,
  entryFile: string,
  nativeFile?: string,
  overlays: ReadonlyMap<string, string> = new Map(),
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
  let addon: ReturnType<typeof addonResolution> | undefined;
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
            build.onResolve({ filter: /.*/ }, async ({ path, importer }) => {
              let issue = importDiagnostic(path);
              if (path === nativeAddon) {
                addon ??= addonResolution(root);
                const resolved = await addon;
                if (resolved && (await resolvesAddonFrom(resolved.path, importer || entry))) {
                  return { path, external: true };
                }
                const { version, platform, arch } = currentCompatibilityTarget();
                issue = {
                  code: 'NATIVE_COMPAT_ADDON',
                  message: `Native addon ${JSON.stringify(path)} lacks a matching verified binary in the project dependencies for ${platform}/${arch} runtime ${version}.`,
                };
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
  const packages = await importedPackages(root, inputs, (await addon)?.pkg);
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
      profile: native ? 'hybrid' : 'compatibility',
    }),
    externalImports: [
      ...new Set(edges.filter(({ external }) => external).map(({ path }) => path)),
    ].sort(),
  };
}
