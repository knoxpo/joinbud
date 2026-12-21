/** Bun bundler integration: the Joinbud compiler, route generation and build receipts. */

import { createHash, randomUUID } from 'node:crypto';
import { watch } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import {
  type AotOption,
  aotAreas,
  aotReport,
  buildComputeEntry,
  type CompilerHost,
  type CompilerOptions,
  type CompilerTransform,
  type ComputeCompileOptions,
  type ComputeCrate,
  computeBindings,
  computeDevBindings,
  createCompilerHost,
  formUnits,
  type ImportUse,
  liveComputeExports,
  type ProviderDecision,
  routeTableJit,
  routeUnits,
  writeComputeContract,
} from '@joinbud/compiler';
import { formatDiagnostics, lower as lowerDecorators } from '@joinbud/decorators/lower';
import type { BuildConfig, BuildOutput, BunPlugin, PluginBuilder } from 'bun';
import { applyEdits, selectRoutePolicies, setInspectFlag } from './transform.ts';

/** Select the native compiler and the application features enabled in this Bun build. */
export interface JoinbudOptions {
  /** Native executable and bounded transport settings for build tooling. */
  compiler?: CompilerOptions;
  /** Publish the saved route contract configured by joinbud.routes.json. */
  routes?: boolean;
  /** Lower opted-in components and emit a provider decisions report for the production bundle. */
  transforms?: boolean;
  /**
   * Lower `@decorator` on plain functions with `@joinbud/decorators` before any other step.
   * Decorated modules fail to parse without it.
   */
  decorators?: boolean;
  /** Application root that holds `joinbud.routes.json` and `.joinbud`. Defaults to the working directory. */
  root?: string;
  /**
   * Keep the runtime inspection hooks that `@joinbud/vite/hmr` turns on for editor tooling.
   * Defaults to false, which removes them from the bundle as a Vite production build does.
   */
  inspect?: boolean;
  /**
   * The application's Rust compute crates, as directories relative to `root`. Each is
   * importable as `virtual:joinbud/compute/<crate name>`. {@link build} compiles one
   * WebAssembly module exporting only the functions that code surviving bundling calls, and so
   * does the plugin on its own in `Bun.build`, by bundling once in memory first. Under Bun's
   * development server the module exports every eligible function. Compiling needs `cargo`
   * and the `wasm32-unknown-unknown` target.
   */
  compute?: readonly string[];
  /**
   * Run Binaryen's `wasm-opt -Os` on the linked WebAssembly module: `true` finds `wasm-opt` on
   * the PATH, a string is the path of the executable. Off by default; when asked for and
   * missing, the build fails.
   */
  computeOptimize?: ComputeCompileOptions['optimize'];
  /**
   * Which framework areas a production build compiles ahead of time (ADR-23): `true` (the
   * default) for all, `false` for none, or `{ router, di, components, forms }` to switch single
   * areas. Bun's development server always uses the run-time (JIT) path. The build records each
   * unit and its mode in `joinbud/compiler-report.json`, which `joinbud analyze` prints.
   */
  aot?: AotOption;
}

const computePrefix = 'virtual:joinbud/compute/';
const computeModule = 'virtual:joinbud/compute-module';

// How `build` steers the plugin through its two passes. Without one the plugin stands alone.
interface Pass {
  /** Undefined in the analysis pass; the ids to link in the final pass. */
  live?: readonly string[];
  crates?: ComputeCrate[];
  artifact?: {
    file: string | null;
    sha256: string;
    bytes: number;
    toolchain: string;
    optimizer?: string;
    lockSha256: string;
    configSha256: string;
  };
  /** Collected while bundling, by absolute path: uses of named imports, exported services. */
  uses?: Map<string, readonly ImportUse[]>;
  services?: Map<string, readonly string[]>;
  /** Exported services proven closed, with the members other modules read (A-31). */
  closed?: Map<string, Record<string, string[]>>;
}

interface Metafile {
  inputs: Record<string, { imports: { path: string; kind: string; entryPoint?: string }[] }>;
}

