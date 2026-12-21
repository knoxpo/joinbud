import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decorators as bunDecorators } from './bun.ts';
import { lower } from './lower.ts';
import { trace } from './typecheck.ts';

const source = `const é = 'ünïcode';
@twice
export function add(a: number, b: number) { return a + b; }
`;

describe('lower', () => {
  test('rewrites a decorated function and maps it back to the source', () => {
    const out = lower('src/math.ts', source);
    expect(out?.diagnostics).toEqual([]);
    expect(out?.code).toContain("import { __jbDecorate } from '@joinbud/decorators';");
    expect(out?.code).toContain('export const add = __jbDecorate(');
    expect(out?.code).toContain('[twice]');
    expect(out?.code).toContain("const é = 'ünïcode';");
    expect(out?.map.sources).toEqual(['src/math.ts']);
  });

  test('leaves files without decorators alone', () => {
    expect(lower('a.ts', 'export const x = 1;')).toBeNull();
    expect(lower('a.ts', "const mail = 'me@example.com';")).toBeNull();
  });

  test('reports JB-DEC diagnostics with a source position', () => {
    const out = lower('a.ts', 'function outer() {\n  @twice\n  function inner() {}\n}\n');
    expect(out?.diagnostics[0]).toMatchObject({ code: 'JB-DEC-001', line: 2 });
  });
});

test('Bun.build runs decorated functions through the plugin', async () => {
  // Inside the package, so `@joinbud/decorators` resolves by self-reference to dist/.
  mkdirSync(join(import.meta.dir, '../dist'), { recursive: true });
  const dir = mkdtempSync(join(import.meta.dir, '../dist/fixture-'));
  writeFileSync(
    join(dir, 'main.ts'),
    `import { defineDecorator } from '@joinbud/decorators';
const twice = defineDecorator('twice', (fn: (n: number) => number) => (n: number) => fn(fn(n)));
@twice
export function inc(n: number) { return n + 1; }
console.log(inc(1));
`,
  );
  const result = await Bun.build({
    entrypoints: [join(dir, 'main.ts')],
    outdir: join(dir, 'out'),
    target: 'bun',
    plugins: [bunDecorators()],
  });
  expect(result.success).toBe(true);
  const run = Bun.spawnSync(['bun', join(dir, 'out', 'main.js')]);
  rmSync(dir, { recursive: true });
  expect(run.stdout.toString().trim()).toBe('3');
});

test('the Node-API addon and WASM produce the same output', () => {
  const script = `import { backend, lower } from './lower.ts';
console.log(JSON.stringify([backend(), lower('a.ts', ${JSON.stringify(source)})?.code]));`;
  const run = (backend?: string) =>
    JSON.parse(
      Bun.spawnSync(['bun', '-e', script], {
        cwd: import.meta.dir,
        env: { ...process.env, JOINBUD_DECORATORS_BACKEND: backend },
      }).stdout.toString(),
    ) as [string, string];
  const [nativeBackend, nativeCode] = run();
  const [wasmBackend, wasmCode] = run('wasm');
  expect(wasmBackend).toBe('wasm');
  // A workspace build always has the host addon in native/.
  expect(nativeBackend).toBe('native');
  expect(nativeCode).toBe(wasmCode);
});

test('the source map points copied decorators back at their `@` line', () => {
  const out = lower('a.ts', source);
  const code = out?.code ?? '';
  const at = code.lastIndexOf('[twice]') + 1;
  const before = code.slice(0, at);
  const line = before.split('\n').length - 1;
  const column = at - (before.lastIndexOf('\n') + 1);
  // `@twice` is line 2, column 1 in `source`; `twice` starts at column 2.
  expect(trace(out?.map.mappings ?? '', line, column)).toEqual({ line: 2, column: 2 });
});

test('check mode keeps every authored offset and maps decorators both ways', () => {
  const out = lower('src/math.ts', source, { mode: 'check' });
  const code = out?.code ?? '';
  // The authored text, decorators blanked, then a tail of check calls and the import.
  expect(code.slice(0, source.length)).toBe(source.replace('@twice', '      '));
  const lines = code.split('\n');
  const tail = lines.findIndex((l) => l.startsWith(';__jbDecorate(add, [twice]'));
  expect(tail).toBeGreaterThan(2);
  // `twice` on the `@` line maps to its copy in the check call, and back.
  const generated = out?.toGenerated({ line: 1, character: 3 });
  expect(generated?.line).toBe(tail);
  expect(lines[tail]?.slice(generated?.character, (generated?.character ?? 0) + 3)).toBe('ice');
  expect(out?.toSource(generated ?? { line: 0, character: 0 })).toEqual({ line: 1, character: 3 });
  expect(out?.toGenerated({ line: 2, character: 16 })).toEqual({ line: 2, character: 16 });
});
