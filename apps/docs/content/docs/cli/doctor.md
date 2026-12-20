# joinbud doctor

Diagnose the local toolchain.

```sh
joinbud doctor [--editor] [--target web|native]
```

## Flags

| Flag                   | Effect                                            |
| ---------------------- | ------------------------------------------------- |
| `--editor`             | Print what an editor extension would use, as JSON |
| `--target web\|native` | Override the app's [target](index.md#targets)     |

## Behaviour

Run in an application package. `joinbud doctor` performs a handshake with the native compiler, prints the platform and compiler protocol, then runs `bun --version`, `tsc --version` and `vite --version` from the project, and checks that `tsconfig.json` exists. In an application that depends on `@joinbud/compute` it ends with two informational lines saying whether `cargo` and the `wasm32-unknown-unknown` target are installed; their absence is not a failure.

`joinbud doctor --editor` looks for the nearest package that depends on `@joinbud/*`, checks the compiler handshake and prints JSON describing what an editor would use: the project root, the CLI and compiler paths, the protocol and analyzer versions, and the generations of the saved route contract and the last completed build. Use it when an editor extension does not start.

## Native target

In a native app, `doctor` adds rows for what a native build needs:

- Node.js 24 or later;
- Rust 1.100.1, installed with rustup;
- the operating system's graphics toolchain: an Xcode toolchain on macOS, the X11, Vulkan or OpenGL and build packages on Linux, Visual Studio Build Tools on Windows.

See [Installing Native](../native/installation.md) for how to install each one.

## Examples

```sh
joinbud doctor
joinbud doctor --editor
```

## Exit status

Non-zero when any check fails. Informational rows never fail.
