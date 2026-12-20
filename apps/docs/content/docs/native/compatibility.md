# Package compatibility

Your code and your npm dependencies run in a Node.js worker, so most packages that work in Node.js work in a native app. [`joinbud analyze`](../cli/analyze.md#native-target) decides, for each import the app can reach, whether it may run, and the build manifest records what was verified.

## What analysis rejects

| Import                                                  | Code                                              |
| ------------------------------------------------------- | ------------------------------------------------- |
| `react-dom` and other browser-only packages             | `NATIVE_COMPAT_BROWSER_ONLY`                      |
| A file named `*.server.*`, or the `server-only` package | `NATIVE_COMPAT_SERVER_ONLY`                       |
| A Node built-in the runtime does not have               | `NATIVE_COMPAT_NODE_API`                          |
| A native `.node` addon without a verified entry         | `NATIVE_COMPAT_ADDON`                             |
| `import()` or `require()` with a computed path          | `NATIVE_DYNAMIC_IMPORT`, `NATIVE_DYNAMIC_REQUIRE` |

Each diagnostic points at the import statement and lists the chain of files from the entry to it, so you can see which of your modules pulled it in.

## Keeping server code out

Name a module `something.server.ts` when it must never ship in a desktop app, for example because it reads credentials. The desktop analyzer fails if the app can reach it. Handlers that only [the HTTP server](server.md) should run belong in files named this way.

## Verified packages

A package is reported as `supported` when the exact version and entry point you import were exercised by a recorded test on the same runtime. Everything else that can be bundled is `analyzable`: it is allowed to run, but nothing has verified it.

The recorded evidence applies to one target: macOS arm64 with Node 24.17.0.

| Entry point                       | Version                         | Verified behavior                              |
| --------------------------------- | ------------------------------- | ---------------------------------------------- |
| `lodash-es`                       | 4.18.1                          | Group values by key                            |
| `zod`                             | 4.6.7                           | Parse a valid value and reject an invalid one  |
| `decimal.js`                      | 10.6.0                          | Add decimal amounts with two-place formatting  |
| `node:fs/promises`                | Node 24.17.0                    | Write, read and remove a temporary file        |
| `node:buffer`                     | Node 24.17.0                    | Convert a string to hexadecimal                |
| `node:crypto`                     | Node 24.17.0                    | Compute a SHA-256 digest                       |
| `node:http`                       | Node 24.17.0                    | Serve and read JSON over loopback              |
| `node:sqlite`                     | Node 24.17.0 with SQLite 3.53.0 | Insert and query a row in memory               |
| `@tailwindcss/oxide-darwin-arm64` | 4.3.5                           | Load the native addon and scan utility classes |

On any other platform or Node.js version, every package is `analyzable`.

## Reading the report in code

The same decisions are available as functions:

::example native-compat

## In the build manifest

`manifest.json` in each build generation lists, under `javascript.compatibility`, every reached package with its version, status, the tests that back a `supported` status and the hash of any native addon.

## API reference

- [`compatibilityReport`](/docs/api/native-compat/compatibilityReport), [`currentCompatibilityTarget`](/docs/api/native-compat/currentCompatibilityTarget), [`compatibilityQualifications`](/docs/api/native-compat/compatibilityQualifications), [`qualifiedTarget`](/docs/api/native-compat/qualifiedTarget)
- [`importDiagnostic`](/docs/api/native-compat/importDiagnostic), [`serverOnlyDiagnostic`](/docs/api/native-compat/serverOnlyDiagnostic), [`isServerOnlyFile`](/docs/api/native-compat/isServerOnlyFile), [`qualifyNativeAddon`](/docs/api/native-compat/qualifyNativeAddon)