// A-31 across modules, for `build`. A service is closed when its module is not an entry and
// is only ever imported statically, by modules this plugin compiled, each of which only
// injects the service and reads named members. Bun's metafile says who imports what.
function closedServices(meta: Metafile, pass: Pass, root: string, entries: readonly string[]) {
  const closed = new Map<string, Record<string, string[]>>();
  // Input paths are relative to the directory Bun bundled from.
  const base = Object.keys(meta.inputs).some((key) => pass.uses?.has(resolve(root, key)))
    ? root
    : process.cwd();
  for (const [file, names] of pass.services ?? []) {
    if (entries.includes(file)) continue;
    const members = new Map<string, Set<string>>(names.map((n) => [n, new Set()]));
    for (const [key, input] of Object.entries(meta.inputs)) {
      for (const edge of input.imports) {
        if (resolve(base, edge.entryPoint ?? edge.path) !== file) continue;
        const importer = resolve(base, key);
        const uses = pass.uses?.get(importer);
        // Loaded on demand, or by a module the compiler never saw: anything may happen to it.
        if (edge.kind !== 'import-statement' || !uses) {
          members.clear();
          continue;
        }
        for (const use of uses) {
          let target: string | undefined;
          try {
            target = Bun.resolveSync(use.source, dirname(importer));
          } catch {
            // Not a file: a package or virtual module, which cannot be this one.
          }
          if (target !== file) continue;
          if (use.name === '*') members.clear();
          else if (use.escape || !use.members) members.delete(use.name);
          else for (const m of use.members) members.get(use.name)?.add(m);
        }
      }
    }
    if (members.size)
      closed.set(file, Object.fromEntries([...members].map(([n, m]) => [n, [...m].sort()])));
  }
  return closed;
}

// The compute exports whose ids are still in the bundled code.
async function scan(found: BuildOutput, crates: readonly ComputeCrate[]) {
  const texts = await Promise.all(
    found.outputs.map((o) => (o.kind === 'sourcemap' || o.kind === 'asset' ? '' : o.text())),
  );
  return liveComputeExports(crates, texts.join('\n'));
}

const sourceFile = /\.[cm]?[tj]sx?$/;
const packageFile = /[\\/]node_modules[\\/]@joinbud[\\/][\w-]+[\\/]dist[\\/].+\.js$/;

/**
 * Run the Rust compiler on application sources while Bun bundles them, with the same route
 * generation, transforms and build receipt as `@joinbud/vite`.
 *
 * Works with `Bun.build`, `bun build` and Bun's development server. A browser target compiles for
 * the `client` environment; `bun` and `node` targets compile for `ssr`.
 * @param options - Optional route generation and source instrumentation.
 * @returns A Bun plugin that owns one compiler session per build.
 */
export function joinbud(options: JoinbudOptions = {}): BunPlugin {
  return create(options);
}

