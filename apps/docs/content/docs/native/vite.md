# Vite adapter

`@joinbud/native-vite` records which file is the desktop entry inside a Vite configuration you already have. The web build is not changed: the plugin adds no transforms and no output. It only gives the native commands a place to read the entry from.

Use it when one project builds both a web app and a desktop app. Without it, the same project can keep the web target and pass `--target native --entry <file>` to [`joinbud`](../cli/index.md#targets); `joinbud` does not read the Vite config.

## Configure

```ts
// vite.config.ts
import { nativeDesktop } from '@joinbud/native-vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), nativeDesktop({ entry: 'src/desktop.tsx', native: 'src/subtotal.ts' })],
});
```

`entry` is the module that default-exports the desktop component, relative to Vite's project root. `native` is the optional [Rust module](rust-modules.md).

## Commands

| Command                                | What it does                          |
| -------------------------------------- | ------------------------------------- |
| `vite build`                           | Builds the web app, exactly as before |
| `joinbud-native-vite analyze [--json]` | Checks the desktop entry              |
| `joinbud-native-vite build`            | Builds the native app                 |
| `joinbud-native-vite run`              | Opens the last native build           |
| `joinbud-native-vite dev`              | Starts the native development loop    |

Each command loads the Vite config to find the project root and the entry, then runs the matching `@joinbud/native` command there, passing `native` as `--native-module`. `--config <file>` selects another config file and `--mode <name>` another mode; the default mode is `native`.

The same commands through `joinbud`, with the entry given on the command line:

```sh
joinbud analyze --target native --entry src/desktop.tsx --native-module src/subtotal.ts
joinbud build --target native --entry src/desktop.tsx --native-module src/subtotal.ts
joinbud run --target native
```

Vite's plugins and transforms apply to the web build only. The desktop entry is bundled by JoinBud Native, so a Vite-only feature such as `import.meta.glob` is not available in it.

## Sharing components

Web and desktop entries can import the same components as long as those components render [native elements](elements.md) on the desktop path. In practice, share logic, hooks and state, and keep a thin view layer per target.

## From a script

::example native-vite

## Versions

Version 0.2.0 requires Vite 8.4.2 and the `@joinbud/native` of the same release.

## API reference

- [`nativeDesktop`](/docs/api/native-vite/nativeDesktop), [`runNativeDesktop`](/docs/api/native-vite/runNativeDesktop), [`NativeDesktopOptions`](/docs/api/native-vite/NativeDesktopOptions), [`NativeViteOptions`](/docs/api/native-vite/NativeViteOptions)
