/** Build-time integration with Vite's environment-specific plugin hooks. */

import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import {
  type CompilerOptions,
  type ComputeInterface,
  type ComputeValueType,
  createCompilerHost,
  type ProviderDecision,
  type SourceEdit,
} from '@joinbud/compiler';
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
   * The application's Rust compute crate, as a directory relative to the project root, in a
   * one-element list. It is importable as `virtual:joinbud/compute/<crate name>`. A production
   * build compiles one WebAssembly module exporting only the functions that code surviving
   * bundling calls; with none, the build contains no compute output at all. Compiling needs
   * `cargo` and the `wasm32-unknown-unknown` target.
   */
  compute?: readonly string[];
}

const computePrefix = 'virtual:joinbud/compute/';
const computeModule = 'virtual:joinbud/compute-module';

// The wire layout of a value, in the form @joinbud/compute reads: scalars by Rust type name,
// records with their fields inlined in order.
function shape(type: ComputeValueType, found: ComputeInterface): unknown {
  switch (type.kind) {
    case 'bool':
    case 'string':
    case 'bytes':
      return type.kind;
    case 'int':
    case 'bigInt':
    case 'float':
      return type.rust;
    case 'option':
    case 'list':
      return [type.kind, shape(type.of as ComputeValueType, found)];
    default: {
      const record = found.types.find((t) => t.name === type.name);
      if (!record) throw new Error(`Compute type ${type.name} is missing from its interface`);
      return ['record', record.fields.map((f) => [f.name, shape(f.type, found)])];
    }
  }
}

const run = promisify(execFile);

// The analysis build re-reads the configuration file, which creates a new plugin instance,
// so the two passes cannot talk through a closure. They share this process-wide record
// instead: which roots are being analysed, and the live set found per root and environment.
interface Analysis {
  active: Set<string>;
  live: Map<string, string[]>;
}
const ANALYSIS = Symbol.for('joinbud.compute.analysis');
const shared = globalThis as { [ANALYSIS]?: Analysis };
shared[ANALYSIS] ??= { active: new Set(), live: new Map() };
const analysis = shared[ANALYSIS];

// One cargo build at a time: every build shares a target directory and an artifact name, so
// two at once could read each other's module.
let compiling: Promise<unknown> = Promise.resolve();

// The generated entry depends on the application's crate and on the same joinbud-compute
// the crate itself uses, whatever form that dependency takes.
async function entryManifest(crateRoot: string, crate: string) {
  const manifest = await readFile(resolve(crateRoot, 'Cargo.toml'), 'utf8');
  const sdk = /^joinbud-compute\s*=\s*(.+)$/m.exec(manifest)?.[1];
  if (!sdk) throw new Error(`${crate} must depend on joinbud-compute`);
  const dependency = sdk.replace(
    /path\s*=\s*"([^"]+)"/,
    (_, path: string) => `path = ${JSON.stringify(resolve(crateRoot, path))}`,
  );
  const name = /^name\s*=\s*"([^"]+)"/m.exec(manifest)?.[1];
  return [
    '[workspace]',
    '',
    '[package]',
    'name = "joinbud-compute-entry"',
    'version = "0.0.0"',
    'edition = "2024"',
    '',
    '[lib]',
    'crate-type = ["cdylib"]',
    '',
    '[dependencies]',
    `${name} = { path = ${JSON.stringify(crateRoot)} }`,
    `joinbud-compute = ${dependency}`,
    '',
    '[profile.release]',
    'opt-level = "s"',
    'lto = true',
    'panic = "abort"',
    'strip = true',
    '',
  ].join('\n');
}

interface Artifact {
  /** Browser builds: the emitted asset. */
  ref?: string;
  /** Server builds: the module's bytes, carried in a lazily imported chunk. */
  inline?: string;
  sha256: string;
  bytes: number;
  toolchain: string;
}

function compile(dir: string, target: string) {
  const next = compiling.then(
    () => compileNow(dir, target),
    () => compileNow(dir, target),
  );
  compiling = next.catch(() => {});
  return next;
}

