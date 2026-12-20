# joinbud analyze

Report production assets and compiler decisions, or check a native app.

```sh
joinbud analyze [--json] [--target web|native] [--entry FILE] [--native-module <file.ts>]
```

## Flags

| Flag                        | Effect                                                          |
| --------------------------- | --------------------------------------------------------------- |
| `--json`                    | Print the report as JSON                                        |
| `--target web\|native`      | Override the app's [target](index.md#targets)                   |
| `--entry FILE`              | Native target only: the entry, instead of `joinbud.entry`       |
| `--native-module <file.ts>` | Native target only: the module to check against the Rust subset |

## Behaviour

Lists every file of the last production build with its size in bytes and why it is included, followed by the compiler's provider decisions from the build report and from the current sources. `--json` prints the same data as JSON, plus the sizes of the native executables. Run [`joinbud build`](build.md) first.

When the build's compiler report has an `aot` entry, the report adds an **Ahead-of-time compilation** section: the format version and the areas compiled ahead of time, then each unit with `aot` or `jit` and, for `jit`, why it fell back. `--json` has the entry under `buildReport.aot`.

When the build has a compute manifest (`joinbud/compute-manifest.json`), the report ends with a **Compute** section: the target, one line for the module and one for the native executable if there is one (file, size, the start of its SHA-256, the Rust toolchain), then each linked function with the reason it was kept. `--json` has the whole manifest under `compute`; the key is `null` for a build without compute. Only the file is read; no Rust tool runs.

## Native target

In a native app, `joinbud analyze` runs the analysis of the app's `@joinbud/native` with Node.js 24 instead. It bundles the entry with esbuild and inspects the result without executing your code or your dependencies. It checks:

- that every JSX tag is a [supported element](../native/elements.md);
- that every `className` is a string literal and every class is in the [supported set](../native/styling.md);
- that imports are usable on the desktop: no React DOM, no server-only modules, no unverified native addons, no missing Node built-ins;
- that the Rust module, when there is one, fits the Rust subset.

It prints `Native analysis passed` when there is nothing to fix. With `--json`, the diagnostics are printed as a JSON array and nothing else:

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

See [Diagnostic codes](../native/cli.md#diagnostic-codes).

## Examples

```sh
joinbud analyze
joinbud analyze --json
joinbud analyze --target native --json
```

## Exit status

Native: 1 when analysis reports a diagnostic.
