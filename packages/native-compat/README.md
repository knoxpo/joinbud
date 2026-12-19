# JoinBud Native compatibility registry

`@joinbud/native-compat` records the conformance evidence used by `@joinbud/native`. The native build manifest lists the reached dependency versions, tested entry points, runtime target, probe IDs, capabilities, and native binary integrity under `javascript.compatibility`.

Stage 2 qualifies these probes on macOS arm64 with Node 24.17.0, module ABI 137, and Node-API 10.

| Dependency entry point            | Exact version                   | Verified behavior                                            |
| --------------------------------- | ------------------------------- | ------------------------------------------------------------ |
| `lodash-es`                       | 4.18.1                          | Group values by key                                          |
| `zod`                             | 4.6.7                           | Parse a valid order and reject an invalid quantity           |
| `decimal.js`                      | 10.6.0                          | Add decimal amounts and preserve two-place formatting        |
| `node:fs/promises`                | Node 24.17.0                    | Write, read, and remove a temporary file                     |
| `node:buffer`                     | Node 24.17.0                    | Convert a string to hexadecimal                              |
| `node:crypto`                     | Node 24.17.0                    | Compute a known SHA-256 digest                               |
| `node:http`                       | Node 24.17.0                    | Serve and read JSON over a loopback HTTP connection          |
| `node:sqlite`                     | Node 24.17.0 with SQLite 3.53.0 | Insert and query a row using prepared statements in memory   |
| `@tailwindcss/oxide-darwin-arm64` | 4.3.5                           | Load the macOS arm64 `.node` binary and scan utility classes |

The package reports a reached entry point as `supported` when its exact version and runtime match the recorded probe. Other reachable packages appear as `analyzable`. The corpus tests the listed operations. Imports of React DOM, the `server-only` marker, reached project `.server.*` modules, missing Node built-ins, and unqualified native addons fail analysis with an import chain. Use literal paths for dynamic `import()` and `require()` calls in application code.

The native addon stays in the consumer's dependencies. The analyzer verifies that Node can resolve the same pinned binary from the importing module and the project, then checks its SHA-256 digest. The generated worker loads it with Node.

The `tests/fixtures/native/compat` consumer runs the corpus with `bun run probe`. Its GPUI entry runs the same probes in the built worker and renders `Compatibility probes: 9 passed` after completion. The Stage 2 release verifier installs the versioned JoinBud tarballs in a fresh consumer before checking the manifest and worker result.
