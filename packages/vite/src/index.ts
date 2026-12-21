/** Build-time integration with Vite's environment-specific plugin hooks. */

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import {
  type AotOption,
  aotAreas,
  aotReport,
  buildComputeEntry,
  type CompilerOptions,
  type CompilerTransform,
  type ComputeCompileOptions,
  type ComputeCrate,
  type ComputeInterface,
  computeBindings,
  computeDevBindings,
  createCompilerHost,
  formUnits,
  type ImportUse,
  liveComputeExports,
  type ProviderDecision,
  routeTableJit,
  routeUnits,
  type SourceEdit,
  writeComputeContract,
} from '@joinbud/compiler';
import { formatDiagnostics, lower as lowerDecorators } from '@joinbud/decorators/lower';
import MagicString from 'magic-string';
import { createBuilder, type Plugin, type ResolvedConfig, type ViteDevServer } from 'vite';

// Inject only into the generated browser module in serve mode. Keep the running
// document alive until its owner explicitly resets it, including on syntax errors.
const routeUpdates = `
if (import.meta.hot) {
  const lifetime = new AbortController();
  routeGenerationSignal = lifetime.signal;
  let notice;
  import.meta.hot.on('joinbud:routes', ({revision, error}) => {
    if (!error && revision === routeGeneration && !lifetime.signal.aborted) {
      notice?.remove();
      return;
    }
    if (!error) lifetime.abort();
    notice ??= document.createElement('aside');
    notice.setAttribute('role', 'alert');
    notice.dataset.joinbudRoutes = error ? 'error' : revision;
    notice.style.cssText = 'position:fixed;bottom:0;left:0;right:0;z-index:2147483647;background:#291f32;color:white;padding:12px;font:14px system-ui';
    notice.textContent = error
      ? 'Joinbud retained the last valid routes. ' + error
      : 'Routes changed. Preserve your draft before reloading to use the new routes.';
    document.body.append(notice);
  });
  import.meta.hot.dispose(() => { lifetime.abort(); notice?.remove(); });
}
`;

/** Select the native compiler and the application features enabled in this Vite project. */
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
  /**
   * The application's Rust compute crates, as directories relative to the project root. Each
   * is importable as `virtual:joinbud/compute/<crate name>`. A production build compiles one
   * WebAssembly module for all of them, exporting only the functions that code surviving
   * bundling calls; with none, the build contains no compute output at all. Compiling needs
   * `cargo` and the `wasm32-unknown-unknown` target.
   */
  compute?: readonly string[];
  /**
   * Also build a native executable serving the live functions of each server environment,
   * written to `joinbud/compute-server` in its output directory (`.exe` on Windows). Hand its
   * path to `provideComputeProcess` from `@joinbud/compute/process`. `true` builds it for the
   * machine running the build; `{ target }` names a Rust target triple to build for instead,
   * which needs that target and a linker for it installed.
   */
  computeProcess?: boolean | { target: string };
  /**
   * Run Binaryen's `wasm-opt -Os` on the linked WebAssembly module: `true` finds `wasm-opt` on
   * the PATH, a string is the path of the executable. The manifest records its version. Off by
   * default; when asked for and missing, the build fails.
   */
  computeOptimize?: ComputeCompileOptions['optimize'];
  /**
   * Which framework areas a production build compiles ahead of time (ADR-23): `true` (the
   * default) for all, `false` for none, or `{ router, di, components, forms }` to switch single
   * areas. The development server always uses the run-time (JIT) path. The build records each
   * unit and its mode in `joinbud/compiler-report.json`, which `joinbud analyze` prints.
   */
  aot?: AotOption;
}

const computePrefix = 'virtual:joinbud/compute/';
const computeModule = 'virtual:joinbud/compute-module';

