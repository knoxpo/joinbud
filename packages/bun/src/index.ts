/** Bun bundler integration: the Joinbud compiler, route generation and build receipts. */

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import {
  type CompilerHost,
  type CompilerOptions,
  createCompilerHost,
  type ProviderDecision,
} from '@joinbud/compiler';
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
  /** Application root that holds `joinbud.routes.json` and `.joinbud`. Defaults to the working directory. */
  root?: string;
  /**
   * Keep the runtime inspection hooks that `@joinbud/vite/hmr` turns on for editor tooling.
   * Defaults to false, which removes them from the bundle as a Vite production build does.
   */
  inspect?: boolean;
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
      let inFlight = 0;
      const waiting: (() => void)[] = [];
      const revisions = new Map<string, number>();
      const report = new Map<string, readonly ProviderDecision[]>();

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
        if (!(options.routes || options.transforms)) return;
        // Each build, and each rebuild of the development server, is a new generation.
        generation = compiler().beginBuild();
        revisions.clear();
        report.clear();
        routeGeneration = null;
        if (options.routes) {
          const build = generation;
          routeGeneration = (await schedule(() => compiler().generateRoutes(root, build))).revision;
        }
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
          return { contents: selectRoutePolicies(code, environment), loader: args.loader };
        }
        if (!options.transforms) return undefined;
        const sourceId = relative(root, path).split(sep).join('/');
        if (
          sourceId.startsWith('../') ||
          sourceId.startsWith('.joinbud/') ||
          sourceId.split('/').includes('node_modules')
        )
          return undefined;
        const code = await readFile(path, 'utf8');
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
          }),
        );
        report.set(sourceId, result.providers);
        return {
          contents: setInspectFlag(applyEdits(code, result.edits), inspect),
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
            JSON.stringify({ environment, generation, routeGeneration, providers }, null, 2),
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
  await rm(outdir, { recursive: true, force: true });
  const result = await Bun.build({
    target: 'browser',
    minify: true,
    sourcemap: 'linked',
    splitting: true,
    ...config,
    // Production React and JSX runtimes, as `vite build` selects.
    define: { 'process.env.NODE_ENV': '"production"', ...config.define },
    jsx: { development: false, ...config.jsx },
    root,
    entrypoints: entrypoints.map((entry) => resolve(root, entry)),
    outdir,
    throw: false,
    plugins: [joinbud({ ...plugin, root }), ...(config.plugins ?? [])],
  } as BuildConfig);
  if (!result.success) throw new AggregateError(result.logs, 'Bun build failed');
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
