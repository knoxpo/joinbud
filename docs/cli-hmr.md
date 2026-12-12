# Application CLI and hot replacement

## Run a local application

Build the JavaScript packages with `bun run build:packages` and the native tools with `cargo build --locked -p joinbud-cli -p joinbud-compiler`. Keep the two native executables together or select the compiler with `JOINBUD_COMPILER`. The CLI invokes the Bun executable on the application’s PATH. Use the Bun version in the generated manifest.

From the contributor workspace, run `target/debug/joinbud create counter`. The CLI packs the six framework modules from the built workspace. A separate environment with those local archives can use `joinbud create counter --packages /path/to/archives`. In the new directory, run `bun install` and then `joinbud dev`. The first install resolves pinned third-party dependencies and writes the application’s own lockfile. A later `bun install --frozen-lockfile` reproduces that resolution. Existing destination directories are preserved.

| Command | Observed behavior |
| --- | --- |
| `joinbud dev` | Starts the project’s Vite server and native plugin. React Fast Refresh and CSS edits use the existing compiler binary. |
| `joinbud check` | Generates saved route types from `joinbud.routes.json`, checks the reachable framework graph and runs the project’s TypeScript checker. Each checker can report an error during the same invocation. |
| `joinbud build` | Checks the project, builds the Vite client into `dist` and verifies its manifest, chunk edges and asset files. |
| `joinbud preview` | Serves the existing verified Vite output. Standard Vite host and port flags are forwarded. |
| `joinbud test`, `joinbud bench` | Runs the package’s configured script and propagates its result. The scaffold benchmark checks a derived read after each write and reports runtime, platform, workload, warmup and raw samples. |
| `joinbud analyze`, `joinbud analyze --json` | Reports client asset sizes and chunk references. JSON also contains native tool sizes, the last completed compiler report when available, and analysis of the current source files. A pure-descriptor annotation identifies an eligible removal. The final bundler decides which code survives. |
| `joinbud doctor` | Performs a bounded handshake with the selected compiler, checks for application configuration and runs the local tool version commands. `doctor --editor` additionally reports saved editor contract and completed build generations. |
| `joinbud package --target bun --out OUTPUT` | Stages a local static-client distribution. It contains an explicit file manifest, public files and a Bun server. Run `bun server.ts` in the output directory. The server binds to loopback by default and reads `HOST` and `PORT`. This target supports static assets and browser routing. |

## Replace a service in development

Add `joinbudHotDescriptors()` from `@joinbud/vite/hmr` to the Vite plugin list. Its serve-only transform puts native descriptor IDs in `import.meta.hot.data.joinbudDescriptors` on explicit `.joinbud.ts` modules. The key identifies the source module and top-level declaration. Create a `createHotRegistry` for each committed application root and environment. Keep its creation and registration behind a development-only entry, such as `if (import.meta.hot) import('./development')`.

Accept the service definition module in the boundary that owns the registry. Pass its new definition and previous handle to `registry.apply`. The returned handle contains the token, forwarding facade and a mount key. Use that key on the owning React subtree when remounting is required. Previously captured ordinary methods dispatch through the current generation. A replacement with a new descriptor ID, contract version or public method shape receives a fresh handle and invalidates the old facade.

The compatibility version describes the dependency set, service interface and transfer policy. A form explicitly exports a snapshot during capture. The new generation validates it during construction. Change the version for an incompatible schema or provide a migration before reading the snapshot. External work belongs in activation. The previous owner deactivates before its successor activates. A rejected candidate is disposed, and a stopped previous owner is reactivated. The registry reports a failed rollback or retired-generation cleanup error distinctly.

Use `inspectRuntime(target)` from `@joinbud/devtools` for one explicitly selected signal, reactive scope, injector, form node or resource. The development result contains counts, identities, status or dependencies. It excludes application values, errors and request payloads. Unsupported or uninstrumented objects return `undefined`. `registry.inspect()` separately exposes generation and failure metadata.

## Reproduce the consumer gate

Run `bun scripts/cli-consumer.ts` after building the native and JavaScript packages. The script uses a fresh temporary consumer, copied native binaries and local tarballs. It verifies an independent frozen reinstall, all application commands, production output, diagnostic failures, retry after rejected packaging, and trusted browser interactions with the preview and packaged server.

The development run edits TSX, service logic, a form shape and CSS. It checks React state, form identities, active/disposed owner counts, redacted inspection, escaped callbacks and shutdown of native compiler children. The measured write-to-DOM times include file watching and browser polling. The run writes its observations to `test-results/cli-hmr.json`.