// The analysis build re-reads the configuration file, which creates a new plugin instance,
// so the two passes cannot talk through a closure. They share this process-wide record
// instead: which roots are being analysed, and the live set found per root and environment.
interface Analysis {
  /** After an analysis pass: by module id, the exported services proven closed and the members read elsewhere. */
  closed: Map<string, Map<string, Record<string, string[]>>>;
  /** The same, while it is being applied to the passes that follow. */
  apply: Map<string, Map<string, Record<string, string[]>>>;
  active: Set<string>;
  live: Map<string, string[]>;
}
const ANALYSIS = Symbol.for('joinbud.compute.analysis');
const shared = globalThis as { [ANALYSIS]?: Analysis };
shared[ANALYSIS] ??= { active: new Set(), live: new Map(), closed: new Map(), apply: new Map() };
const analysis = shared[ANALYSIS];

interface Artifact {
  /** Browser builds: the emitted asset. */
  ref?: string;
  /** Server builds: the module's bytes, carried in a lazily imported chunk. */
  inline?: string;
  sha256: string;
  bytes: number;
  toolchain: string;
  optimizer?: string;
  lockSha256: string;
  configSha256: string;
}

interface NativeProcess {
  bytes: Buffer;
  sha256: string;
  toolchain: string;
  lockSha256: string;
  configSha256: string;
}
// Named for the machine the executable runs on, which a cross build makes differ from this one.
const processFile = ({ computeProcess }: JoinbudOptions) =>
  `joinbud/compute-server${(typeof computeProcess === 'object' ? computeProcess.target.includes('windows') : process.platform === 'win32') ? '.exe' : ''}`;

interface DevModule {
  root: string;
  crate: string;
  found: ComputeInterface;
  /** Increases with each successful rebuild; the first build is generation 1. */
  generation: number;
  /** Counts saves, so a rebuild that was overtaken does not publish. */
  edits: number;
  wasm?: Promise<Buffer>;
}

// Liveness is not computed while serving: the module exports every eligible function.
function devBindings(mod: DevModule, server: boolean, file: string) {
  const { found, generation } = mod;
  return computeDevBindings(
    found,
    generation,
    server
      ? `() => import('node:fs/promises').then((fs) => fs.readFile(${JSON.stringify(file)}))`
      : `() => fetch(${JSON.stringify(`/@joinbud/compute/${found.module}.wasm?g=${generation}`)})`,
  );
}

function apply(source: string, edits: readonly SourceEdit[], id: string) {
  if (!edits.length) return null;
  const targets = new Set(edits.flatMap((e) => [e.start, e.end]));
  const offsets = new Map<number, number>();
  let byte = 0;
  let index = 0;
  for (const char of source) {
    if (targets.has(byte)) offsets.set(byte, index);
    byte += Buffer.byteLength(char);
    index += char.length;
  }
  offsets.set(byte, index);
  const result = new MagicString(source);
  for (const e of edits) {
    const start = offsets.get(e.start),
      end = offsets.get(e.end);
    if (start === undefined || end === undefined)
      throw new Error('Native edit crosses a UTF-8 boundary');
    if (start === end) result.appendLeft(start, e.text);
    else result.overwrite(start, end, e.text);
  }
  return {
    code: result.toString(),
    map: result.generateMap({ hires: true, source: id, includeContent: true }),
  };
}
/**
 * Run the Rust compiler before Vite lowers TS/JSX, preserving original positions and directives.
 * @param options - Optional route generation and source instrumentation.
 * @returns A Vite plugin owning one persistent compiler session per environment.
 */
