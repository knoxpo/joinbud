/**
 * Vite plugin: `plugins: [decorators()]`. Runs before Vite's own TS transform, so `@` on a
 * function never reaches esbuild or Rollup.
 */
import { relative, sep } from 'node:path';
import { formatDiagnostics, lower, type SourceMap } from './lower.ts';

/** Which modules the Vite plugin lowers. */
export interface DecoratorsPluginOptions {
  /** Files to lower. Defaults to TS and JS modules outside `node_modules`. */
  include?: RegExp;
}

/** The plugin {@link decorators} returns, typed structurally so this package needs no `vite`. */
export interface DecoratorsVitePlugin {
  /** Name shown in Vite's logs. */
  name: 'joinbud-decorators';
  /** Runs before Vite's own TypeScript transform. */
  enforce: 'pre';
  /**
   * Records the project root, so module names in built code are relative to it.
   * @param config - Vite's resolved configuration.
   */
  configResolved(config: { root: string }): void;
  /**
   * Lowers one module.
   * @param code - Module text.
   * @param id - Module id.
   * @returns The lowered code and map, or `null` to leave the module alone.
   */
  transform(code: string, id: string): { code: string; map: SourceMap } | null;
}

const defaultInclude = /^[^?\0]*\.[cm]?[tj]sx?$/;

/**
 * The Vite plugin. Structural, so this package needs no `vite` dependency.
 * @param options - Which modules to lower.
 * @returns A plugin that runs before Vite's own TypeScript transform.
 */
export function decorators(options: DecoratorsPluginOptions = {}): DecoratorsVitePlugin {
  const include = options.include ?? defaultInclude;
  let root = process.cwd();
  return {
    name: 'joinbud-decorators',
    enforce: 'pre',
    configResolved(config: { root: string }) {
      root = config.root;
    },
    transform(code: string, id: string) {
      if (!include.test(id) || id.includes('/node_modules/')) return null;
      const out = lower(id, code, { module: relative(root, id).split(sep).join('/') });
      if (!out) return null;
      if (out.diagnostics.length) throw new Error(formatDiagnostics(id, out.diagnostics));
      return { code: out.code, map: out.map };
    },
  };
}

export default decorators;
