import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { applyEdits } from '../packages/bun/src/transform.ts';
import { createCompilerHost } from '../packages/compiler/src/index';
import { parityAsync } from './aot-parity.ts';

const forms = resolve('packages/forms/src/index.ts');
mkdirSync(resolve('packages/forms/.cache'), { recursive: true });
const dir = mkdtempSync(resolve('packages/forms/.cache/aot-forms-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// One module, loaded as written (JIT) and with the compiler's shape plans applied (AOT).
const source = `import { array, field, form, group, nullable, variant } from '@joinbud/forms';
const line = group({ quantity: field<string>(), 'unit price': field<number>() });
const payment = variant('kind', {
  card: group({ kind: field<string>(), last4: field<string>() }),
  cash: group({ kind: field<string>() }),
});
const extra = { note: field<string>() };
const loose = group({ ...extra });
export const structure = group({
  customer: field<string>(),
  lines: array(line),
  payment,
  memo: nullable(loose),
});
export const make = (initial: unknown) =>
  form({ structure, initialValue: () => initial as never });
`;

let file = 0;
async function load(code: string) {
  const path = `${dir}/shapes${++file}.ts`;
  writeFileSync(path, code.replaceAll("'@joinbud/forms'", JSON.stringify(forms)));
  return import(path);
}

const host = createCompilerHost();
afterAll(() => host.close());
const result = await host.transform({
  source,
  sourceRevision: 1,
  sourceId: 'shapes.ts',
  environment: 'client',
  buildGeneration: host.beginBuild(),
});

test('the compiler plans every group and variant with literal keys and leaves the rest', () => {
  expect(result.forms.map((u) => u.mode)).toEqual(['aot', 'aot', 'aot', 'aot', 'jit', 'aot']);
  expect(result.forms[4].reason).toBe('members are not a literal object of named keys');
  const planned = applyEdits(source, [...result.edits, ...result.formPlans]);
  expect(planned).toContain(`import { formPlan as __joinbud_formPlan } from '@joinbud/forms';`);
  expect(planned).toContain(
    `__joinbud_formPlan(group({ quantity: field<string>(), 'unit price': field<number>() }), 1, ["quantity","unit price"])`,
  );
  expect(planned).toContain(`__joinbud_formPlan(variant('kind', {`);
  expect(planned).toContain(`}), 1, ["card","cash"])`);
  // Without the plan edits the module is unchanged by them: that is the JIT build.
  expect(applyEdits(source, result.edits)).not.toContain('formPlan');
});

test('a form behaves the same with and without shape plans, errors included', async () => {
  const jit = await load(source);
  const aot = await load(applyEdits(source, [...result.edits, ...result.formPlans]));
  const good = {
    customer: 'Ada',
    lines: [
      { quantity: '2', 'unit price': 3 },
      { quantity: '1', 'unit price': 5 },
    ],
    payment: { kind: 'card', last4: '4242' },
    memo: null,
  };
  const fixtures = [
    good,
    { ...good, memo: { note: 'leave at door' } },
    { ...good, payment: { kind: 'cash' } },
    { ...good, lines: [{ quantity: '2' }] },
    { ...good, extra: 1 },
    { ...good, payment: { kind: 'cheque' } },
  ];
  // biome-ignore lint/suspicious/noExplicitAny: the fixture module is untyped here.
  const run = async (mod: any, initial: unknown) => {
    const f = mod.make(initial);
    try {
      f.fields.customer.setValue('Grace');
      f.fields.lines.insert(0, { quantity: '9', 'unit price': 1 });
      f.fields.lines.at(1).fields.quantity.markTouched();
      f.patchValue({ customer: 'Hopper' });
      const before = [f.value(), f.status(), f.dirty(), f.touched()];
      const outcome = await f.validate();
      const { revision: _, ...snapshot } = f.snapshot();
      // Node IDs start with a random per-form prefix; keep only the sequence number.
      const stable = JSON.parse(JSON.stringify(snapshot).replace(/"[0-9a-f-]{36}-(\d+)"/g, '"$1"'));
      return [before, outcome.status, f.status(), f.errors(), stable];
    } finally {
      f.dispose();
    }
  };
  // The first three are valid inputs: they must run through, not fail early in both modes.
  for (const initial of fixtures.slice(0, 3)) {
    const [before] = (await run(jit, initial)) as [unknown[]];
    expect((before[0] as { customer: string }).customer).toBe('Hopper');
  }
  expect(
    await parityAsync(
      fixtures,
      (initial) => run(jit, initial),
      (initial) => run(aot, initial),
    ),
  ).toEqual([]);
});

test('a stale or unknown-format plan is ignored', async () => {
  const { formPlan, group, field, form } = await import(forms);
  const shape = group({ a: field(), b: field() });
  formPlan(shape, 1, ['b', 'a']); // wrong order: stale, ignored
  formPlan(shape, 99, ['a', 'b']); // unknown format: ignored
  const f = form({ structure: shape, initialValue: () => ({ a: 'x', b: 'y' }) });
  expect(Object.keys(f.value())).toEqual(['a', 'b']);
  f.dispose();
});

test('a Bun production build applies the plans and reports one forms unit per shape', async () => {
  const { build } = await import('../packages/bun/src/index.ts');
  const root = mkdtempSync(`${dir}/bun-`);
  writeFileSync(
    `${root}/index.html`,
    '<!doctype html><html><body><script type="module" src="./main.ts"></script></body></html>',
  );
  writeFileSync(`${root}/main.ts`, `${source}\nconsole.log(make);\n`);
  for (const forms of [true, false]) {
    await build({ root, transforms: true, aot: { forms } });
    const report = JSON.parse(await Bun.file(`${root}/dist/joinbud/compiler-report.json`).text());
    const units = report.aot.units.filter((u: { area: string }) => u.area === 'forms');
    expect(units.length).toBe(forms ? 6 : 0);
    const bundle = (
      await Promise.all(
        [...new Bun.Glob('**/*.js').scanSync(`${root}/dist`)].map((f) =>
          Bun.file(`${root}/dist/${f}`).text(),
        ),
      )
    ).join('\n');
    expect(bundle.includes('"unit price"]')).toBe(forms);
  }
});
