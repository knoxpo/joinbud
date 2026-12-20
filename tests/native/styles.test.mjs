import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { analyzeStyles } from '../../packages/native/dist/styles.js';

const root = process.cwd();
const inputs = ['src/App.tsx', 'src/styles.css'];

function project(code, styles = '@import "tailwindcss";', extra = []) {
  return analyzeStyles({
    root,
    inputs,
    overlays: new Map([
      [resolve(root, inputs[0]), code],
      [resolve(root, inputs[1]), styles],
      ...extra.map(([file, text]) => [resolve(root, file), text]),
    ]),
  });
}

function byClass(analysis) {
  const rules = new Map();
  for (const rule of analysis.styleMap.rules) {
    rules.set(rule.className, [...(rules.get(rule.className) ?? []), rule]);
  }
  return rules;
}

function declarations(analysis, className) {
  return byClass(analysis).get(className)?.[0].declarations;
}

test('translates utilities and theme tokens into ordered GPUI declarations', async () => {
  const analysis = await project(
    '<div className="flex flex-col w-full px-4 p-2 rounded-md border bg-brand text-sm" />',
    '@import "tailwindcss"; @theme { --color-brand: #1266aa; }',
  );
  assert.deepEqual(analysis.diagnostics, []);
  assert.deepEqual(analysis.warnings, []);
  assert.equal(analysis.styleMap.version, 2);
  assert.deepEqual(declarations(analysis, 'flex'), [{ property: 'display', value: 'flex' }]);
  assert.deepEqual(declarations(analysis, 'bg-brand'), [
    { property: 'background-color', value: 0x1266aaff },
  ]);
  assert.deepEqual(declarations(analysis, 'w-full'), [{ property: 'width', value: { rel: 1 } }]);
  assert.deepEqual(declarations(analysis, 'text-sm'), [
    { property: 'font-size', value: 14 },
    { property: 'line-height', value: { rel: 1.25 / 0.875 } },
  ]);
  assert.deepEqual(declarations(analysis, 'border'), [
    { property: 'border-style', value: 'solid' },
    ...['top', 'right', 'bottom', 'left'].map((side) => ({
      property: `border-${side}-width`,
      value: 1,
    })),
  ]);
  const order = analysis.styleMap.rules.map((rule) => rule.className);
  assert.ok(order.indexOf('p-2') < order.indexOf('px-4'));
});

test('finds candidates in clsx calls, template strings, arrays and config objects', async () => {
  const analysis = await project(`
import clsx from 'clsx';
const tones = { primary: 'bg-sky-500 text-white', quiet: 'bg-transparent' };
const sizes = ['p-1', 'p-2'];
export function Button({ tone, size, wide }) {
  return <button className={clsx('rounded-lg', tones[tone], sizes[size], wide && 'w-64', \`gap-\${3}  \${wide ? 'grow' : 'shrink-0'}\`)} />;
}`);
  assert.deepEqual(analysis.diagnostics, []);
  const rules = byClass(analysis);
  for (const name of [
    'rounded-lg',
    'bg-sky-500',
    'text-white',
    'bg-transparent',
    'p-1',
    'p-2',
    'w-64',
    'grow',
    'shrink-0',
  ]) {
    assert.ok(rules.has(name), name);
  }
  assert.deepEqual(rules.get('bg-transparent')[0].declarations, [
    { property: 'background-color', value: 0 },
  ]);
});

test('compiles interaction, group, dark and responsive variants', async () => {
  const analysis = await project(
    `<div className="group dark:bg-black hover:bg-white focus:underline focus-visible:ring-2 active:opacity-75 disabled:opacity-50 group-hover:italic group-hover/card:font-bold sm:p-1 md:p-2 lg:p-3 xl:p-4 2xl:p-5 max-md:hidden min-[500px]:flex max-[900px]:block hover:focus:bg-red-500" />`,
  );
  assert.deepEqual(analysis.diagnostics, []);
  const rule = (name) => {
    const { declarations: _, ...variant } = byClass(analysis).get(name)[0];
    return variant;
  };
  assert.deepEqual(rule('hover:bg-white'), { className: 'hover:bg-white', state: 'hover' });
  assert.equal(rule('focus:underline').state, 'focus');
  assert.equal(rule('focus-visible:ring-2').state, 'focus-visible');
  assert.equal(rule('active:opacity-75').state, 'active');
  assert.equal(rule('disabled:opacity-50').state, 'disabled');
  assert.deepEqual(rule('group-hover:italic'), {
    className: 'group-hover:italic',
    state: 'group-hover',
    group: 'group',
  });
  assert.equal(rule('group-hover/card:font-bold').group, 'group/card');
  // Tailwind's default dark variant is the prefers-color-scheme media query.
  assert.deepEqual(rule('dark:bg-black'), { className: 'dark:bg-black', dark: true });
  assert.deepEqual(
    ['sm:p-1', 'md:p-2', 'lg:p-3', 'xl:p-4', '2xl:p-5'].map((name) => rule(name).minWidth),
    [640, 768, 1024, 1280, 1536],
  );
  assert.equal(rule('max-md:hidden').maxWidth, 768);
  assert.equal(rule('min-[500px]:flex').minWidth, 500);
  assert.equal(rule('max-[900px]:block').maxWidth, 900);
  assert.deepEqual(declarations(analysis, 'focus-visible:ring-2'), [
    { property: 'ring-width', value: 2 },
  ]);
  assert.ok(!byClass(analysis).has('hover:focus:bg-red-500'));
  assert.match(
    analysis.warnings.find((w) => w.message.includes('hover:focus:bg-red-500')).message,
    /one interaction state/,
  );

  const custom = await project(
    '<div className="dark:text-white" />',
    '@import "tailwindcss"; @custom-variant dark (&:where(.dark, .dark *));',
  );
  assert.deepEqual(byClass(custom).get('dark:text-white')[0], {
    className: 'dark:text-white',
    dark: true,
    declarations: [{ property: 'color', value: 0xffffffff }],
  });
});

