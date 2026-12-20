/** Check imports for the native entry and report which dependencies have conformance evidence. */
import assert from 'node:assert/strict';
import {
  addonDiagnostic,
  addonWarning,
  compatibilityQualifications,
  compatibilityReport,
  currentCompatibilityTarget,
  importDiagnostic,
  isServerOnlyFile,
  nativeAddon,
  qualifiedTarget,
  qualifyNativeAddon,
  serverOnlyDiagnostic,
} from '@joinbud/native-compat';

// #region imports
// `importDiagnostic` reads the specifier only. It never loads the module.
const specifiers = ['zod', 'react-dom/client', 'server-only', 'node:missing', './scanner.node'];
const codes = specifiers.map((specifier) => importDiagnostic(specifier)?.code);
console.log(codes);
// [undefined, undefined, 'NATIVE_COMPAT_SERVER_ONLY', 'NATIVE_COMPAT_NODE_API',
//  'NATIVE_COMPAT_ADDON']

// Built-ins depend on the runtime the app chose in package.json.
const onNode = importDiagnostic('bun:sqlite', 'node')?.code; // NATIVE_COMPAT_RUNTIME
const onBun = importDiagnostic('bun:sqlite', 'bun'); // undefined

// Project files named `*.server.*` are server-only by convention.
const file = 'src/orders.server.ts';
const serverOnly = isServerOnlyFile(file) ? serverOnlyDiagnostic(file) : undefined;
console.log(serverOnly?.message);
// Server-only import "src/orders.server.ts" cannot run in the native entry.
// #endregion

// #region report
// Evidence is exact: one dependency version, one entry point, one runtime and machine.
console.log(qualifiedTarget); // the runtime and machine the probes ran on
console.log(compatibilityQualifications.map((record) => record.entrypoint));

const report = compatibilityReport({
  // Resolved packages with the entry points the application imports.
  packages: [
    { name: 'zod', version: '4.6.7', entrypoints: ['zod'] },
    { name: 'zod', version: '4.6.8', entrypoints: ['zod'] },
    { name: 'date-fns', version: '4.1.0', entrypoints: ['date-fns'] },
  ],
  // Every reached specifier. Built-in modules are reported under their `node:` name.
  imports: ['zod', 'date-fns', 'node:crypto', 'fs/promises'],
  target: qualifiedTarget, // defaults to the current process
});
console.log(report.packages.map((entry) => entry.status));
// ['supported', 'analyzable', 'analyzable']: only the probed version of zod is supported
console.log(report.builtins.map((entry) => [entry.name, entry.capabilities]));
// [['node:crypto', []], ['node:fs/promises', ['filesystem']]]

// On any other runtime or machine, the same imports are analyzable and not supported.
const here = currentCompatibilityTarget();
const local = compatibilityReport({ packages: [], imports: ['node:crypto'], target: here });
// #endregion

// #region addon
// A native addon qualifies only at its probed version and on the qualified target.
const addon = qualifyNativeAddon(nativeAddon, '4.3.5', qualifiedTarget);
console.log(addon?.deployment, addon?.sha256?.length); // external 64
const otherVersion = qualifyNativeAddon(nativeAddon, '4.3.4', qualifiedTarget); // undefined
// Any other addon builds with a warning, unless its package excludes the target machine.
const otherBinary = addonDiagnostic(
  { name: '@tailwindcss/oxide-linux-x64-gnu', version: '4.3.5', os: ['linux'], cpu: ['x64'] },
  qualifiedTarget,
)?.code; // NATIVE_COMPAT_ADDON
// The build prints this for each addon it keeps outside the bundle.
const warning = addonWarning({ name: 'better-sqlite3', version: '12.4.1' }, qualifiedTarget);
console.log(warning); // better-sqlite3@12.4.1 contains a native addon. It loads from ...
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.deepEqual(codes, [
  undefined,
  undefined,
  'NATIVE_COMPAT_SERVER_ONLY',
  'NATIVE_COMPAT_NODE_API',
  'NATIVE_COMPAT_ADDON',
]);
assert.equal(onNode, 'NATIVE_COMPAT_RUNTIME');
assert.equal(onBun, undefined);
assert.equal(isServerOnlyFile('src/orders.ts'), false);
assert.equal(
  serverOnly?.message,
  'Server-only import "src/orders.server.ts" cannot run in the native entry.',
);
assert.deepEqual(
  report.packages.map((entry) => entry.status),
  ['supported', 'analyzable', 'analyzable'],
);
assert.deepEqual(report.packages[0].probes, ['validation']);
assert.deepEqual(
  report.builtins.map((entry) => [entry.name, entry.status, entry.capabilities]),
  [
    ['node:crypto', 'supported', []],
    ['node:fs/promises', 'supported', ['filesystem']],
  ],
);
assert.equal(report.profile, 'compatibility');
// Examples run on Bun, which has no recorded `node:crypto` probe.
assert.equal(here.runtime, 'bun');
assert.equal(local.builtins[0].status, 'analyzable');
assert.equal(qualifyNativeAddon(nativeAddon, '4.3.5'), undefined);
assert.equal(addon?.deployment, 'external');
assert.equal(addon?.sha256?.length, 64);
assert.equal(otherVersion, undefined);
assert.equal(otherBinary, 'NATIVE_COMPAT_ADDON');
assert.equal(importDiagnostic(nativeAddon), undefined);
assert.equal(compatibilityQualifications.length, 12);
assert.match(warning, /^better-sqlite3@12\.4\.1 contains a native addon.*darwin\/arm64/);
