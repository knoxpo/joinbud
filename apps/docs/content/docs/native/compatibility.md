# Package compatibility

Your code and your npm dependencies run in a worker process on Node.js or Bun, so packages that work in that runtime work in a native app. [`joinbud analyze`](../cli/analyze.md#native-target) checks each import the app can reach, and the build manifest records what was found.

## Choose the runtime

```json
{ "joinbud": { "runtime": "bun" } }
```

`node` is the default and needs Node.js 24 or later. `bun` needs Bun 1.4.5 or later. The build and `joinbud run` use the first `node` or `bun` on the `PATH`, or the binary in `JOINBUD_NATIVE_RUNTIME`; `joinbud doctor` checks the one the app chose. With `bun`, the bundler resolves the `bun` export condition of each package first and leaves `bun:` modules such as `bun:sqlite` to the runtime. [Installers](packaging.md) ship the chosen runtime.

## What is allowed

- Every built-in module of the chosen runtime: `node:` modules on both, and `bun:` modules on Bun.
- Every package written in JavaScript or TypeScript. It is bundled into `worker.cjs`.
- Packages that ship a native `.node` addon. The build prints a warning for each and leaves the package outside the bundle, so the worker loads it from the app's `node_modules` at run time. The binary only works on the platform, architecture and runtime ABI it was built for, so rebuild or reinstall it on each platform you ship.
- `react-dom` and `react-dom/client`. The native renderer provides them.

## What analysis rejects

| Import                                                  | Code                                              |
| ------------------------------------------------------- | ------------------------------------------------- |
| A file named `*.server.*`, or the `server-only` package | `NATIVE_COMPAT_SERVER_ONLY`                       |
| `react-native-web`, which renders to a browser DOM      | `NATIVE_COMPAT_BROWSER_ONLY`                      |
| A `node:` module the runtime does not have              | `NATIVE_COMPAT_NODE_API`                          |
| A `bun:` module or `bun` when the runtime is Node.js    | `NATIVE_COMPAT_RUNTIME`                           |
| A `.node` file imported by path                         | `NATIVE_COMPAT_ADDON`                             |
| An addon whose `os` or `cpu` excludes this machine      | `NATIVE_COMPAT_ADDON`                             |
| An addon on the known-incompatible list                 | `NATIVE_COMPAT_ADDON`                             |
| `import()` or `require()` with a computed path          | `NATIVE_DYNAMIC_IMPORT`, `NATIVE_DYNAMIC_REQUIRE` |

Each diagnostic points at the import statement and lists the chain of files from the entry to it. The rejected packages are data, [`rejectedImports`](/docs/api/native-compat/rejectedImports) and [`knownBadAddons`](/docs/api/native-compat/knownBadAddons), so the list can change without changing the check.

## Keeping server code out

Name a module `something.server.ts` when it must never ship in a desktop app, for example because it reads credentials. The analyzer fails if the app can reach it. Handlers that only [the HTTP server](server.md) should run belong in files named this way.

## Limits

- The worker is a runtime process, not a browser. Packages that need `window`, `document` or other DOM globals fail when they touch them, which analysis cannot see.
- A package that picks a file at run time from a computed path cannot be bundled; analysis reports the call. Packages that locate a native binary this way are detected as addons and stay external.
- A native addon is detected from its `package.json` (`gypfile`, `binary`, or a dependency on `bindings`, `node-gyp-build`, `prebuild-install` or `node-pre-gyp`), a `binding.gyp`, or a `.node` file in its first three folder levels. An addon that hides its binary elsewhere is bundled and fails at run time.
- Native addons stay in `node_modules`. The packaging scripts copy only the worker bundle, so an app whose worker loads an addon is not yet packaged by them.

## Recorded probes

Some packages and built-ins have a recorded probe: a test in `tests/fixtures/native/compat` that exercised one exact version and entry point on one runtime and machine. The report marks those `supported`. Everything else that analysis allows is `analyzable`: it builds and runs, and nothing recorded has verified it. The probes are evidence; they do not decide what may be imported.

| Entry point                       | Version                         | Runtime      | Verified behavior                              |
| --------------------------------- | ------------------------------- | ------------ | ---------------------------------------------- |
| `lodash-es`                       | 4.18.1                          | Node 24.17.0 | Group values by key                            |
| `zod`                             | 4.6.7                           | Node 24.17.0 | Parse a valid value and reject an invalid one  |
| `decimal.js`                      | 10.6.0                          | Node 24.17.0 | Add decimal amounts with two-place formatting  |
| `node:fs/promises`                | Node 24.17.0                    | Node 24.17.0 | Write, read and remove a temporary file        |
| `node:buffer`                     | Node 24.17.0                    | Node 24.17.0 | Convert a string to hexadecimal                |
| `node:crypto`                     | Node 24.17.0                    | Node 24.17.0 | Compute a SHA-256 digest                       |
| `node:http`                       | Node 24.17.0                    | Node 24.17.0 | Serve and read JSON over loopback              |
| `node:sqlite`                     | Node 24.17.0 with SQLite 3.53.0 | Node 24.17.0 | Insert and query a row in memory               |
| `@tailwindcss/oxide-darwin-arm64` | 4.3.5                           | Node 24.17.0 | Load the native addon and scan utility classes |
| `bun:sqlite`                      | Bun 1.4.5                       | Bun 1.4.5    | Insert and query a row in memory               |
| `Bun.file`                        | Bun 1.4.5                       | Bun 1.4.5    | Write and read back a JSON file                |
| `Bun.serve`                       | Bun 1.4.5                       | Bun 1.4.5    | Serve and fetch JSON over loopback             |

The probes ran on macOS arm64. On another platform or runtime version every entry is `analyzable`. The built-in `node:` probes also pass on Bun 1.4.5; the test suite runs them on both runtimes.

## Reading the report in code

The same decisions are available as functions:

::example native-compat

## In the build manifest

`manifest.json` in each build generation records the runtime under `runtime`, and under `javascript.compatibility` every reached package and built-in with its version, its status, the probes that back a `supported` status, `nativeAddon: true` for an external addon and the hash of any probed addon binary.

## API reference

- [`compatibilityReport`](/docs/api/native-compat/compatibilityReport), [`currentCompatibilityTarget`](/docs/api/native-compat/currentCompatibilityTarget), [`compatibilityQualifications`](/docs/api/native-compat/compatibilityQualifications), [`qualifiedTarget`](/docs/api/native-compat/qualifiedTarget), [`qualifiedTargets`](/docs/api/native-compat/qualifiedTargets), [`runtimeMinimums`](/docs/api/native-compat/runtimeMinimums)
- [`importDiagnostic`](/docs/api/native-compat/importDiagnostic), [`addonDiagnostic`](/docs/api/native-compat/addonDiagnostic), [`addonWarning`](/docs/api/native-compat/addonWarning), [`rejectedImports`](/docs/api/native-compat/rejectedImports), [`knownBadAddons`](/docs/api/native-compat/knownBadAddons), [`serverOnlyDiagnostic`](/docs/api/native-compat/serverOnlyDiagnostic), [`isServerOnlyFile`](/docs/api/native-compat/isServerOnlyFile), [`qualifyNativeAddon`](/docs/api/native-compat/qualifyNativeAddon)
