/** Lower decorated functions, plug the lowering into Vite or Bun, and type-check the sources. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { decorators as bunDecorators } from '@joinbud/decorators/bun';
import { backend, formatDiagnostics, lower, mayHaveDecorators } from '@joinbud/decorators/lower';
import { trace, typecheck } from '@joinbud/decorators/typecheck';
import { decorators as viteDecorators } from '@joinbud/decorators/vite';

// #region lower
const source = `import { cache } from './cache.ts';

@cache()
export async function load(id: string) { return id; }
`;
// Runtime mode, for bundlers: the function becomes a decorated constant at the same position.
const built = lower('src/load.ts', source);
// Check mode, for tsc and editors: the function stays as written and the decorator becomes
// spaces, so every authored position is unchanged.
const checked = lower('src/load.ts', source, { mode: 'check' });
console.log(backend()); // 'native' where the platform addon is installed, otherwise 'wasm'
// #endregion lower

// #region problems
const nested = lower('src/bad.ts', 'function outer() {\n  @cache()\n  function inner() {}\n}\n');
const report = formatDiagnostics('src/bad.ts', nested?.diagnostics ?? []);
// #endregion problems

// #region plugins
const vitePlugin = viteDecorators(); // vite.config.ts: plugins: [decorators()]
const bunPlugin = bunDecorators(); // Bun.build({ plugins: [decorators()] })
// #endregion plugins

// #region typecheck
// The same as `joinbud-decorators typecheck -p tsconfig.json` on the command line.
const result = typecheck({ project: join(import.meta.dir, '../../decorators/tsconfig.json') });
// #endregion typecheck

assert(built && checked && mayHaveDecorators(source));
assert.match(built.code, /export const load = __jbDecorate\(/);
assert(checked.code.startsWith(source.replace('@cache()', '        ')));
// The map leads from the generated check call back to `cache` on the `@` line.
const lines = checked.code.split('\n');
const line = lines.findIndex((l) => l.includes('[cache()]'));
assert.deepEqual(trace(checked.map.mappings, line, lines[line]?.indexOf('cache()') ?? 0), {
  line: 3,
  column: 2,
});
assert(['native', 'wasm'].includes(backend()));
assert.equal(
  report,
  'src/bad.ts:2:3 JB-DEC-001 A decorator can only apply to a top-level function with a body; this function is nested.',
);
vitePlugin.configResolved({ root: '/app' });
// Built code records the module relative to the project root, never a local absolute path.
assert.equal(vitePlugin.transform(source, '/app/src/load.ts')?.code, built.code);
assert.equal(bunPlugin.name, 'joinbud-decorators');
assert.equal(result.exitCode, 0, result.output);
