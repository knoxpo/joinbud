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
   * Adds the same lowering to Vite's dependency scan, which parses source without the
   * project's plugins and would otherwise stop at the first `@` on a function.
   * @returns Configuration merged into the project's.
   */
  config(): {
    optimizeDeps: { rolldownOptions: { plugins: ScanPlugin[] } };
  };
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

/** A Rolldown plugin for Vite's dependency scan, typed structurally like the rest. */
export interface ScanPlugin {
  /** Name shown in Rolldown's logs. */
  name: 'joinbud-decorators-scan';
  /**
   * Lowers one scanned module.
   * @param code - Module text.
   * @param id - Module id.
   * @returns The lowered code, or `null` to leave the module alone.
   */
  transform(code: string, id: string): { code: string } | null;
}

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
    config() {
      const scan: ScanPlugin = {
        name: 'joinbud-decorators-scan',
        transform(code, id) {
          if (!include.test(id) || id.includes('/node_modules/')) return null;
          const out = lower(id, code, { module: relative(root, id).split(sep).join('/') });
          // The scan only collects imports. A module that fails to lower is reported by the
          // real transform when it is requested, with full diagnostics.
          if (!out || out.diagnostics.length) return null;
          return { code: out.code };
        },
      };
      return { optimizeDeps: { rolldownOptions: { plugins: [scan] } } };
    },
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
