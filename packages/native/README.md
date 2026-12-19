# JoinBud Native standalone preview

JoinBud Native builds a standalone React application for GPUI on macOS arm64, Linux x64 and arm64 with X11, and Windows x64. The Stage 3 release includes eight versioned packages.

| Package                   | Contract                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------- |
| `@joinbud/native`         | CLI, application analysis, GPUI build, and an optional TypeScript-to-Rust module      |
| `@joinbud/native-react`   | React mount API, versioned host snapshots and events, and native JSX runtimes         |
| `@joinbud/native-types`   | Type declarations for JSX, host events, and commits                                   |
| `@joinbud/native-compat`  | Node compatibility decisions, dependency evidence, and unsupported import diagnostics |
| `@joinbud/native-vite`    | Optional Vite adapter for opting into a separate native entry                         |
| `@joinbud/native-joinbud` | Optional JoinBud adapter for mounting native UI with routing, forms, signals, and DI  |
| `@joinbud/native-api`     | Typed route and handler contracts with local and HTTP client transports               |
| `@joinbud/native-server`  | Optional Axum HTTP server that dispatches routes to a Node handler worker             |

React 19.3.1 runs in a Node worker. GPUI 0.3.0 owns the desktop window and native input. In the orders fixture, Cargo builds the selected TypeScript subtotal as a Rust executable. The React worker calls it and formats the result with `decimal.js` 10.6.0.

The packages are authored in `src/`. From the repository root, `bun run build:native` runs their TypeScript build scripts and writes the package distributions to `dist/` in each package. The types package emits declarations. The tooling and renderer emit ESM JavaScript and declarations.

## Install the desktop tarballs

Use Bun 1.4.5, Node 24.17.0, and Rust 1.100.1. Bun installs the packages, Node runs the CLI and the application worker, and Cargo builds the GPUI host.

- On macOS arm64, select an Xcode toolchain. GPUI compiles Metal shaders at runtime.
- On Linux x64 or arm64, use an X11 display, a Vulkan or OpenGL driver, a C toolchain, `pkg-config`, Fontconfig, and XKB with X11 support. On Debian these include `build-essential`, `libfontconfig1-dev`, `libxkbcommon-dev`, and `libxkbcommon-x11-dev`. For software rendering on Debian, `libvulkan1` and `mesa-vulkan-drivers` provide Vulkan, and `libegl-mesa0` and `libgl1-mesa-dri` provide OpenGL. Run from an X11 session with `DISPLAY` set.
- On Windows, use the x64 builds of Bun and Node and the `x86_64-pc-windows-msvc` Rust toolchain. Install Visual Studio Build Tools with the **Desktop development with C++** workload, the x64 MSVC tools, and a Windows SDK. GPUI uses Direct3D 11. On Windows on Arm, the x64 tools and application use Windows emulation.

In the emulated Debian x64 software-rendering test, Mesa llvmpipe showed a blank window with Vulkan and X11 Composite enabled. Software OpenGL passed in that setup. To select it for the same test setup, run `VK_DRIVER_FILES=/dev/null LIBGL_ALWAYS_SOFTWARE=1 bun run start`.

From the repository root, install the workspace and build the eight Stage 3 tarballs.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run pack:native:stage3 --destination dist/native/stage3-0.2.6
```

The tarballs and `SHA256SUMS` are in `dist/native/stage3-0.2.6/`. The pack task builds the package distributions and copies the two repository license files into temporary staging directories.

To try the standalone app from outside the repository, copy the fixture and configure the four standalone preview tarballs as local dependencies. The overrides resolve their unpublished internal dependencies from the same tarball set. The example uses Bash. On Windows, use Git Bash with the x64 tools on `PATH`.

```sh
artifacts="$PWD/dist/native/stage3-0.2.6"
preview_dir="$(mktemp -d)"
cp -R tests/fixtures/native/orders-desk/. "$preview_dir/"
cd "$preview_dir"

bun -e '
  const dir = process.argv.at(-1);
  const versions = {
    native: "0.2.6",
    "native-react": "0.2.0",
    "native-types": "0.2.0",
    "native-compat": "0.2.0",
  };
  const local = Object.fromEntries(
    Object.entries(versions).map(([name, version]) => [
      `@joinbud/${name}`,
      `file:${dir}/joinbud-${name}-${version}.tgz`,
    ]),
  );
  const file = Bun.file("package.json");
  const manifest = await file.json();
  Object.assign(manifest.dependencies, local);
  manifest.overrides = { ...manifest.overrides, ...local };
  await Bun.write(file, JSON.stringify(manifest, null, 2) + "\n");
' "$artifacts"

bun install --ignore-scripts
bun run build
bun run start
```

For a JavaScript example, copy `tests/fixtures/native/jsx-list` instead. Click one row to increment its count, then reverse the list to check that the count stays with the row.

## macOS arm64 Orders Desk installer

The 0.2.5 installer packages the GPUI host, Node 24.17.0, the React worker, the compiled styles, and the Rust subtotal executable. The app installs into `~/Applications` for the current user. Open **JoinBud Orders Desk** from that folder. The installed app uses its bundled runtime.

To rebuild the 0.2.5 installer, use the matching fixture and release tarballs. Verify the official `node-v24.17.0-darwin-arm64.tar.xz` against the Node release checksum, then extract it and use the SHA-256 of its `bin/node` as `node_sha256`.

```sh
bun run pack:native:macos \
  --artifacts dist/native/stage3-0.2.5 \
  --node-dist "$node_dist" \
  --node-sha256 "$node_sha256" \
  --destination dist/native/macos-arm64-0.2.5
