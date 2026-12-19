import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { analyzeStyles } from '../../packages/native/dist/styles.js';

const root = process.cwd();
const inputs = ['src/App.tsx', 'src/styles.css'];
const app = `export default function App({ muted }: { muted: boolean }) {
  return <div className="flex flex-col w-full px-4 p-2 rounded-md border bg-brand text-sm">
    <span className={muted ? "text-white" : "text-sky-500"}>Status</span>
  </div>;
}`;

function project(styles, code = app) {
  return analyzeStyles({
    root,
    inputs,
    overlays: new Map([
      [resolve(root, inputs[0]), code],
      [resolve(root, inputs[1]), styles],
    ]),
  });
}

test('Tailwind translates class and theme styles into ordered GPUI declarations', async () => {
  const analysis = await project('@import "tailwindcss"; @theme { --color-brand: #1266aa; }');
  assert.deepEqual(analysis.diagnostics, []);
  assert.equal(analysis.styleMap.version, 1);
  const rules = new Map(
    analysis.styleMap.rules.map(({ className, declarations }) => [className, declarations]),
  );
  assert.deepEqual(rules.get('flex'), [{ property: 'display', value: 'flex' }]);
  assert.deepEqual(rules.get('bg-brand'), [{ property: 'background-color', value: 0x1266aa }]);
  assert.deepEqual(rules.get('w-full'), [{ property: 'width-relative', value: 1 }]);
  assert.deepEqual(rules.get('text-sm'), [
    { property: 'font-size', value: 14 },
    { property: 'line-height', value: 1.25 / 0.875 },
  ]);
  assert.ok(rules.has('text-white') && rules.has('text-sky-500'));
  assert.ok([...rules.keys()].indexOf('p-2') < [...rules.keys()].indexOf('px-4'));

  const updated = await project('@theme { --color-brand: #225588; }');
  assert.deepEqual(updated.diagnostics, []);
  assert.equal(
    updated.styleMap.rules.find((r) => r.className === 'bg-brand')?.declarations[0].value,
    0x225588,
  );
});

test('JSX and stylesheet diagnostics preserve original sources', async () => {
  const unsupported = await project('', '<div className="hover:bg-black unknown-native" />');
  assert.deepEqual(unsupported.diagnostics, [
    {
      file: 'src/App.tsx',
      line: 1,
      column: 6,
      message: 'Unsupported native Tailwind class "hover:bg-black"',
    },
    {
      file: 'src/App.tsx',
      line: 1,
      column: 6,
      message: 'Unsupported native Tailwind class "unknown-native"',
    },
  ]);

  const dynamic = await project('', '\n<div className={globalThis.theme} />');
  assert.deepEqual(dynamic.diagnostics, [
    {
      file: 'src/App.tsx',
      line: 2,
      column: 6,
      message: 'Native className requires string literals or conditional literals',
    },
  ]);
  const css = await project('\n.card { color: #222; }', '<div />');
  assert.equal(css.diagnostics[0].file, 'src/styles.css');
  assert.equal(css.diagnostics[0].line, 2);
});
