# Installing Native

JoinBud Native needs three tools: Bun to install packages, Node.js to run the command line and your React code, and Rust to build the GPUI host.

| Tool    | Version | Used for                                               |
| ------- | ------- | ------------------------------------------------------ |
| Bun     | 1.4.5   | Installing packages and packing the tarballs           |
| Node.js | 24.17.0 | Running the native commands and the application worker |
| Rust    | 1.100.1 | Building the GPUI host and compiled Rust modules       |

Install the Rust version with rustup. The command line asks rustup for exactly this toolchain and stops with the install command if it is missing:

```sh
rustup toolchain install 1.100.1
```

## Platform prerequisites

**macOS arm64.** Select an Xcode toolchain. GPUI compiles its Metal shaders when the app starts.

**Linux x64 or arm64.** Use an X11 session with `DISPLAY` set, a Vulkan or OpenGL driver, a C toolchain, `pkg-config`, Fontconfig and XKB with X11 support. On Debian:

```sh
sudo apt install build-essential pkg-config libfontconfig1-dev libxkbcommon-dev libxkbcommon-x11-dev
```

For software rendering, `libvulkan1` and `mesa-vulkan-drivers` provide Vulkan, and `libegl-mesa0` and `libgl1-mesa-dri` provide OpenGL. If the window is blank under Mesa llvmpipe with compositing on, select software OpenGL: `VK_DRIVER_FILES=/dev/null LIBGL_ALWAYS_SOFTWARE=1 joinbud run`.

**Windows x64.** Use the x64 builds of Bun and Node.js and the `x86_64-pc-windows-msvc` Rust toolchain. Install Visual Studio Build Tools with the **Desktop development with C++** workload, the x64 MSVC tools and a Windows SDK.

## Build the packages

The packages are not published to npm. Build tarballs from a checkout of the repository:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run pack:native:stage3 --destination dist/native/stage3-0.2.6
```

The eight tarballs and a `SHA256SUMS` file are written to `dist/native/stage3-0.2.6/`.

## Add them to an app

Point the app's dependencies at the tarballs. The `overrides` entry makes the packages find each other in the same folder, since they are not on a registry:

```json
{
  "dependencies": {
    "@joinbud/native": "file:../joinbud/dist/native/stage3-0.2.6/joinbud-native-0.2.6.tgz",
    "@joinbud/native-react": "file:../joinbud/dist/native/stage3-0.2.6/joinbud-native-react-0.2.0.tgz",
    "react": "19.3.1"
  },
  "overrides": {
    "@joinbud/native-react": "file:../joinbud/dist/native/stage3-0.2.6/joinbud-native-react-0.2.0.tgz",
    "@joinbud/native-types": "file:../joinbud/dist/native/stage3-0.2.6/joinbud-native-types-0.2.0.tgz",
    "@joinbud/native-compat": "file:../joinbud/dist/native/stage3-0.2.6/joinbud-native-compat-0.2.0.tgz"
  }
}
```

React is a peer dependency pinned to 19.3.1. Then install without running package scripts:

```sh
bun install --ignore-scripts
```

## TypeScript

For a TypeScript app, add `@types/react` and point JSX at the native runtime so native elements and their props are type-checked:

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "@joinbud/native-react"
  }
}
```

Keep the usual React JSX settings for a web entry in the same repository. The native runtime forwards to React and only changes the types.

## Next

[Build your first window](quick-start.md).
