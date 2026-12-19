/** Register a native desktop entry in a Vite configuration and run a native command for it. */
import assert from 'node:assert/strict';
import { type NativeViteCommand, nativeDesktop, runNativeDesktop } from '@joinbud/native-vite';
import { defineConfig } from 'vite';

// #region config
// vite.config.ts. The plugin records the entry paths and leaves the web build as it is.
const config = defineConfig({
  plugins: [
    nativeDesktop({
      entry: 'src/desktop.tsx', // default export: the React component for the window
      native: 'src/native.ts', // optional TypeScript module compiled to Rust
    }),
  ],
});
// #endregion

// #region run
// The `joinbud-native-vite` command calls this function. It loads the Vite configuration, reads
// the entry from its one `nativeDesktop` plugin and starts the JoinBud Native CLI in the project
// root. The promise resolves with the exit code of that process.
async function desktop(command: NativeViteCommand, configFile?: string) {
  process.exitCode = await runNativeDesktop(command, {
    configFile, // defaults to Vite's usual config discovery
    mode: 'native',
    json: command === 'analyze', // diagnostics as JSON; only `analyze` accepts it
  });
}
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
// `desktop` is not called here, because it would start a real native build.
const plugin = config.plugins?.[0] as ReturnType<typeof nativeDesktop>;
assert.equal(plugin.name, 'joinbud:native-desktop');
assert.deepEqual(plugin.api, { entry: 'src/desktop.tsx', native: 'src/native.ts' });
assert.equal(Object.isFrozen(plugin.api), true);
assert.throws(() => nativeDesktop({ entry: ' ' }), /requires a desktop entry/);
// The option check runs before any configuration is loaded or process is started.
await assert.rejects(
  runNativeDesktop('build', { json: true }),
  /only available for native analysis/,
);
assert.equal(typeof desktop, 'function');