test('reads arbitrary values, opacity modifiers, negatives and space utilities', async () => {
  const analysis = await project(
    '<div className="w-[123px] h-[50%] bg-[#0af] text-[#11223344] bg-red-500/50 -mt-2 space-x-4 space-y-2 rounded-full shadow-md inset-0 aspect-video basis-1/3" />',
  );
  assert.deepEqual(analysis.diagnostics, []);
  assert.deepEqual(declarations(analysis, 'w-[123px]'), [{ property: 'width', value: 123 }]);
  assert.deepEqual(declarations(analysis, 'h-[50%]'), [
    { property: 'height', value: { rel: 0.5 } },
  ]);
  assert.deepEqual(declarations(analysis, 'bg-[#0af]'), [
    { property: 'background-color', value: 0x00aaffff },
  ]);
  assert.deepEqual(declarations(analysis, 'text-[#11223344]'), [
    { property: 'color', value: 0x11223344 },
  ]);
  assert.equal(declarations(analysis, 'bg-red-500/50')[0].value & 0xff, 0x80);
  assert.deepEqual(declarations(analysis, '-mt-2'), [{ property: 'margin-top', value: -8 }]);
  assert.deepEqual(declarations(analysis, 'space-x-4'), [{ property: 'column-gap', value: 16 }]);
  assert.deepEqual(declarations(analysis, 'space-y-2'), [{ property: 'row-gap', value: 8 }]);
  assert.equal(declarations(analysis, 'rounded-full')[0].value, 9999);
  assert.deepEqual(declarations(analysis, 'shadow-md'), [
    {
      property: 'box-shadow',
      value: [
        { x: 0, y: 4, blur: 6, spread: -1, color: 0x0000001a },
        { x: 0, y: 2, blur: 4, spread: -2, color: 0x0000001a },
      ],
    },
  ]);
  assert.equal(declarations(analysis, 'inset-0').length, 4);
  assert.deepEqual(declarations(analysis, 'aspect-video'), [
    { property: 'aspect-ratio', value: 16 / 9 },
  ]);
  assert.deepEqual(declarations(analysis, 'basis-1/3'), [
    { property: 'flex-basis', value: { rel: ((1 / 3) * 100) / 100 } },
  ]);
});

test('compiles grid tracks and placement', async () => {
  const analysis = await project(
    '<div className="grid grid-cols-3 grid-rows-2 col-span-2 col-span-full row-span-3 col-start-2 gap-x-4 place-items-center" />',
  );
  assert.deepEqual(analysis.diagnostics, []);
  assert.deepEqual(declarations(analysis, 'grid'), [{ property: 'display', value: 'grid' }]);
  assert.deepEqual(declarations(analysis, 'grid-cols-3'), [{ property: 'grid-cols', value: 3 }]);
  assert.deepEqual(declarations(analysis, 'grid-rows-2'), [{ property: 'grid-rows', value: 2 }]);
  assert.deepEqual(declarations(analysis, 'col-span-2'), [{ property: 'col-span', value: 2 }]);
  assert.deepEqual(declarations(analysis, 'col-span-full'), [
    { property: 'col-span', value: 'full' },
  ]);
  assert.deepEqual(declarations(analysis, 'row-span-3'), [{ property: 'row-span', value: 3 }]);
  assert.deepEqual(declarations(analysis, 'col-start-2'), [{ property: 'col-start', value: 2 }]);
  assert.deepEqual(declarations(analysis, 'gap-x-4'), [{ property: 'column-gap', value: 16 }]);
  assert.deepEqual(declarations(analysis, 'place-items-center'), [
    { property: 'align-items', value: 'center' },
  ]);
});