function create(options: JoinbudOptions, pass?: Pass): BunPlugin {
  const aot = aotAreas(options.aot); // Reject a misspelt area when the config loads, not at the end of a build.
  return {
    name: 'joinbud',
    setup(builder: PluginBuilder) {
      const config = (builder as { config?: BuildConfig }).config;
      const root = resolve(options.root ?? process.cwd());
      const environment: 'client' | 'ssr' =
        !config?.target || config.target === 'browser' ? 'client' : 'ssr';
      const maximum = options.compiler?.maxPending ?? 32;
      let host: CompilerHost | undefined;
      let generation = '';
      let routeGeneration: string | null = null;
      let routeIds: readonly string[] = [];
      const forms = new Map<string, CompilerTransform['forms']>();
      let inFlight = 0;
      const waiting: (() => void)[] = [];
      const revisions = new Map<string, number>();
      const report = new Map<string, readonly ProviderDecision[]>();
      const crates = new Map<string, ComputeCrate>();
      // JavaScript expression that loads the compiled module, when this build has one.
      let computeSource: string | undefined;
      let inline = '';
      // The live set this plugin found for itself, when no `build` call steers it.
      let alone: readonly string[] | undefined;
      // And the services it proved closed for itself.
      let own: Pass | undefined;
      // Bun's development server names no entry points. There each crate is one module with
      // every export, rebuilt when a Rust file is saved. Its bindings are a real file in
      // `.joinbud/compute/dev`: rewriting that file is what makes Bun hot-replace them.
      const serving = !pass && !config?.entrypoints?.length;
      const devDir = resolve(root, '.joinbud/compute/dev');
      const dev = new Map<string, { generation: number; edits: number }>();
      let devQueue: Promise<unknown> = Promise.resolve();
      // Its own compiler session: the build's session closes when each bundle ends, and a
      // save can arrive between bundles.
      let devHost: CompilerHost | undefined;
      let devBuild = '';
      function devCompiler() {
        if (!devHost) {
          devHost = createCompilerHost(options.compiler);
          devBuild = devHost.beginBuild();
        }
        return devHost;
      }
      async function devPublish(crate: ComputeCrate, generation: number) {
        const { found } = crate;
        const all = found.exports.map((e) => e.id);
        const { bytes } = await buildComputeEntry(
          await devCompiler().computeEntry([crate.root], all, devBuild),
          resolve(devDir, found.module),
          resolve(root, '.joinbud/compute/target'),
          'wasm',
          all,
        );
        await mkdir(devDir, { recursive: true });
        const file = resolve(devDir, `${found.module}-${generation}.wasm`);
        await writeFile(file, bytes);
        await writeComputeContract(root, crate);
        const source =
          environment === 'client'
            ? `() => import(${JSON.stringify(file)}, { with: { type: 'file' } }).then((m) => fetch(m.default))`
            : `() => import('node:fs/promises').then((fs) => fs.readFile(${JSON.stringify(file)}))`;
        await writeFile(
          resolve(devDir, `${found.module}.js`),
          computeDevBindings(found, generation, source),
        );
        // This generation and the one before it, which a page may still be loading.
        for (const old of [generation - 2, generation - 3])
          await rm(resolve(devDir, `${found.module}-${old}.wasm`), { force: true });
      }
      function devWatch(crate: ComputeCrate) {
        const state = { generation: 1, edits: 0 };
        dev.set(crate.found.module, state);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const watcher = watch(crate.root, { recursive: true }, (_event, name) => {
          const parts = String(name ?? '').split(sep);
          if (parts.includes('target') || parts.includes('.joinbud')) return;
          if (!/\.rs$|Cargo\.toml$/.test(String(name))) return;
          // An editor may write a file in several steps; one rebuild for the burst.
          clearTimeout(timer);
          timer = setTimeout(() => {
            const edit = ++state.edits;
            devQueue = devQueue.then(async () => {
              // A newer save is already queued: go straight to it.
              if (edit !== state.edits) return;
              try {
                const found = await devCompiler().discoverCompute(crate.root, devBuild);
                await devPublish({ root: crate.root, found }, state.generation + 1);
                state.generation++;
              } catch (error) {
                // The last good generation keeps answering.
                console.error(
                  `Rust compute did not build; the previous version is still running.\n${String(error).slice(0, 4000)}`,
                );
              }
            });
          }, 50);
        });
        // The development server keeps the process alive, not this.
        watcher.unref();
      }

      // A wide import graph can reach the plugin all at once; respect the native admission limit.
      async function schedule<T>(work: () => Promise<T>): Promise<T> {
        if (inFlight < maximum) inFlight++;
        else {
          if (waiting.length >= 4096)
            throw new Error('Joinbud Bun compiler queue exceeds 4096 waiting modules');
          await new Promise<void>((resume) => waiting.push(resume));
        }
        try {
          return await work();
        } finally {
          const next = waiting.shift();
          if (next) next();
          else inFlight--;
        }
      }
      function compiler() {
        host ??= createCompilerHost(options.compiler);
        return host;
      }

      builder.onStart(async () => {
        if (!(options.routes || options.transforms || options.compute?.length)) return;
        // Each build, and each rebuild of the development server, is a new generation.
        generation = compiler().beginBuild();
        revisions.clear();
        report.clear();
        routeGeneration = null;
        crates.clear();
        computeSource = undefined;
        for (const crate of options.compute ?? []) {
          const crateRoot = resolve(root, crate);
          const build = generation;
          const found = await schedule(() => compiler().discoverCompute(crateRoot, build));
          for (const d of found.diagnostics)
            console.warn(
              `${crate}/${d.file}: ${d.item} is not exported to TypeScript: ${d.message}`,
            );
          if (crates.has(found.module))
            throw new Error(`Two compute crates are named ${found.module}`);
          crates.set(found.module, { root: crateRoot, found });
          await writeComputeContract(root, { root: crateRoot, found });
        }
        const all = [...crates.values()];
        if (pass) pass.crates = all;
        // `build` hands the live set in. Used directly in `Bun.build`, the plugin finds it the
        // same way: bundle once in memory with the same configuration and read what survived.
        // Bun's development server gives no build configuration to repeat, so there every
        // eligible export is linked, as in any development build.
        let live = pass ? pass.live : all.flatMap((c) => c.found.exports.map((e) => e.id));
        alone = undefined;
        if (serving) {
          // Built once; after that the watcher publishes new generations.
          live = [];
          for (const crate of all)
            if (!dev.has(crate.found.module)) {
              await devPublish(crate, 1);
              devWatch(crate);
            }
        }
        if (!pass && all.length && config?.entrypoints?.length) {
          own = undefined;
          const analyse = (analysis: Pass, metafile: boolean) =>
            Bun.build({
              ...config,
              outdir: undefined,
              throw: false,
              ...(metafile && { metafile }),
              plugins: [
                create(options, analysis),
                ...(config.plugins ?? []).filter((p) => p.name !== 'joinbud'),
              ],
            } as BuildConfig);
          const first: Pass = { uses: new Map(), services: new Map() };
          let probe = await analyse(first, true);
          const meta = (probe as { metafile?: Metafile }).metafile;
          // A-31 across modules, as in `build`: prune, then take the live set again.
          const closed =
            probe.success && meta
              ? closedServices(
                  meta,
                  first,
                  root,
                  config.entrypoints.map((entry) => resolve(entry)),
                )
              : undefined;
          if (closed?.size) {
            own = { closed };
            probe = await analyse({ closed }, false);
          }
          // A bundle that does not build is reported by the real build, which follows.
          live = probe.success ? (await scan(probe, all)).map((e) => e.id).sort() : [];
          alone = live;
        }
        if (live?.length) {
          const dir = resolve(root, '.joinbud/compute', environment);
          const build = generation;
          const roots = all.map((c) => c.root);
          const linked = await buildComputeEntry(
            await schedule(() => compiler().computeEntry(roots, live, build)),
            dir,
            resolve(root, '.joinbud/compute/target'),
            'wasm',
            live,
            { optimize: options.computeOptimize },
          );
          const { bytes } = linked;
          const sha256 = createHash('sha256').update(bytes).digest('hex');
          let file: string | null = null;
          if (environment === 'client') {
            // Bun copies a file import into the output and hands back its public path.
            file = resolve(dir, `compute-${sha256.slice(0, 8)}.wasm`);
            await writeFile(file, bytes);
            computeSource = `() => import(${JSON.stringify(file)}, { with: { type: 'file' } }).then((m) => fetch(m.default))`;
          } else {
            // A server may be packed into one file, so its module rides in the bundle.
            inline = bytes.toString('base64');
            computeSource = `() => import(${JSON.stringify(computeModule)}).then((m) => m.default)`;
          }
          if (pass) pass.artifact = { ...linked, file, sha256, bytes: bytes.length };
        }
        if (options.routes) {
          const build = generation;
          const g = await schedule(() => compiler().generateRoutes(root, build));
          routeGeneration = g.revision;
          routeIds = g.routes;
        }
      });

      // PRD 14.5 step 8 for a plugin used on its own: the written bundle must call exactly
      // what was linked.
      (builder as { onEnd?: (done: (result: BuildOutput) => Promise<void>) => void }).onEnd?.(
        async (result) => {
          if (!alone || !result.success) return;
          const ids = (await scan(result, [...crates.values()])).map((e) => e.id).sort();
          if (ids.join() !== alone.join())
            throw new Error(
              `The compute live set changed between the analysis build (${alone.join(', ') || 'none'}) and the final build (${ids.join(', ') || 'none'}).`,
            );
        },
      );

      builder.onResolve({ filter: /^virtual:joinbud\/compute/ }, (args) => ({
        path: args.path,
        namespace: 'joinbud-compute',
      }));
      // Generated bindings live in no directory, so their runtime import resolves from the root.
      builder.onResolve({ filter: /^@joinbud\/compute$/ }, (args) => {
        if (!args.importer.startsWith('virtual:joinbud/compute')) return undefined;
        try {
          return { path: Bun.resolveSync(args.path, root) };
        } catch {
          // Not installed under the root: leave it to the next plugin or to Bun's own error.
          return undefined;
        }
      });
      builder.onLoad({ filter: /.*/, namespace: 'joinbud-compute' }, (args) => {
        if (args.path === computeModule)
          return {
            contents: `export default Uint8Array.from(atob(${JSON.stringify(inline)}), (c) => c.charCodeAt(0));`,
            loader: 'js',
          };
        const name = args.path.slice(computePrefix.length);
        const crate = crates.get(name);
        if (!crate)
          throw new Error(
            `Unknown compute module "${name}". List its crate in the joinbud plugin's compute option.`,
          );
        if (serving)
          return {
            contents: `export * from ${JSON.stringify(resolve(devDir, `${name}.js`))};`,
            loader: 'js',
          };
        return { contents: computeBindings(crate.found, computeSource), loader: 'js' };
      });

      const inspect = options.inspect ?? false;
      builder.onLoad({ filter: packageFile }, async (args) => {
        const code = await readFile(args.path, 'utf8');
        const flagged = setInspectFlag(code, inspect);
        return flagged === code ? undefined : { contents: flagged, loader: 'js' };
      });

      builder.onLoad({ filter: sourceFile }, async (args) => {
        const path = resolve(args.path);
        if (options.routes && path === resolve(root, '.joinbud/routes.ts')) {
          const code = await readFile(path, 'utf8');
          let contents = selectRoutePolicies(code, environment);
          // ADR-23: with the router area off, the router validates routes at run time.
          const jit = !aot.router && routeTableJit(contents);
          if (jit) contents = contents.slice(0, jit.start) + jit.text + contents.slice(jit.end);
          return { contents, loader: args.loader };
        }
        if (!(options.transforms || options.decorators)) return undefined;
        const sourceId = relative(root, path).split(sep).join('/');
        if (
          sourceId.startsWith('../') ||
          sourceId.startsWith('.joinbud/') ||
          sourceId.split('/').includes('node_modules')
        )
          return undefined;
        let code = await readFile(path, 'utf8');
        // Bun runs one onLoad per file, so decorators lower here, ahead of the native transform.
        const lowered = options.decorators
          ? lowerDecorators(path, code, { module: sourceId })
          : null;
        if (lowered?.diagnostics.length)
          throw new Error(formatDiagnostics(path, lowered.diagnostics));
        if (lowered) code = lowered.code;
        if (!options.transforms)
          return lowered ? { contents: code, loader: args.loader } : undefined;
        const revision = (revisions.get(sourceId) ?? 0) + 1;
        revisions.set(sourceId, revision);
        const build = generation || compiler().beginBuild();
        generation = build;
        const result = await schedule(() =>
          compiler().transform({
            sourceId,
            source: code,
            environment,
            sourceRevision: revision,
            buildGeneration: build,
            closed: (pass ?? own)?.closed?.get(path),
          }),
        );
        report.set(sourceId, result.providers);
        pass?.uses?.set(path, result.uses);
        if (result.services.length) pass?.services?.set(path, result.services);
        if (aot.forms && result.forms.length) forms.set(sourceId, result.forms);
        return {
          contents: setInspectFlag(
            applyEdits(code, aot.forms ? [...result.edits, ...result.formPlans] : result.edits),
            inspect,
          ),
          loader: args.loader,
        };
      });

      builder.onEnd(async (result: BuildOutput) => {
        try {
          if (!(options.routes || options.transforms) || !result.success || !config?.outdir) return;
          const outdir = resolve(root, config.outdir);
          const providers = [...report.values()]
            .flat()
            .sort((a, b) => a.key.localeCompare(b.key, 'en'));
          const reportPath = resolve(outdir, 'joinbud/compiler-report.json');
          await mkdir(resolve(outdir, 'joinbud'), { recursive: true });
          await writeFile(
            reportPath,
            JSON.stringify(
              {
                environment,
                generation,
                routeGeneration,
                providers,
                aot: aotReport(options.aot, [
                  ...routeUnits(routeIds),
                  ...formUnits(forms.values()),
                ]),
              },
              null,
              2,
            ),
          );
          // The same receipt `@joinbud/vite` writes, so `joinbud check`, `analyze` and the
          // language server recognize the completed build.
          const dir = resolve(root, '.joinbud');
          await mkdir(dir, { recursive: true });
          const path = resolve(dir, `build-${environment}.json`);
          const temp = `${path}.${randomUUID()}.tmp`;
          try {
            await writeFile(
              temp,
              `${JSON.stringify({
                generation,
                routeGeneration,
                environment,
                report: relative(root, reportPath).split(sep).join('/'),
              })}\n`,
              { flag: 'wx' },
            );
            await rename(temp, path);
          } finally {
            await rm(temp, { force: true });
          }
        } finally {
          // A one-off build ends here. The development server reopens the session on the next
          // rebuild, so an idle server holds no compiler process.
          host?.close();
          host = undefined;
        }
      });
    },
  };
}

