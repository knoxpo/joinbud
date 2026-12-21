/**
 * Bun plugin for `Bun.build({ plugins: [decorators()] })`, and for `bun run` / `bun test` through
 * `bunfig.toml`: `preload = ["@joinbud/decorators/bun/register"]`.
 */
import type { BunPlugin } from 'bun';
import { formatDiagnostics, lower } from './lower.ts';

export interface DecoratorsPluginOptions {
  /** Files to lower. Defaults to TS and JS modules outside `node_modules`. */
  include?: RegExp;
}

export function decorators(options: DecoratorsPluginOptions = {}): BunPlugin {
  const filter = options.include ?? /\.[cm]?[tj]sx?$/;
  return {
    name: 'joinbud-decorators',
    setup(build) {
      build.onLoad({ filter }, async (args) => {
        const code = await Bun.file(args.path).text();
        // Return the text even when unchanged: Bun's runtime plugins reject an empty result.
        const out = args.path.includes('/node_modules/') ? null : lower(args.path, code);
        if (!out) return { contents: code, loader: args.loader };
        if (out.diagnostics.length) throw new Error(formatDiagnostics(args.path, out.diagnostics));
        // Bun's onLoad takes no source map; the lowering keeps each function at its line and column.
        return { contents: out.code, loader: args.loader };
      });
    },
  };
}

export default decorators;