export function joinbud(options: JoinbudOptions = {}): Plugin {
  const aot = aotAreas(options.aot); // Reject a misspelt area when the config loads, not at the end of a build.
  const envs = new Map<string, ReturnType<typeof open>>();
  const watched = new Set<string>();
  let pendingEdit = 0;
  let routeError: string | undefined;
  let root = '';
  let resolved: ResolvedConfig | undefined;
  // PRD 14.5: a production build with compute runs twice. The analysis pass bundles with
  // the same configuration and records which bindings survive; the final pass compiles the
  // module for exactly that set and must arrive at the same set.
  // Development: one module per crate, rebuilt on save and published as a new generation
  // only when the whole rebuild succeeded (A-39). The last good generation stays in use
  // while a rebuild is running and after one fails.
  const dev = new Map<string, DevModule>();
  let devServer: ViteDevServer | undefined;
  let devHost: ReturnType<typeof createCompilerHost> | undefined;
  let devBuild = '';
  let devQueue: Promise<void> = Promise.resolve();
  const devFile = (mod: DevModule, generation = mod.generation) =>
    resolve(root, '.joinbud/compute/dev', `${mod.found.module}-${generation}.wasm`);
  function devCompiler() {
    if (!devHost) {
      devHost = createCompilerHost(options.compiler);
      devBuild = devHost.beginBuild();
    }
    return devHost;
  }
  async function devCompile(mod: DevModule, found: ComputeInterface, generation: number) {
    // A directory per crate, so two crates rebuilding at once do not share an entry.
    const dir = resolve(root, '.joinbud/compute/dev', found.module);
    const all = found.exports.map((e) => e.id);
    const { bytes: wasm } = await buildComputeEntry(
      await devCompiler().computeEntry([mod.root], all, devBuild),
      dir,
      resolve(root, '.joinbud/compute/target'),
      'wasm',
      all,
    );
    await writeFile(devFile(mod, generation), wasm);
    return wasm;
  }
  function devArtifact(mod: DevModule) {
    if (!mod.wasm) {
      const attempt = devCompile(mod, mod.found, mod.generation);
      mod.wasm = attempt;
      attempt.catch(() => {
        if (mod.wasm === attempt) mod.wasm = undefined;
      });
    }
    return mod.wasm;
  }
  function republish(mod: DevModule) {
    const edit = ++mod.edits;
    devQueue = devQueue.then(async () => {
      // A newer save is already queued: go straight to it.
      if (edit !== mod.edits) return;
      const server = devServer;
      try {
        const found = await devCompiler().discoverCompute(mod.root, devBuild);
        const generation = mod.generation + 1;
        const wasm = await devCompile(mod, found, generation);
        if (edit !== mod.edits) return;
        // Publish the complete generation at once: interface, module and types together.
        mod.found = found;
        mod.generation = generation;
        mod.wasm = Promise.resolve(wasm);
        await writeComputeContract(root, { root: mod.root, found });
        for (const environment of Object.values(server?.environments ?? {})) {
          const module = environment.moduleGraph.getModuleById(`\0${computePrefix}${found.module}`);
          if (module) await environment.reloadModule(module);
        }
        server?.ws.send({ type: 'custom', event: 'joinbud:compute', data: { generation } });
        // Keep this generation and the one before it, which a request may still be reading.
        const stale = new RegExp(`^${found.module}-(\\d+)\\.wasm$`);
        const folder = resolve(root, '.joinbud/compute/dev');
        for (const name of await readdir(folder)) {
          const match = stale.exec(name);
          if (match && Number(match[1]) !== generation && Number(match[1]) !== generation - 1)
            await rm(resolve(folder, name), { force: true });
        }
      } catch (error) {
        if (edit !== mod.edits) return;
        // Vite's own overlay, so a Rust error is seen in the browser and not only in the
        // terminal. The next successful update clears it.
        server?.ws.send({
          type: 'error',
          err: {
            message: `Rust compute did not build; the previous version is still running.\n${String(error).slice(0, 4000)}`,
            stack: '',
            plugin: '@joinbud/vite',
            id: mod.root,
          },
        });
        server?.ws.send({
          type: 'custom',
          event: 'joinbud:compute',
          data: { generation: mod.generation, error: String(error).slice(0, 4000) },
        });
      }
    });
    return devQueue;
  }
  function open() {
    const host = createCompilerHost(options.compiler);
    const maximum = options.compiler?.maxPending ?? 32;
    let inFlight = 0;
    const waiting: (() => void)[] = [];
    async function schedule<T>(work: () => Promise<T>): Promise<T> {
      // Rolldown may present the entire import frontier simultaneously. Backpressure belongs
      // here so a wide graph respects the native admission limit without dropping valid files.
      if (inFlight < maximum) inFlight++;
      else {
        if (waiting.length >= 4096)
          throw new Error('Joinbud Vite compiler queue exceeds 4096 waiting modules');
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
    return {
      host,
      schedule,
      routeGeneration: null as string | null,
      routeIds: [] as readonly string[],
      build: host.beginBuild(),
      compute: new Map<string, ComputeCrate>(),
      artifact: undefined as Artifact | undefined,
      process: undefined as NativeProcess | undefined,
      expected: undefined as string[] | undefined,
      revisions: new Map<string, number>(),
      report: new Map<string, readonly ProviderDecision[]>(),
      forms: new Map<string, CompilerTransform['forms']>(),
      // By module id: what it does with its named imports, and the services it exports.
      uses: new Map<string, readonly ImportUse[]>(),
      services: new Map<string, readonly string[]>(),
    };
  }
  function state(name: string) {
    let current = envs.get(name);
    if (!current) {
      current = open();
      envs.set(name, current);
    }
    return current;
  }
  async function generate(name: string, watch: (p: string) => void) {
    const s = state(name);
    const build = s.build;
    const g = await s.schedule(() => s.host.generateRoutes(root, build));
    s.routeGeneration = g.revision;
    s.routeIds = g.routes;
    for (const f of g.watch) {
      const p = resolve(root, f);
      watched.add(p);
      watch(p);
    }
  }
  function close(name: string) {
    envs.get(name)?.host.close();
    envs.delete(name);
  }
  return {
    name: 'joinbud',
    enforce: 'pre',
    configResolved(config) {
      root = config.root;
      resolved = config;
    },
    async buildStart() {
      if (!(options.routes || options.transforms || options.compute?.length)) return;
      const name = this.environment.name;
      const key = `${root}\0${name}`;
      const twoPass =
        Boolean(options.compute?.length) &&
        resolved?.command === 'build' &&
        !analysis.active.has(root);
      let live: string[] | undefined;
      if (twoPass) {
        const inline = resolved?.inlineConfig ?? {};
        analysis.apply.delete(key);
        const analyse = async () => {
          analysis.active.add(root);
          try {
            // The same environment as this build, whichever it is, built in memory.
            const builder = await createBuilder({
              ...inline,
              logLevel: 'silent',
              build: { ...inline.build, write: false, watch: null },
            });
            const environment = builder.environments[name];
            if (environment) await builder.build(environment);
          } finally {
            analysis.active.delete(root);
          }
        };
        await analyse();
        // A-31 across modules: the first pass saw every module and who imports what. Where
        // that closes a service, its unreachable members are pruned, which can free compute
        // bindings, so the live set is taken from a second pass with the pruning applied.
        const closed = analysis.closed.get(key);
        analysis.closed.delete(key);
        if (closed?.size) {
          analysis.apply.set(key, closed);
          await analyse();
          analysis.closed.delete(key);
        }
        live = analysis.live.get(key);
        analysis.live.delete(key);
        if (!live) throw new Error(`The analysis build produced no ${name} environment`);
      }
      const s = state(name);
      s.expected = live;
      s.build = s.host.beginBuild();
      s.revisions.clear();
      s.forms.clear();
      s.report.clear();
      s.uses.clear();
      s.services.clear();
      s.compute.clear();
      s.artifact = undefined;
      s.process = undefined;
      for (const crate of options.compute ?? []) {
        const crateRoot = resolve(root, crate);
        const build = s.build;
        const found = await s.schedule(() => s.host.discoverCompute(crateRoot, build));
        for (const d of found.diagnostics)
          this.warn(`${crate}/${d.file}: ${d.item} is not exported to TypeScript: ${d.message}`);
        if (s.compute.has(found.module))
          throw new Error(`Two compute crates are named ${found.module}`);
        s.compute.set(found.module, { root: crateRoot, found });
        // Types for the virtual module, next to the generated route contract.
        await writeComputeContract(root, { root: crateRoot, found });
        if (resolved?.command === 'serve' && !dev.has(found.module)) {
          dev.set(found.module, { root: crateRoot, crate, found, generation: 1, edits: 0 });
          devServer?.watcher.add(crateRoot);
        }
      }
      // A-35: every crate links into one module per environment, for exactly the live set.
      if (live?.length) {
        const crates = [...s.compute.values()];
        const roots = crates.map((c) => c.root);
        const build = s.build;
        const target = resolve(root, '.joinbud/compute/target');
        const prepare = async (dir: string, kind: 'wasm' | 'process') =>
          buildComputeEntry(
            await s.schedule(() => s.host.computeEntry(roots, live, build, kind)),
            dir,
            target,
            kind,
            live,
            {
              optimize: options.computeOptimize,
              triple:
                typeof options.computeProcess === 'object'
                  ? options.computeProcess.target
                  : undefined,
            },
          );
        const dir = resolve(root, '.joinbud/compute', name);
        const linked = await prepare(dir, 'wasm');
        const { bytes: wasm } = linked;
        const server = this.environment.config.consumer !== 'client';
        s.artifact = {
          ...(server
            ? { inline: wasm.toString('base64') }
            : { ref: this.emitFile({ type: 'asset', name: 'compute.wasm', source: wasm }) }),
          sha256: createHash('sha256').update(wasm).digest('hex'),
          bytes: wasm.length,
          toolchain: linked.toolchain,
          optimizer: linked.optimizer,
          lockSha256: linked.lockSha256,
          configSha256: linked.configSha256,
        };
        if (server && options.computeProcess) {
          const native = await prepare(`${dir}-process`, 'process');
          s.process = {
            ...native,
            sha256: createHash('sha256').update(native.bytes).digest('hex'),
          };
        }
      }
      if (options.routes) await generate(this.environment.name, (p) => this.addWatchFile(p));
    },
    resolveId(id) {
      if (id === computeModule || id.startsWith(computePrefix)) return `\0${id}`;
    },
    load(id) {
      if (id === `\0${computeModule}`) {
        const inline = state(this.environment.name).artifact?.inline;
        return `export default Uint8Array.from(atob(${JSON.stringify(inline ?? '')}), (c) => c.charCodeAt(0));`;
      }
      if (!id.startsWith(`\0${computePrefix}`)) {
        // Lowered at load, so the 'use joinbud' transform and Vite's TS step see plain TS.
        if (
          !options.decorators ||
          !/^[^?\0]*\.[cm]?[tj]sx?$/.test(id) ||
          id.includes('/node_modules/')
        )
          return;
        return readFile(id, 'utf8').then((code) => {
          const out = lowerDecorators(id, code, {
            module: relative(root, id).split(sep).join('/'),
          });
          if (out?.diagnostics.length) throw new Error(formatDiagnostics(id, out.diagnostics));
          return out && { code: out.code, map: out.map };
        });
      }
      const name = id.slice(computePrefix.length + 1);
      const served = dev.get(name);
      if (served) {
        const server = this.environment.config.consumer !== 'client';
        // A server reads the module from disk, so it must exist before the bindings load.
        if (server)
          return devArtifact(served).then(() => devBindings(served, true, devFile(served)));
        return devBindings(served, false, '');
      }
      const crate = state(this.environment.name).compute.get(name);
      if (!crate)
        throw new Error(
          `Unknown compute module "${name}". List its crate in the joinbud plugin's compute option.`,
        );
      const artifact = state(this.environment.name).artifact;
      // A server has no URL to fetch from and may be packed into one file, so its module rides
      // in a chunk of its own, imported on the first call.
      const source = artifact?.ref
        ? `() => fetch(new URL(import.meta.ROLLUP_FILE_URL_${artifact.ref}, import.meta.url))`
        : artifact && `() => import(${JSON.stringify(computeModule)}).then((m) => m.default)`;
      return computeBindings(crate.found, source);
    },
    async transform(code, id) {
      if (options.routes && id === resolve(root, '.joinbud/routes.ts')) {
        if (routeError) throw new Error(routeError);
        const client = this.environment.config.consumer === 'client';
        const source = new MagicString(code);
        const marker =
          /^\/\/ Joinbud target policies (.+)\nconst requiresRouteData = false;\nconst targetPolicies: [^\n]+$/m.exec(
            code,
          );
        if (marker) {
          const target = client ? 'client' : 'server';
          const modules = JSON.parse(marker[1]);
          const path = modules[target];
          if (
            path !== undefined &&
            (typeof path !== 'string' || !path.startsWith('../') || !path.endsWith(`.${target}.ts`))
          )
            throw Error('Invalid generated policy module');
          source.overwrite(
            marker.index,
            marker.index + marker[0].length,
            `const requiresRouteData = ${client && Boolean(modules.server)};\n` +
              (path
                ? `import {policies as targetPolicies} from ${JSON.stringify(path)};`
                : 'const targetPolicies = {};'),
          );
        }
        // ADR-23: development and a build with the router area off validate routes at run time.
        const jit = (!aot.router || this.environment.mode === 'dev') && routeTableJit(code);
        if (jit) source.overwrite(jit.start, jit.end, jit.text);
        if (client && this.environment.mode === 'dev') source.append(routeUpdates);
        else if (!marker && !jit) return null;
        return { code: source.toString(), map: source.generateMap({ source: id, hires: true }) };
      }
      if (
        !options.transforms ||
        id.includes('?') ||
        id.includes('\0') ||
        !/\.[cm]?[tj]sx?$/.test(id)
      )
        return null;
      const sourceId = relative(root, id).split(sep).join('/');
      if (
        sourceId.startsWith('../') ||
        sourceId.startsWith('.joinbud/') ||
        sourceId.split('/').includes('node_modules')
      )
        return null;
      const s = state(this.environment.name);
      const revision = (s.revisions.get(sourceId) ?? 0) + 1;
      s.revisions.set(sourceId, revision);
      const build = s.build;
      const r = await s.schedule(() =>
        s.host.transform({
          sourceId,
          source: code,
          environment:
            this.environment.name === 'rsc'
              ? 'rsc'
              : this.environment.config.consumer === 'server'
                ? 'ssr'
                : 'client',
          sourceRevision: revision,
          buildGeneration: build,
          closed: analysis.apply.get(`${root}\0${this.environment.name}`)?.get(id),
        }),
      );
      s.report.set(sourceId, r.providers);
      s.uses.set(id, r.uses);
      if (r.services.length) s.services.set(id, r.services);
      // Form shape plans are AOT output: left out in development and with the area off.
      const plans = aot.forms && this.environment.mode !== 'dev';
      if (plans && r.forms.length) s.forms.set(sourceId, r.forms);
      return apply(code, plans ? [...r.edits, ...r.formPlans] : r.edits, id);
    },
    generateBundle: {
      order: 'post',
      async handler(_output, bundle) {
        const s = state(this.environment.name);
        if (analysis.active.has(root) && s.services.size) {
          // A service is closed when every module that can name it was compiled here and
          // only injects it and reads named members. Anything unknown retains it whole.
          const closed = new Map<string, Record<string, string[]>>();
          for (const [id, names] of s.services) {
            const info = this.getModuleInfo(id);
            if (!info || info.isEntry || info.dynamicImporters.length) continue;
            const members = new Map<string, Set<string>>(names.map((n) => [n, new Set()]));
            for (const importer of info.importers) {
              const uses = s.uses.get(importer);
              // Not compiled by this plugin: it may do anything with what it imports.
              if (!uses) {
                members.clear();
                break;
              }
              for (const use of uses) {
                if ((await this.resolve(use.source, importer))?.id !== id) continue;
                if (use.name === '*') members.clear();
                else if (use.escape || !use.members) members.delete(use.name);
                else for (const m of use.members) members.get(use.name)?.add(m);
              }
            }
            if (members.size)
              closed.set(id, Object.fromEntries([...members].map(([n, m]) => [n, [...m].sort()])));
          }
          analysis.closed.set(`${root}\0${this.environment.name}`, closed);
        }
        if (s.compute.size) {
          const code = Object.values(bundle)
            .map((file) => (file.type === 'chunk' ? file.code : ''))
            .join('\n');
          const reason = this.environment.config.build.lib
            ? 'public-library-export'
            : 'retained-code';
          const exports = liveComputeExports(s.compute.values(), code).map((e) => ({
            ...e,
            reason,
          }));
          const ids = exports.map((e) => e.id).sort();
          if (analysis.active.has(root)) {
            analysis.live.set(`${root}\0${this.environment.name}`, ids);
            return;
          }
          const expected = s.expected;
          // A-36: the module was linked for the analysis pass's set. If the final bundle
          // disagrees, the artifact is wrong for it; fail instead of shipping a mismatch.
          if (expected && expected.join() !== ids.join())
            throw new Error(
              `The compute live set changed between the analysis build (${expected.join(', ') || 'none'}) and the final build (${ids.join(', ') || 'none'}). Nothing was published.`,
            );
          const artifact = s.artifact;
          // No live binding means no compute output of any kind, manifest included.
          if (exports.length)
            this.emitFile({
              type: 'asset',
              fileName: 'joinbud/compute-manifest.json',
              source: `${JSON.stringify(
                {
                  abi: Math.max(...[...s.compute.values()].map((c) => c.found.abi)),
                  environment: this.environment.name,
                  generation: s.build,
                  target: 'wasm32-unknown-unknown',
                  artifact: artifact && {
                    file: artifact.ref ? this.getFileName(artifact.ref) : null,
                    sha256: artifact.sha256,
                    bytes: artifact.bytes,
                    profile: 'release, opt-level=s, lto, panic=abort, strip',
                    toolchain: artifact.toolchain,
                    ...(artifact.optimizer && { optimizer: artifact.optimizer }),
                    lockSha256: artifact.lockSha256,
                    configSha256: artifact.configSha256,
                  },
                  ...(s.process && {
                    process: {
                      file: processFile(options),
                      ...(typeof options.computeProcess === 'object' && {
                        target: options.computeProcess.target,
                      }),
                      sha256: s.process.sha256,
                      bytes: s.process.bytes.length,
                      toolchain: s.process.toolchain,
                      lockSha256: s.process.lockSha256,
                      configSha256: s.process.configSha256,
                    },
                  }),
                  modules: Object.fromEntries(
                    [...s.compute].map(([name, { found }]) => [
                      name,
                      {
                        interfaceSha256: createHash('sha256')
                          .update(JSON.stringify(found))
                          .digest('hex'),
                      },
                    ]),
                  ),
                  exports,
                },
                null,
                2,
              )}\n`,
            });
        }
        if (options.transforms || options.routes) {
          const providers = [...state(this.environment.name).report.values()]
            .flat()
            .sort((a, b) => a.key.localeCompare(b.key, 'en'));
          this.emitFile({
            type: 'asset',
            fileName: 'joinbud/compiler-report.json',
            source: JSON.stringify(
              {
                environment: this.environment.name,
                generation: state(this.environment.name).build,
                routeGeneration: state(this.environment.name).routeGeneration,
                providers,
                aot: aotReport(options.aot, [
                  ...routeUnits(state(this.environment.name).routeIds),
                  ...formUnits(state(this.environment.name).forms.values()),
                ]),
              },
              null,
              2,
            ),
          });
        }
      },
    },
    writeBundle: {
      order: 'post',
      sequential: true,
      async handler(output) {
        const native = state(this.environment.name).process;
        if (native) {
          // Written here, not emitted as an asset: an executable needs its mode bits.
          const file = resolve(
            root,
            output.dir ?? this.environment.config.build.outDir,
            processFile(options),
          );
          await mkdir(resolve(file, '..'), { recursive: true });
          await writeFile(file, native.bytes, { mode: 0o755 });
        }
        if (!options.routes && !options.transforms) return;
        const name = this.environment.name;
        if (!/^[a-zA-Z0-9_-]+$/.test(name))
          throw new Error('Invalid Vite environment name for build receipt');
        const s = state(name),
          dir = resolve(root, '.joinbud');
        await mkdir(dir, { recursive: true });
        const path = resolve(dir, `build-${name}.json`),
          temp = `${path}.${randomUUID()}.tmp`;
        const report = relative(
          root,
          resolve(
            root,
            output.dir ?? this.environment.config.build.outDir,
            'joinbud/compiler-report.json',
          ),
        )
          .split(sep)
          .join('/');
        try {
          await writeFile(
            temp,
            `${JSON.stringify({
              generation: s.build,
              routeGeneration: s.routeGeneration,
              environment: name,
              report,
            })}\n`,
            { flag: 'wx' },
          );
          await rename(temp, path);
        } finally {
          await rm(temp, { force: true });
        }
      },
    },
    configureServer(server) {
      devServer = server;
      server.httpServer?.once('close', () => {
        for (const name of [...envs.keys()]) close(name);
        devHost?.close();
      });
      // The browser fetches the current generation of a compute module from here.
      server.middlewares.use((request, response, next) => {
        const name = /^\/@joinbud\/compute\/([A-Za-z0-9_]+)\.wasm(?:\?|$)/.exec(
          request.url ?? '',
        )?.[1];
        const mod = name ? dev.get(name) : undefined;
        if (!mod) return next();
        devArtifact(mod).then(
          (wasm) => {
            response.setHeader('content-type', 'application/wasm');
            response.setHeader('cache-control', 'no-store');
            response.end(wasm);
          },
          () => {
            // The compiler output went to the developer's console and the page's event;
            // it is not repeated to whoever asked for this URL.
            response.statusCode = 500;
            response.end('The compute module did not compile');
          },
        );
      });
      const changed = (file: string) => {
        for (const mod of dev.values()) {
          const inside = relative(mod.root, file);
          const parts = inside.split(sep);
          // Build output and the entry crates this plugin writes are not the crate's source.
          if (inside.startsWith('..') || parts.includes('target') || parts.includes('.joinbud'))
            continue;
          if (file.endsWith('.rs') || file.endsWith('Cargo.toml')) void republish(mod);
        }
      };
      for (const event of ['change', 'add', 'unlink'] as const) server.watcher.on(event, changed);
    },
    async hotUpdate(ctx) {
      if (!options.routes) return;
      const generated = resolve(root, '.joinbud/routes.ts');
      if (ctx.file !== generated && !watched.has(ctx.file) && !watched.has(resolve(ctx.file, '..')))
        return;
      // A single writer updates the saved module shared by dev environments.
      // Never let Vite's fallback reload discard a dirty form on a route edit.
      if (ctx.file !== generated && this.environment.name === 'client') {
        const edit = ++pendingEdit;
        routeError = 'Joinbud is updating the saved route generation';
        try {
          await generate('client', (p) => ctx.server.watcher.add(p));
          if (edit === pendingEdit) {
            routeError = undefined;
            const revision = state('client').routeGeneration;
            for (const s of envs.values()) s.routeGeneration = revision;
            ctx.server.ws.send('joinbud:routes', { revision });
          }
        } catch (error) {
          if (edit === pendingEdit) {
            routeError = String(error).slice(0, 2048);
            ctx.server.ws.send('joinbud:routes', { error: routeError });
          }
        }
      }
      const graph = this.environment.moduleGraph;
      const invalidated = new Set<(typeof ctx.modules)[number]>();
      for (const module of [...ctx.modules, ...(graph.getModulesByFile(generated) ?? [])])
        graph.invalidateModule(module, invalidated, ctx.timestamp, true);
      return [];
    },
    closeBundle() {
      if (this.environment.mode === 'build') close(this.environment.name);
    },
  };
}
