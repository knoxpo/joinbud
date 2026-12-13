/** Build-time integration with Vite's environment-specific plugin hooks. */

import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import {
  type CompilerOptions,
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
      if (!(options.routes || options.transforms)) return;
      const s = state(this.environment.name);
      s.build = s.host.beginBuild();
      s.revisions.clear();
      s.report.clear();
      if (options.routes) await generate(this.environment.name, (p) => this.addWatchFile(p));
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
      handler() {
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
