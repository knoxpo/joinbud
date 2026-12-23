# joinbud doctor

Check this machine, the workspace and the project, and get a fix for each problem.

```sh
joinbud doctor [--verbose] [--json | --editor]
```

## Flags

| Flag        | Effect                                                                 |
| ----------- | ---------------------------------------------------------------------- |
| `--verbose` | Show the details of what is fine too, such as the path of the compiler |
| `--json`    | Print the report as JSON                                               |
| `--editor`  | Print what an editor extension would use, as JSON                      |
| `--all`     | Print a report for each JoinBud project of a [monorepo](monorepos.md)  |

## Behaviour

`doctor` works anywhere. It only reads, and it reports everything it finds instead of stopping at the first problem:

```text
[✓] JoinBud CLI        0.4.0, macos/aarch64
[✓] Runtimes           Node.js 24.17.0, Bun 1.4.5, Rust 1.100.1
[!] Editors            VS Code, Zed
    ! VS Code: JoinBud extension 0.3.0, older than this CLI
      Fix: code --install-extension joinbud.joinbud-editor --force
    - Zed: The JoinBud extension is not installed
      Fix: https://joinbud.knoxpo.com/docs/editors/zed/
[!] Workspace          pnpm, 4 packages, 2 with JoinBud
    ! apps/admin: Older than this CLI: @joinbud/react 0.3.0
      Fix: joinbud update --project apps/admin
[✗] Project @acme/web  pnpm, Vite 8.4.2
    ✗ TypeScript is not installed
      Fix: pnpm install
[✓] Features           gate, delta

1 problem, 2 warnings.
```

| Part         | Checks                                                                                                                                                                                 | Shown for                                                        |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| JoinBud CLI  | The compiler next to the CLI starts and speaks the same protocol                                                                                                                       | Always                                                           |
| Runtimes     | Node.js, Bun and Rust. A web application needs Bun 1.4 or later. Without Rust you get a note, because only compute modules and native applications need it                             | Always                                                           |
| Editors      | Each supported editor has the JoinBud extension, at the version of the CLI. See [below](#editors)                                                                                      | Machines with a supported editor                                 |
| Workspace    | The JoinBud packages of the other projects are installed, at the version of the CLI                                                                                                    | [Monorepos](monorepos.md)                                        |
| Project      | The package manager is there, the JoinBud packages are installed and match the CLI, and so are the packages they need. For a web application also TypeScript, Vite and `tsconfig.json` | A directory with a `package.json`                                |
| Native tools | See [below](#native-target)                                                                                                                                                            | Native applications                                              |
| Rust compute | `cargo`, `rustc` and the `wasm32-unknown-unknown` target. A missing one is a problem, because compute modules cannot be built without it                                               | Projects with `@joinbud/compute`, and monorepos that contain one |
| Features     | The installed [features](features.md)                                                                                                                                                  | Projects that have one                                           |

When the output is not a terminal, the marks are `ok`, `!`, `x` and `-`.

`joinbud doctor --editor` looks for the nearest package that depends on `@joinbud/*`, checks the compiler handshake and prints JSON describing what an editor would use: the project root, the CLI and compiler paths, the protocol and analyzer versions, and the generations of the saved route contract and the last completed build. Use it when an editor extension does not start.

## Editors

`doctor` looks for VS Code, VS Code Insiders, VSCodium, Cursor, Windsurf, Antigravity and Zed, and for the [JoinBud extension](../editors/index.md) in each. It reads files and starts no editor.

- **Not installed** is a note, because the extension is optional.
- **Older than the CLI** is a warning. The fix updates the extension.
- **Newer than the CLI** is a warning. The fix updates the CLI. This can happen because VS Code updates extensions by itself.

The version is compared with your CLI, not with the newest release, so `doctor` needs no network. For VS Code and the editors built on it, only the default profile is checked.

## Native target

When `package.json` sets the native target, `doctor` adds what a native build needs:

- Node.js 24 or later;
- Rust 1.100.1, installed with rustup;
- the operating system's graphics toolchain: an Xcode toolchain on macOS, the X11, Vulkan or OpenGL and build packages on Linux, Visual Studio Build Tools on Windows.

`joinbud native doctor` prints only this part. See [Installing Native](../native/installation.md) for how to install each one.

## Examples

```sh
joinbud doctor
joinbud doctor --project web --verbose
joinbud doctor --json
```

## Exit status

1 when there is a problem, otherwise 0. Warnings and notes do not fail.
