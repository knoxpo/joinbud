# Native command line

`joinbud-native` is the command installed by `@joinbud/native`. Run it from the application root with Node.js 24.

| Command                                                          | What it does                                       |
| ---------------------------------------------------------------- | -------------------------------------------------- |
| `joinbud-native analyze <entry> [--native <module.ts>] [--json]` | Check the entry and everything it imports          |
| `joinbud-native build <entry> [--native <module.ts>]`            | Analyze, then build a new generation and select it |
| `joinbud-native run`                                             | Open the last successful build                     |
| `joinbud-native dev <entry> [--native <module.ts>]`              | Build, open the window, and rebuild on changes     |
| `joinbud-native lsp <entry> [--native <module.ts>]`              | Run a language server on standard input and output |

`<entry>` is a `.js`, `.jsx`, `.ts` or `.tsx` file inside the project that default-exports a React component. `--native` selects one TypeScript module to compile to Rust; see [Rust modules](rust-modules.md).

Every command exits with status 1 when analysis or the build fails.

## analyze

Analysis bundles the entry with esbuild and inspects the result. It does not execute your code or your dependencies. It checks:

- that every JSX tag is a [supported element](elements.md);
- that every `className` is a string literal and every class is in the [supported set](styling.md);
- that imports are usable on the desktop: no React DOM, no server-only modules, no unverified native addons, no missing Node built-ins;
- that a module selected with `--native` fits the Rust subset.

With `--json`, the diagnostics are printed as a JSON array and nothing else:

```json
[
  {
    "file": "/app/src/App.tsx",
    "line": 12,
    "column": 7,
    "code": "NATIVE_STYLE",
    "message": "Unsupported native Tailwind class \"hover:underline\""
  }
]
```

## Diagnostic codes

| Code                         | Meaning                                                                 |
| ---------------------------- | ----------------------------------------------------------------------- |
| `NATIVE_ENTRY`               | The entry does not default-export a component                           |
| `NATIVE_HOST_TAG`            | A JSX tag is not a supported element                                    |
| `NATIVE_STYLE`               | An unsupported class, a non-literal `className`, or unsupported CSS     |
| `NATIVE_RESOLVE`             | An import could not be resolved                                         |
| `NATIVE_ASSET`               | The app needs an output other than one JavaScript bundle and its styles |
| `NATIVE_DYNAMIC_IMPORT`      | An `import()` with a path that is not a literal                         |
| `NATIVE_DYNAMIC_REQUIRE`     | A `require()` with a path that is not a literal                         |
| `NATIVE_COMPAT_BROWSER_ONLY` | A browser-only package such as React DOM is imported                    |
| `NATIVE_COMPAT_NODE_API`     | A Node built-in that the runtime does not provide                       |
| `NATIVE_COMPAT_SERVER_ONLY`  | A `.server.*` module or the `server-only` marker is reached             |
| `NATIVE_COMPAT_ADDON`        | A native `.node` addon that is not verified for this target             |
| `NATIVE_RUST`                | The `--native` module uses something outside the Rust subset            |
| `NATIVE_UNUSED_MODULE`       | The `--native` module is not imported by the app                        |
| `NATIVE_ANALYZE`             | Any other analysis failure                                              |

Compatibility diagnostics include the chain of imports from the entry to the offending module.

## build

A build writes a new folder under `.joinbud/native/` and switches to it only after everything has succeeded, so a failed build leaves the previous one runnable.

```text
.joinbud/native/
  current.json          the selected generation
  build-Ab12Cd/
    manifest.json       profile, versions, packages, compatibility evidence
    worker.cjs          your app and React, bundled for Node.js
    styles.json         compiled styles
    joinbud-native-host the GPUI host
    cargo-tree.txt      the host's Rust dependency graph
    generated.rs        only with --native: the generated Rust
    joinbud-calculation only with --native: the compiled function
  target/               Cargo's cache for the host
```

The three newest generations are kept and older ones are removed after each successful build. Add `.joinbud/` to `.gitignore`.

Builds run on macOS arm64, Linux x64 and arm64, and Windows x64. The host is built with Cargo's debug profile.

## run

`run` takes no arguments. It reads `current.json` and starts that generation's host, which starts the worker.

## dev

`dev` watches the project folder, ignoring `.git`, `.joinbud` and `node_modules`. After each change it analyzes again and then:

- if only styles changed, replaces the styles in the running window;
- if code changed, builds a new generation, closes the window and opens the new one;
- if analysis fails, prints the diagnostics and leaves the window as it is.

Stop it with `Ctrl+C`. It exits with the host's status when the window is closed.

## lsp

See [editor setup](editor.md).

## Environment variables

| Variable                          | Effect                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------ |
| `JOINBUD_NATIVE_TITLE`            | Window title. Defaults to the `name` in `package.json`                         |
| `JOINBUD_NATIVE_WINDOW_SIZE`      | Initial window size as `WIDTHxHEIGHT`, for example `900x600`                   |
| `JOINBUD_NATIVE_CARGO_TARGET_DIR` | Where Cargo keeps the host's build cache. Defaults to `.joinbud/native/target` |
| `JOINBUD_NATIVE_TRACE=1`          | Print focus, selection and layout timing from the host                         |
