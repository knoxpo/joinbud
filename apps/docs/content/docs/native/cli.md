# Native command line

A native app uses the same `joinbud` command as a web app. `joinbud create --target native` records the target and entry in `package.json`, and [`dev`](../cli/dev.md#native-target), [`build`](../cli/build.md#native-target), [`run`](../cli/run.md), [`check`](../cli/check.md#native-target), [`analyze`](../cli/analyze.md#native-target), [`doctor`](../cli/doctor.md#native-target) and [`lsp`](../cli/lsp.md#native-target) follow it. See [Targets](../cli/index.md#targets).

`native` is also a component of the CLI: `joinbud native dev`, `check`, `build`, `analyze`, `run` and `doctor` are the same commands with the native target, whatever `package.json` says. `joinbud native --help` lists them.

| Command                                         | What it does                                       |
| ----------------------------------------------- | -------------------------------------------------- |
| `joinbud analyze [--json]`                      | Check the entry and everything it imports          |
| `joinbud build`                                 | Analyze, then build a new generation and select it |
| `joinbud run`                                   | Open the last successful build                     |
| `joinbud dev`                                   | Build, open the window, and rebuild on changes     |
| `joinbud lsp --stdio`                           | Run a language server on standard input and output |
| `joinbud server build <entry>` and `server run` | Build and run the [HTTP server](server.md)         |

The entry is a `.js`, `.jsx`, `.ts` or `.tsx` file inside the project that default-exports a React component, named by `joinbud.entry` in `package.json`. `joinbud.nativeModule`, or `--native-module <module.ts>` on the command line, selects one TypeScript module to compile to Rust; see [Rust modules](rust-modules.md). In a web app, add `--target native`, and `--entry FILE` when `package.json` names no entry.

The native commands delegate to the `@joinbud/native` package installed in the app and run it with Node.js 24. Every command exits with status 1 when analysis or the build fails, and with 2 for wrong usage. `@joinbud/native` still installs a `joinbud-native` executable, which `joinbud` uses internally; call `joinbud` instead.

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
| `NATIVE_RUST`                | The Rust module uses something outside the Rust subset                  |
| `NATIVE_UNUSED_MODULE`       | The Rust module is not imported by the app                              |
| `NATIVE_ANALYZE`             | Any other analysis failure                                              |

Compatibility diagnostics include the chain of imports from the entry to the offending module.

## Build output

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
    generated.rs        only with a Rust module: the generated Rust
    joinbud-calculation only with a Rust module: the compiled function
  target/               Cargo's cache for the host
```

The three newest generations are kept and older ones are removed after each successful build. Add `.joinbud/` to `.gitignore`.

Builds run on macOS arm64, Linux x64 and arm64, and Windows x64. The host is built with Cargo's debug profile.

## Environment variables

| Variable                          | Effect                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------ |
| `JOINBUD_NATIVE_TITLE`            | Window title. Defaults to the `name` in `package.json`                         |
| `JOINBUD_NATIVE_WINDOW_SIZE`      | Initial window size as `WIDTHxHEIGHT`, for example `900x600`                   |
| `JOINBUD_NATIVE_CARGO_TARGET_DIR` | Where Cargo keeps the host's build cache. Defaults to `.joinbud/native/target` |
| `JOINBUD_NATIVE_TRACE=1`          | Print focus, selection and layout timing from the host                         |
