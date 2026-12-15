/** Build-time integration with Vite's environment-specific plugin hooks. */

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import {
  type CompilerOptions,
  type ComputeInterface,
  type ComputeValueType,
  createCompilerHost,
  type ProviderDecision,
  type SourceEdit,
} from '@joinbud/compiler';
import MagicString from 'magic-string';
import type { Plugin } from 'vite';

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
   * Rust compute crates, as directories relative to the project root. Each is importable as
   * `virtual:joinbud/compute/<crate name>`. A function is part of the build only when code
   * that survives bundling calls it; with none, the build contains no compute output at all.
   */
  compute?: readonly string[];
}

const computePrefix = 'virtual:joinbud/compute/';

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

function bindings(found: ComputeInterface) {
  const lines = ["import { call } from '@joinbud/compute';"];
  for (const item of found.exports) {
    const params = item.params.map((p) => p.name);
    const signature = JSON.stringify([
      item.params.map((p) => shape(p.type, found)),
      shape(item.result, found),
      item.error && shape(item.error, found),
    ]);
    // A real call, never marked pure. The id literal is also how the build learns that this
    // binding survived tree shaking.
    lines.push(
      `export function ${item.name}(${[...params, 'options'].join(', ')}) {`,
      `  return call(${JSON.stringify(item.id)}, ${signature}, [${params.join(', ')}], options);`,
      '}',
    );
  }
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
    },
    async buildStart() {
      if (!(options.routes || options.transforms || options.compute?.length)) return;
      const s = state(this.environment.name);
      s.build = s.host.beginBuild();
      s.revisions.clear();
      s.report.clear();
      s.compute.clear();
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
      }
      if (options.routes) await generate(this.environment.name, (p) => this.addWatchFile(p));
    },
    resolveId(id) {
      if (id.startsWith(computePrefix)) return `\0${id}`;
    },
    load(id) {
      if (!id.startsWith(`\0${computePrefix}`)) return;
      const name = id.slice(computePrefix.length + 1);
      const crate = state(this.environment.name).compute.get(name);
      if (!crate)
        throw new Error(
          `Unknown compute module "${name}". List its crate in the joinbud plugin's compute option.`,
        );
      return bindings(crate.found);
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
              .filter((item) => code.includes(item.id))
              .map((item) => ({
                id: item.id,
                module: found.module,
                reason: library ? 'public-library-export' : 'retained-code',
              })),
          );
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
      server.httpServer?.once('close', () => {
        for (const name of [...envs.keys()]) close(name);
      });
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
