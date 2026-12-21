# joinbud check

Generate routes, check framework rules and run TypeScript.

```sh
joinbud check [--entry FILE] [--target web|native] [--native-module <file.ts>]
```

## Flags

| Flag                        | Effect                                                                                                          |
| --------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `--entry FILE`              | Package-relative entry to check instead of the detected one; with the native target, instead of `joinbud.entry` |
| `--target web\|native`      | Override the app's [target](index.md#targets)                                                                   |
| `--native-module <file.ts>` | Native target only: the Rust module, instead of `joinbud.nativeModule`                                          |

## Behaviour

Runs, in one pass:

1. Route generation, when `joinbud.routes.json` exists.
2. Framework checks over the modules reachable from the application entry. Findings print as `file:line:column CODE message`, for example `JB-DI-001` or `JB-DI-005`, using the same rules as the editor. Modules with [decorated functions](../decorators.md) are read in check mode.
3. `tsc -p tsconfig.json --noEmit`, or `joinbud-decorators typecheck -p tsconfig.json` when the app installs `@joinbud/decorators`, so decorated functions type-check instead of failing with TS1206.

Both the framework and TypeScript errors are reported even when the first one fails. The entry is taken from the `source`, `module` or `main` field of `package.json`, then the first existing file among `src/index.ts`, `src/main.tsx`, `src/index.tsx`, `src/main.ts`, `index.ts` and `index.tsx`.

## Native target

In a native app, `joinbud check` runs [native analysis](analyze.md#native-target) of the entry, then `tsc -p tsconfig.json --noEmit`. Both are reported even when the first fails.

## Examples

```sh
joinbud check
joinbud check --entry src/admin.tsx
```

## Exit status

0 when every step passes, non-zero when any finding or type error was reported.
