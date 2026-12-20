# joinbud build

Check, then build for production.

```sh
joinbud build [--bundler vite|bun] [--target web|native] [--entry FILE] [--native-module <file.ts>]
```

## Flags

| Flag                        | Effect                                                                                          |
| --------------------------- | ----------------------------------------------------------------------------------------------- |
| `--bundler vite\|bun`       | Build with Vite or Bun. Defaults to `joinbud.bundler` in `package.json`, then Vite              |
| `--target web\|native`      | Override the app's [target](index.md#targets)                                                   |
| `--entry FILE`              | Native target only: the entry, instead of `joinbud.entry`                                       |
| `--native-module <file.ts>` | Native target only: the TypeScript module to compile to Rust, instead of `joinbud.nativeModule` |

## Behaviour

Runs [`joinbud check`](check.md), then `vite build` with a manifest into `dist`. After the build it verifies that the manifest has an entry, that every chunk reference resolves and that every listed asset exists inside `dist`. A failed check stops the build.

`joinbud build --bundler bun` runs the same check, then bundles with Bun through `@joinbud/bun` and verifies `dist/joinbud/manifest.json` the same way. `analyze`, `preview` and `package` work on either build. See [Vite](../vite.md) and [Bun](../bun.md).

To make Bun the default for an app, set `joinbud.bundler` in its `package.json`. A `--bundler` flag still overrides it:

```json
{
  "joinbud": { "bundler": "bun" }
}
```

## Native target

In a native app, `joinbud build` runs the build of the app's `@joinbud/native` with Node.js 24: it analyzes the entry, then writes a new generation under `.joinbud/native/` and switches to it only after everything has succeeded, so a failed build leaves the previous one runnable. The three newest generations are kept. Open the result with [`joinbud run`](run.md). The first build compiles GPUI and takes several minutes; it needs Rust 1.100.1. See [Native command line](../native/cli.md#build-output) for the layout. `--bundler` is an error with the native target.

## Examples

```sh
joinbud build
joinbud build --bundler bun
joinbud build --target native --native-module src/subtotal.ts
```

## Exit status

0 when the check, the build and the output verification pass. Non-zero otherwise.
