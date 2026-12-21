/**
 * Bun plugin for `Bun.build({ plugins: [decorators()] })`, and for `bun run` / `bun test` through
 * `bunfig.toml`: `preload = ["@joinbud/decorators/bun/register"]`.
 */

import { relative, sep } from 'node:path';
import type { BunPlugin } from 'bun';
import { formatDiagnostics, lower } from './lower.ts';

/** Which modules the Bun plugin lowers. */
export interface DecoratorsPluginOptions {
  /** Files to lower. Defaults to TypeScript modules (`.ts`, `.tsx`, `.mts`, `.cts`). */
  include?: RegExp;
}

/**
 * The Bun plugin, for `Bun.build` and for `Bun.plugin` at run time.
 * @param options - Which modules to lower.
 * @returns A plugin that lowers decorated modules as Bun loads them.
 */
export function decorators(options: DecoratorsPluginOptions = {}): BunPlugin {
  // TypeScript only by default: returning the text of a CommonJS `.js` module from a runtime
  // plugin changes how Bun interops with it (React's `jsx-runtime.js`, for one).
  const filter = options.include ?? /\.[cm]?tsx?$/;
  return {
    name: 'joinbud-decorators',
    setup(build) {
      build.onLoad({ filter }, async (args) => {
        const code = await Bun.file(args.path).text();
        // Return the text even when unchanged: Bun's runtime plugins reject an empty result.
        const out = args.path.includes('/node_modules/')
          ? null
          : lower(args.path, code, {
              module: relative(process.cwd(), args.path).split(sep).join('/'),
            });
        if (!out) return { contents: code, loader: args.loader };
        if (out.diagnostics.length) throw new Error(formatDiagnostics(args.path, out.diagnostics));
        // Bun's onLoad takes no source map; the lowering keeps each function at its line and column.
        return { contents: out.code, loader: args.loader };
      });
    },
  };
}

export default decorators;
