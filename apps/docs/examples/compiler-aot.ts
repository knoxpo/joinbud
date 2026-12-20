/** Choose which framework areas a production build compiles ahead of time, and read the result. */
import assert from 'node:assert/strict';
import {
  type AotUnit,
  aotAreas,
  aotFormat,
  aotReport,
  routeTableJit,
  routeUnits,
} from '@joinbud/compiler';

// #region aot
// The plugin option, as written in vite.config.ts: everything except forms.
const option = { forms: false };

// One switch per area; an area left out keeps the default, true.
const areas = aotAreas(option);
console.log(areas); // { router: true, di: true, components: true, forms: false }

// What a build records in joinbud/compiler-report.json. A unit the compiler could not
// prove stays on the run-time (JIT) path and says why.
const units: AotUnit[] = [
  {
    area: 'di',
    unit: 'src/app.ts#providers',
    mode: 'jit',
    format: aotFormat,
    reason: 'provider array built at run time',
  },
  { area: 'forms', unit: 'src/invoice.ts#shape', mode: 'aot', format: aotFormat, reason: null },
];
const report = aotReport(option, units);
for (const unit of report.units) console.log(unit.mode, unit.area, unit.unit, unit.reason ?? '');

// A plugin of your own reports the routes in the generated table, and swaps the table for
// undefined when the router area is off, so the router checks routes at run time.
const routeReport = aotReport(option, routeUnits(['home', 'invoice']));
const generated = 'export const routeTable = { format: 1, patterns: {"home":[]} } as const;';
const jit = routeTableJit(generated);
const served = jit
  ? generated.slice(0, jit.start) + jit.text + generated.slice(jit.end)
  : generated;
// #endregion

assert.deepEqual(areas, { router: true, di: true, components: true, forms: false });
assert.equal(report.format, aotFormat);
// The forms unit is dropped: forms is switched off.
assert.deepEqual(
  report.units.map((unit) => unit.unit),
  ['src/app.ts#providers'],
);
assert.throws(() => aotAreas({ templates: true } as never), /Unknown aot area/);
assert.equal(routeReport.units.length, 2);
assert.equal(served, 'export const routeTable = undefined;');