/** Options for {@link build}: the Joinbud plugin options plus the Bun build settings to use. */
export interface BuildOptions extends JoinbudOptions {
  /** Entry points, relative to `root`. Defaults to `index.html`, as in a Vite application. */
  entrypoints?: string[];
  /** Output directory, relative to `root`. Defaults to `dist`; it is emptied first. */
  outdir?: string;
  /** Further `Bun.build` settings, such as `define` or extra `plugins`. */
  config?: Omit<BuildConfig, 'entrypoints' | 'outdir'>;
}

/**
 * Bundle an application for production with Bun: the counterpart of `vite build`.
 *
 * Writes the bundle to `dist`, the compiler report and build receipt, and
 * `dist/joinbud/manifest.json`, which `joinbud build`, `preview`, `analyze` and `package` read.
 * @param options - Root, entry points, output directory and Joinbud features.
 * @returns Bun's build output. Throws an `AggregateError` with Bun's messages when the build fails.
 */
export async function build(options: BuildOptions = {}): Promise<BuildOutput> {
  const root = resolve(options.root ?? process.cwd());
  const outdir = resolve(root, options.outdir ?? 'dist');
  const inside = relative(root, outdir);
  if (!inside || inside.startsWith('..') || resolve(root, inside) !== outdir)
    throw new Error('The output directory must be inside the application root');
  const { config = {}, entrypoints = ['index.html'], ...plugin } = options;
  // The directory is emptied first. Never do that to one that holds the sources.
  for (const entry of entrypoints)
    if (!relative(outdir, resolve(root, entry)).startsWith('..'))
      throw new Error(`The output directory contains the entry point ${entry}`);
  const settings = (pass: Pass | undefined, write: boolean) =>
    ({
      target: 'browser',
      minify: true,
      sourcemap: write ? 'linked' : 'none',
      splitting: true,
      ...config,
      // Production React and JSX runtimes, as `vite build` selects.
      define: { 'process.env.NODE_ENV': '"production"', ...config.define },
      jsx: { development: false, ...config.jsx },
      root,
      entrypoints: entrypoints.map((entry) => resolve(root, entry)),
      ...(write && { outdir }),
      throw: false,
      plugins: [create({ ...plugin, root }, pass), ...(config.plugins ?? [])],
    }) as BuildConfig;
  // PRD 14.5: with compute, bundle once in memory to learn which bindings survive, link the
  // module for exactly those, and require the written bundle to agree.
  let pass: Pass | undefined;
  if (options.compute?.length) {
    let analysis: Pass = { uses: new Map(), services: new Map() };
    let probe = await Bun.build({ ...settings(analysis, false), metafile: true } as BuildConfig);
    if (!probe.success) throw new AggregateError(probe.logs, 'Bun build failed');
    const meta = (probe as { metafile?: Metafile }).metafile;
    const closed = meta
      ? closedServices(
          meta,
          analysis,
          root,
          entrypoints.map((entry) => resolve(root, entry)),
        )
      : new Map<string, Record<string, string[]>>();
    if (closed.size) {
      // Pruning members can free compute bindings, so the live set is taken from a second
      // analysis pass with the pruning applied.
      analysis = { closed };
      probe = await Bun.build(settings(analysis, false));
      if (!probe.success) throw new AggregateError(probe.logs, 'Bun build failed');
    }
    const live = (await scan(probe, analysis.crates ?? [])).map((e) => e.id).sort();
    pass = { live, closed };
  }
  await rm(outdir, { recursive: true, force: true });
  const result = await Bun.build(settings(pass, true));
  if (!result.success) throw new AggregateError(result.logs, 'Bun build failed');
  if (pass) {
    const exports = (await scan(result, pass.crates ?? [])).map((e) => ({
      ...e,
      reason: 'retained-code',
    }));
    const ids = exports.map((e) => e.id).sort();
    if (ids.join() !== pass.live?.join()) {
      await rm(outdir, { recursive: true, force: true });
      throw new Error(
        `The compute live set changed between the analysis build (${pass.live?.join(', ') || 'none'}) and the final build (${ids.join(', ') || 'none'}). Nothing was published.`,
      );
    }
    const built = pass.artifact;
    if (exports.length && (!config.target || config.target === 'browser')) {
      // The runtime starts its worker from `./worker.js` beside its own chunk, and Bun does
      // not bundle a worker it finds that way.
      // ponytail: assumes chunks land in the output root, Bun's default naming. With a custom
      // chunk directory background calls fail to start; emit the worker there if needed.
      const worker = await Bun.build({
        entrypoints: [resolve(Bun.resolveSync('@joinbud/compute', root), '../worker.js')],
        outdir,
        naming: 'worker.js',
        target: 'browser',
        minify: true,
        throw: false,
      });
      if (!worker.success) throw new AggregateError(worker.logs, 'Bun build failed');
    }
    // No live binding means no compute output of any kind, manifest included.
    if (exports.length && built) {
      const name = built.file && relative(resolve(built.file, '..'), built.file);
      const stem = name?.replace(/\.wasm$/, '');
      const emitted = result.outputs.find(
        (o) => stem && o.path.endsWith('.wasm') && o.path.includes(stem),
      );
      await mkdir(resolve(outdir, 'joinbud'), { recursive: true });
      await writeFile(
        resolve(outdir, 'joinbud/compute-manifest.json'),
        `${JSON.stringify(
          {
            abi: Math.max(...(pass.crates ?? []).map((c) => c.found.abi)),
            environment: !config.target || config.target === 'browser' ? 'client' : 'ssr',
            target: 'wasm32-unknown-unknown',
            artifact: {
              file: emitted ? relative(outdir, emitted.path).split(sep).join('/') : null,
              sha256: built.sha256,
              bytes: built.bytes,
              profile: 'release, opt-level=s, lto, panic=abort, strip',
              toolchain: built.toolchain,
              ...(built.optimizer && { optimizer: built.optimizer }),
              lockSha256: built.lockSha256,
              configSha256: built.configSha256,
            },
            exports,
          },
          null,
          2,
        )}\n`,
      );
    }
  }
  await mkdir(resolve(outdir, 'joinbud'), { recursive: true });
  await writeFile(
    resolve(outdir, 'joinbud/manifest.json'),
    `${JSON.stringify(manifest(result, outdir), null, 2)}\n`,
  );
  return result;
}

/**
 * Describe emitted files in the shape of Vite's manifest, keyed by output path, so the CLI checks
 * Bun and Vite builds the same way.
 */
function manifest(result: BuildOutput, outdir: string) {
  const entries: Record<string, { file: string; isEntry?: true; src?: string }> = {};
  for (const output of result.outputs) {
    if (output.kind === 'sourcemap') continue;
    const file = relative(outdir, output.path).split(sep).join('/');
    entries[file] = output.kind === 'entry-point' ? { file, isEntry: true } : { file };
  }
  return entries;
}