async function compileNow(dir: string, target: string) {
  const options = { cwd: dir, maxBuffer: 16 << 20 };
  try {
    await run(
      'cargo',
      ['build', '--release', '--target', 'wasm32-unknown-unknown', '--target-dir', target],
      options,
    );
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? error);
    throw new Error(
      `Compiling the compute module failed. It needs cargo and the wasm32 target (rustup target add wasm32-unknown-unknown).\n${stderr.slice(-4000)}`,
    );
  }
  const wasm = await readFile(
    resolve(target, 'wasm32-unknown-unknown/release/joinbud_compute_entry.wasm'),
  );
  const toolchain = (await run('rustc', ['--version'], options)).stdout.trim();
  return { wasm, toolchain };
}

function signatureOf(item: ComputeInterface['exports'][number], found: ComputeInterface) {
  return [
    item.params.map((p) => shape(p.type, found)),
    shape(item.result, found),
    item.error && shape(item.error, found),
  ];
}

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

// Development bindings are stable proxies. They register this generation with the runtime
// and call through it by name, so functions imported before an edit reach the newest module.
// Liveness is not computed while serving: the module exports every eligible function.
function devBindings(mod: DevModule, server: boolean, file: string) {
  const { found, generation } = mod;
  const name = JSON.stringify(found.module);
  const source = server
    ? `() => import('node:fs/promises').then((fs) => fs.readFile(${JSON.stringify(file)}))`
    : `() => fetch(${JSON.stringify(`/@joinbud/compute/${found.module}.wasm?g=${generation}`)})`;
  const signatures = Object.fromEntries(found.exports.map((e) => [e.id, signatureOf(e, found)]));
  const lines = [
    "import { invoke, registerCompute } from '@joinbud/compute';",
    `registerCompute(${name}, ${generation}, ${source}, ${JSON.stringify(signatures)});`,
  ];
  found.exports.forEach((item, index) => {
    const params = item.params.map((_, at) => `a${at}`);
    lines.push(
      `function f${index}(${[...params, 'options'].join(', ')}) {`,
      `  return invoke(${name}, ${JSON.stringify(item.id)}, [${params.join(', ')}], options);`,
      '}',
      `export { f${index} as ${item.name} };`,
    );
  });
  lines.push('if (import.meta.hot) import.meta.hot.accept();');
  return `${lines.join('\n')}\n`;
}

