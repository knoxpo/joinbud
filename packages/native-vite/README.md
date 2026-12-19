# JoinBud Native for Vite

Choose a desktop entry in the same Vite configuration that already builds the browser app.

```ts
import { nativeDesktop } from '@joinbud/native-vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [nativeDesktop({ entry: 'src/desktop.tsx', native: 'src/subtotal.ts' })],
});
```

The desktop entry default-exports a React component. Its paths are relative to Vite's resolved project root. The `native` TypeScript-to-Rust module is optional.

- `vite build` builds the browser app.
- `joinbud-native-vite analyze` checks the desktop entry. Add `--json` for structured diagnostics.
- `joinbud-native-vite build` builds GPUI. `joinbud-native-vite run` opens the last successful native build.
- `joinbud-native-vite dev` starts the native development loop.

The adapter defaults to Vite's `native` mode. Select a different config file or mode with `--config` and `--mode`. Vite's web plugins and transforms apply to the web build. JoinBud Native uses its own bundle, host capabilities, and diagnostics for the desktop entry.

Keep shared components client-safe. Mark server modules with a `.server` filename or an explicit `server-only` marker. The native analyzer reports a reached server-only module with its source location and import chain.

Version 0.2.4 pairs this package with Vite 8.4.2 and JoinBud Native `~0.2.4`. Use the JoinBud Native desktop prerequisites for macOS arm64, Linux x64 and arm64 with X11, or Windows x64.