```

The preview app is ad hoc signed. The local installer is unsigned. On the build Mac, install it with `installer -pkg <package-path> -target CurrentUserHomeDirectory`.

## Linux x64 Orders Desk installer

The 0.2.6 Debian package bundles the GPUI host, Node 24.17.0, the React worker, the compiled styles, and the Rust subtotal executable. Install on Debian 12 amd64 from an X11 session. Open **JoinBud Orders Desk** from the application menu or run `joinbud-orders-desk`.

```sh
sudo apt install ./JoinBud-Orders-Desk-0.2.6-linux-x64.deb
```

Build on Debian amd64 with Bun 1.4.5, Rust 1.100.1, the GPUI build dependencies above, and `dpkg-dev`. Verify the official `node-v24.17.0-linux-x64.tar.xz` against the Node release checksum, then extract it and use the SHA-256 of its `bin/node` as `node_sha256`.

```sh
bun run pack:native:linux \
  --artifacts dist/native/stage3-0.2.6 \
  --node-dist "$node_dist" \
  --node-sha256 "$node_sha256" \
  --destination dist/native/linux-x64-0.2.6
```

The package is unsigned and ships with a SHA-256 checksum. For the composited Mesa llvmpipe environment described above, run `VK_DRIVER_FILES=/dev/null LIBGL_ALWAYS_SOFTWARE=1 joinbud-orders-desk` to select software OpenGL.

## CLI and editor diagnostics

| Command                                                       | Behavior                                                                                                          |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `joinbud-native analyze src/App.tsx --native src/subtotal.ts` | Check the native entry, reachable imports, supported host JSX and styles, and the selected Rust module            |
| `joinbud-native build src/App.tsx --native src/subtotal.ts`   | Write a fresh build generation and select it after both compilation paths succeed                                 |
| `joinbud-native run`                                          | Launch the last successful build                                                                                  |
| `joinbud-native dev src/App.tsx --native src/subtotal.ts`     | Watch the app and update stylesheet-only changes in the running window. Code edits rebuild and restart the window |
| `joinbud-native lsp src/App.tsx --native src/subtotal.ts`     | Start a stdio language server with the same diagnostics, including unsaved editor buffers                         |

Both `analyze --json` and the language server expose diagnostic codes, messages, and source locations. Configure an editor LSP client with the local CLI as its executable and the app root as its working directory. The native entry exports the default React component. The JSX runtime supports `div`, `span`, `p`, `strong`, and `button` along with these native desktop elements.

| JSX element       | GPUI behavior                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `native-surface`  | Window-filling container with reusable light and dark colors                                 |
| `native-split`    | Two panes whose widths respond to the window                                                 |
| `native-filter`   | Controlled search field with pointer and keyboard focus                                      |
| `native-table`    | Scrollable uniform list with stable row IDs, keyboard selection, and accessible visible rows |
| `native-timeline` | Native status timeline with accessible labels and step states                                |

Use `--native` to select one TypeScript module for Rust compilation. It supports one exported function with required `number` parameters from 0 through 1,000,000, and one return expression using parameters, nonnegative safe integer literals, parentheses, addition, and multiplication. Imports in that module and unsafe intermediate values produce source diagnostics. Leave out `--native` for the regular JavaScript compatibility profile.

Tailwind v4 support covers statically enumerable `className` utilities for native layout, spacing, text, colors, and borders, plus literal theme tokens. Import a CSS source containing `@import "tailwindcss";` and supported `@theme` declarations. The CLI reports unsupported classes and CSS with source locations. Use the native JSX runtime with `jsxImportSource: "@joinbud/native-react"` and `@types/react` to check supported JSX and props in TypeScript.

The window title is the `name` in the app's `package.json`. Set `JOINBUD_NATIVE_TITLE` to choose another title and `JOINBUD_NATIVE_WINDOW_SIZE=900x600` to choose the initial size. The CLI keeps the three newest builds under `.joinbud/native/` and removes older ones after each successful build.

Each build under `.joinbud/native/` includes a manifest with the declared profile, host protocol and runtime versions, resolved npm packages, compatibility decisions and evidence, compiled styles, and the Cargo dependency graph. Hybrid builds also include generated Rust and its source span. Run these build commands with build tooling installed.

## Repeat the acceptance checks

From the repository root:

```sh
bun run test:native
bun run verify:native
cargo test --locked --manifest-path packages/native/host/Cargo.toml
cargo clippy --locked --manifest-path packages/native/host/Cargo.toml -- -D warnings
```

The verification script installs the exact tarballs into fresh external JSX and TSX projects. It audits the package and Cargo graphs, checks JSX types, builds both profiles, and verifies worker events, keyed updates, and the compiled subtotal. The Stage 2 GitHub workflow runs the packed consumer checks on macOS arm64 and attaches the tarballs to the run.

To check the Stage 3 typed API and its GPUI worker from a fresh consumer, run `bun scripts/native-stage3.mjs --artifacts dist/native/stage3-0.2.6 --verify=desktop`. The native window interactions are exercised separately with the Orders Desk fixture.

The compatibility fixture records the exact packages and Node features exercised by the built worker. The external Vite fixture compares the web output before and after adding the native adapter and tests rejection of a server-only import. A separate external JoinBud fixture exercises a guarded route, service scope, a shared signal, and form validation.

In the Orders Desk fixture, use Tab to reach **Filter orders** and **Orders table**. Type an order ID, then clear the filter to restore the full list. Click a row or use the arrow keys, Home, and End to change the selected order and update the timeline. Toggle the theme and resize the window. Set `JOINBUD_NATIVE_TRACE=1` to see focus, selection, the total row count, and the range materialized by GPUI. The layout timing starts when the desktop host receives a completed snapshot line from its worker.
