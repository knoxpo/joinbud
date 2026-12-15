/** Bundle an app with Bun instead of Vite, with the same compiler features. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type BuildOptions, build, joinbud } from '@joinbud/bun';
import devServerPlugin from '@joinbud/bun/serve';

// A tiny app for this example: an HTML entry and one compiled component.
const exampleApp = resolve(import.meta.dir, '../node_modules/.cache/bun-build-example');
mkdirSync(exampleApp, { recursive: true });
writeFileSync(
  join(exampleApp, 'index.html'),
  '<!doctype html><div id="root"></div><script type="module" src="./main.tsx"></script>',
);
writeFileSync(
  join(exampleApp, 'main.tsx'),
  `import { signal } from '@joinbud/signals';
export function Counter() {
  'use joinbud';
  const count = signal(0);
  return <button type="button" onClick={() => count.set(count() + 1)}>{count()}</button>;
}
console.log(Counter);
`,
);

// #region build
// The production build `joinbud build --bundler bun` runs: index.html into dist/,
// plus dist/joinbud/manifest.json and the compiler report.
const appDir = resolve(import.meta.dir, '../node_modules/.cache/bun-build-example');
const options: BuildOptions = { root: appDir, transforms: true };
const result = await build(options);
for (const output of result.outputs) console.log(output.kind, output.path);
// #endregion

// #region plugin
// The plugin on its own, in any Bun.build call. A 'bun' or 'node' target compiles
// for the server; 'browser' compiles for the client.
const server = await Bun.build({
  entrypoints: [join(appDir, 'main.tsx')],
  outdir: join(appDir, 'dist-server'),
  target: 'bun',
  plugins: [joinbud({ root: appDir, transforms: true })],
});
// #endregion

// #region serve
// Bun's dev server loads plugins by module name from bunfig.toml:
//   [serve.static]
//   plugins = ["@joinbud/bun/serve"]
// That module's default export is this plugin, with routes and transforms on.
console.log(devServerPlugin.name); // "joinbud"
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert(result.success && server.success);
assert.equal(devServerPlugin.name, 'joinbud');
const manifest = JSON.parse(readFileSync(join(appDir, 'dist/joinbud/manifest.json'), 'utf8'));
const entries = Object.values(manifest) as { file: string; isEntry?: boolean }[];
assert(entries.some((entry) => entry.isEntry && entry.file === 'index.html'));
const report = JSON.parse(readFileSync(join(appDir, 'dist/joinbud/compiler-report.json'), 'utf8'));
assert.equal(report.environment, 'client');
const serverCode = await server.outputs[0].text();
assert(serverCode.includes('useSignal(0)'), 'the component was compiled');
rmSync(appDir, { recursive: true, force: true });
