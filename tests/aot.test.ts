import { expect, test } from 'bun:test';
import { aotAreas, aotFormat, aotReport } from '../packages/compiler/src/aot.ts';
import { parity } from './aot-parity.ts';

test('the aot option resolves to one switch per area, defaulting to on', () => {
  const all = { router: true, di: true, components: true, forms: true };
  expect(aotAreas()).toEqual(all);
  expect(aotAreas(true)).toEqual(all);
  expect(aotAreas(false)).toEqual({ router: false, di: false, components: false, forms: false });
  expect(aotAreas({ forms: false })).toEqual({ ...all, forms: false });
  expect(() => aotAreas({ router: true, templates: true } as never)).toThrow(
    'Unknown aot area "templates"',
  );
  expect(() => aotAreas({ di: 'yes' } as never)).toThrow('must be true or false');
  expect(() => aotAreas(null as never)).toThrow('boolean or an object');
});

test('the aot report drops units of disabled areas and sorts the rest', () => {
  const unit = (area: 'router' | 'di' | 'forms', name: string, mode: 'aot' | 'jit') => ({
    area,
    unit: name,
    mode,
    format: aotFormat,
    reason: mode === 'jit' ? 'built at run time' : null,
  });
  const report = aotReport({ forms: false }, [
    unit('di', 'b.ts#providers', 'jit'),
    unit('forms', 'f.ts#invoice', 'aot'),
    unit('router', 'z.ts#routes', 'aot'),
    unit('router', 'a.ts#routes', 'aot'),
  ]);
  expect(report.format).toBe(aotFormat);
  expect(report.units.map((u) => u.unit)).toEqual(['a.ts#routes', 'z.ts#routes', 'b.ts#providers']);
});

test('parity reports fixtures whose JIT and AOT outcomes differ, errors included', () => {
  const jit = (n: number) => {
    if (n < 0) throw new RangeError('negative');
    return { doubled: n * 2 };
  };
  expect(parity([0, 1, -1], jit, jit)).toEqual([]);
  const wrong = (n: number) => (n === 1 ? { doubled: 3 } : jit(n));
  expect(parity([0, 1], jit, wrong).map((m) => m.fixture)).toEqual([1]);
  const silent = (n: number) => ({ doubled: n * 2 });
  expect(parity([-1], jit, silent)).toEqual([
    {
      fixture: -1,
      jit: { error: { name: 'RangeError', message: 'negative' } },
      aot: { value: { doubled: -2 } },
    },
  ]);
});