test('accepts Tailwind stylesheets with @utility, @apply, @source and plain class rules', async () => {
  const analysis = await project(
    '<div className="card btn tab-4" />',
    `@import "tailwindcss";
@source inline("underline");
@theme { --color-brand: #102030; }
@utility tab-4 { tab-size: 4; padding: 2px; }
.btn { @apply px-2 font-semibold; color: var(--color-brand); }
.card { padding: 1rem; }`,
  );
  assert.deepEqual(analysis.diagnostics, []);
  assert.deepEqual(analysis.warnings, []);
  assert.deepEqual(declarations(analysis, 'card'), [
    ...['top', 'right', 'bottom', 'left'].map((side) => ({
      property: `padding-${side}`,
      value: 16,
    })),
  ]);
  const button = byClass(analysis)
    .get('btn')
    .flatMap((rule) => rule.declarations);
  assert.deepEqual(button, [
    { property: 'padding-left', value: 8 },
    { property: 'padding-right', value: 8 },
    { property: 'font-weight', value: 600 },
    { property: 'color', value: 0x102030ff },
  ]);
  assert.equal(declarations(analysis, 'tab-4').length, 4);
  assert.deepEqual(declarations(analysis, 'underline'), [
    { property: 'text-decoration-line', value: 'underline' },
  ]);
});

test('warns and skips what GPUI cannot draw, or fails in strict mode', async () => {
  const code = 'export const A = () => <div className="p-2 rotate-45 transition blur-sm" />;\n';
  const css = '@import "tailwindcss";\nbody { margin: 0 }\n';
  const analysis = await project(code, css);
  assert.deepEqual(analysis.diagnostics, []);
  assert.deepEqual(declarations(analysis, 'p-2').length, 4);
  assert.ok(!byClass(analysis).has('rotate-45'));
  const warning = analysis.warnings.find((w) => w.message.includes('"rotate-45"'));
  assert.deepEqual(
    { ...warning, message: undefined },
    {
      file: 'src/App.tsx',
      line: 1,
      column: 44,
      code: 'NATIVE_STYLE_UNSUPPORTED',
      severity: 'warning',
      message: undefined,
    },
  );
  assert.match(warning.message, /GPUI cannot draw transforms/);
  assert.ok(analysis.warnings.some((w) => /"transition".*animate/.test(w.message)));
  assert.ok(analysis.warnings.some((w) => /"blur-sm".*filters/.test(w.message)));
  const body = analysis.warnings.find((w) => w.message.includes('"body"'));
  assert.deepEqual([body.file, body.line], ['src/styles.css', 2]);

  const strict = await project(code, css, [
    ['package.json', JSON.stringify({ joinbud: { strictStyles: true } })],
  ]);
  assert.deepEqual(strict.warnings, []);
  assert.equal(strict.diagnostics.length, analysis.warnings.length);
  assert.ok(
    strict.diagnostics.every(
      (d) => d.severity === 'error' && d.code === 'NATIVE_STYLE_UNSUPPORTED',
    ),
  );
});

test('reports stylesheet syntax errors at their source', async () => {
  const analysis = await project('<div />', '@import "tailwindcss";\n.card { color: red;');
  assert.equal(analysis.diagnostics.length, 1);
  assert.equal(analysis.diagnostics[0].file, 'src/styles.css');
  assert.equal(analysis.diagnostics[0].line, 2);
  assert.equal(analysis.diagnostics[0].severity, 'error');
});

test('stops at self-referencing and exponentially expanding variables', async () => {
  const doubling = Array.from({ length: 40 }, (_, i) => `--v${i + 1}: var(--v${i}) var(--v${i});`);
  const analysis = await project(
    '<div className="card loop" />',
    `@import "tailwindcss";
:root { --v0: 1px; ${doubling.join(' ')} --self: var(--self); }
.card { padding: var(--v40); }
.loop { padding: var(--self); }`,
  );
  assert.deepEqual(analysis.diagnostics, []);
  assert.ok(!byClass(analysis).has('card'));
  assert.ok(!byClass(analysis).has('loop'));
  assert.ok(analysis.warnings.some((w) => w.message.includes('"loop"')));
});

test('does not load Tailwind plugins', async () => {
  const analysis = await project('<div />', '@import "tailwindcss";\n@plugin "./plugin.js";');
  assert.equal(analysis.diagnostics.length, 1);
  assert.equal(analysis.diagnostics[0].severity, 'error');
});

test('Tailwind imports cannot leave the Tailwind package', async () => {
  const analysis = await project(
    '<div className="flex" />',
    '@import "tailwindcss/../../../../../../etc/hosts";',
  );
  assert.equal(analysis.diagnostics.length > 0, true);
  assert.match(analysis.diagnostics[0].message, /Tailwind's own files only|project files only/);
});
