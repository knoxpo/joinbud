/**
 * Vite plugin: `plugins: [decorators()]`. Runs before Vite's own TS transform, so `@` on a
 * function never reaches esbuild or Rollup.
 */
import { formatDiagnostics, lower } from './lower.ts';

export interface DecoratorsPluginOptions {
  /** Files to lower. Defaults to TS and JS modules outside `node_modules`. */
  include?: RegExp;
}

const defaultInclude = /^[^?\0]*\.[cm]?[tj]sx?$/;

/** A structural Vite plugin, so this package needs no `vite` dependency. */
export function decorators(options: DecoratorsPluginOptions = {}) {
  const include = options.include ?? defaultInclude;
  return {
    name: 'joinbud-decorators',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      if (!include.test(id) || id.includes('/node_modules/')) return null;
      const out = lower(id, code);
      if (!out) return null;
      if (out.diagnostics.length) throw new Error(formatDiagnostics(id, out.diagnostics));
      return { code: out.code, map: out.map };
    },
  };
}

export default decorators;