function bindings(found: ComputeInterface, artifact: Artifact | undefined) {
  const lines = ["import { call } from '@joinbud/compute';"];
  // Unused unless a binding below survives, so a build with no live binding drops it too.
  if (artifact?.ref)
    lines.push(
      `const source = () => fetch(new URL(import.meta.ROLLUP_FILE_URL_${artifact.ref}, import.meta.url));`,
    );
  // A server has no URL to fetch from and may be packed into one file, so its module rides
  // in a chunk of its own, imported on the first call.
  else if (artifact)
    lines.push(
      `const source = () => import(${JSON.stringify(computeModule)}).then((m) => m.default);`,
    );
  found.exports.forEach((item, index) => {
    // Local names are generated, so no Rust name can collide with `call`, `source` or
    // `options`, or be a word JavaScript reserves.
    const params = item.params.map((_, at) => `a${at}`);
    const signature = JSON.stringify(signatureOf(item, found));
    // A real call, never marked pure. The id literal is also how the build learns that this
    // binding survived tree shaking.
    lines.push(
      `function f${index}(${[...params, 'options'].join(', ')}) {`,
      `  return call(${JSON.stringify(item.id)}, ${signature}, [${params.join(', ')}], options${artifact ? ', source' : ''});`,
      '}',
      `export { f${index} as ${item.name} };`,
    );
  });
  return `${lines.join('\n')}\n`;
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
    const dir = resolve(root, '.joinbud/compute/dev');
    await mkdir(resolve(dir, 'src'), { recursive: true });
    await writeFile(resolve(dir, 'Cargo.toml'), await entryManifest(mod.root, mod.crate));
    const all = found.exports.map((e) => e.id);
    await writeFile(
      resolve(dir, 'src/lib.rs'),
      await devCompiler().computeEntry(mod.root, all, devBuild),
    );
    const { wasm } = await compile(dir, resolve(root, '.joinbud/compute/target'));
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
        await writeFile(
          resolve(root, '.joinbud/compute', `${found.module}.d.ts`),
          found.declarations,
        );
        for (const environment of Object.values(server?.environments ?? {})) {
          const module = environment.moduleGraph.getModuleById(`\0${computePrefix}${found.module}`);
          if (module) await environment.reloadModule(module);
        }
        server?.ws.send({ type: 'custom', event: 'joinbud:compute', data: { generation } });
      } catch (error) {
        if (edit !== mod.edits) return;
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
      build: host.beginBuild(),
      compute: new Map<string, { root: string; found: ComputeInterface }>(),
      artifact: undefined as Artifact | undefined,
      expected: undefined as string[] | undefined,
      revisions: new Map<string, number>(),
      report: new Map<string, readonly ProviderDecision[]>(),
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
      if ((options.compute?.length ?? 0) > 1)
        throw new Error('One compute crate per application is supported for now');
      const name = this.environment.name;
      const key = `${root}\0${name}`;
      const twoPass =
        Boolean(options.compute?.length) &&
        resolved?.command === 'build' &&
        !analysis.active.has(root);
      let live: string[] | undefined;
      if (twoPass) {
        const inline = resolved?.inlineConfig ?? {};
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
        live = analysis.live.get(key);
        analysis.live.delete(key);
        if (!live) throw new Error(`The analysis build produced no ${name} environment`);
      }
      const s = state(name);
      s.expected = live;
      s.build = s.host.beginBuild();
      s.revisions.clear();
      s.report.clear();
      s.compute.clear();
      s.artifact = undefined;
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
        const types = resolve(root, '.joinbud/compute');
        await mkdir(types, { recursive: true });
        await writeFile(resolve(types, `${found.module}.d.ts`), found.declarations);
        if (resolved?.command === 'serve' && !dev.has(found.module)) {
          dev.set(found.module, { root: crateRoot, crate, found, generation: 1, edits: 0 });
          devServer?.watcher.add(crateRoot);
        }
        if (live?.length) {
          const dir = resolve(root, '.joinbud/compute', this.environment.name);
          await mkdir(resolve(dir, 'src'), { recursive: true });
          await writeFile(resolve(dir, 'Cargo.toml'), await entryManifest(crateRoot, crate));
          await writeFile(
            resolve(dir, 'src/lib.rs'),
            await s.schedule(() => s.host.computeEntry(crateRoot, live, build)),
          );
          const { wasm, toolchain } = await compile(dir, resolve(root, '.joinbud/compute/target'));
          const server = this.environment.config.consumer !== 'client';
          s.artifact = {
            ...(server
              ? { inline: wasm.toString('base64') }
              : { ref: this.emitFile({ type: 'asset', name: 'compute.wasm', source: wasm }) }),
            sha256: createHash('sha256').update(wasm).digest('hex'),
            bytes: wasm.length,
            toolchain,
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
      if (!id.startsWith(`\0${computePrefix}`)) return;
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
      return bindings(crate.found, state(this.environment.name).artifact);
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
        if (client && this.environment.mode === 'dev') source.append(routeUpdates);
        else if (!marker) return null;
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
        }),
      );
      s.report.set(sourceId, r.providers);
      return apply(code, r.edits, id);
    },
    generateBundle: {
      order: 'post',
      handler(_output, bundle) {
        const s = state(this.environment.name);
        if (s.compute.size) {
          // Liveness is read from what the bundler kept, not from what the source imports:
          // a binding whose id literal is gone was shaken out, however it was referenced.
          const code = Object.values(bundle)
            .map((file) => (file.type === 'chunk' ? file.code : ''))
            .join('\n');
          const library = Boolean(this.environment.config.build.lib);
          const exports = [...s.compute.values()].flatMap(({ found }) =>
            found.exports
              // The id as a whole: `m#scale` must not be found inside `m#scale_all`.
              .filter((item) => new RegExp(`${item.id}(?![A-Za-z0-9_])`).test(code))
              .map((item) => ({
                id: item.id,
                module: found.module,
                reason: library ? 'public-library-export' : 'retained-code',
              })),
          );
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
                  },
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
          if (inside.startsWith('..') || inside.split(sep).includes('target')) continue;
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
