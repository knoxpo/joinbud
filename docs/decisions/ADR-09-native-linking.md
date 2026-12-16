# ADR-09: Consolidated native link target and dependency diagnostics

- Status: Accepted
- PRD: §23.2 item 9, D-09

## Context

D-09 sets one consolidated production artifact per compute language and target as the default, independent of source layout.

## Decision

Decided in iteration 2.0:

- Consolidation is done by a generated link root, not by merging sources or binaries. `compute::entry` writes one Rust entry point per application that exports a wrapper for each live binding and nothing else. Each wrapper is exported under its binding id, so an artifact's export list can be compared with the manifest directly.
- The compute crate itself is an ordinary library. Whatever its exports call, including private helpers, is kept by the Rust linker; whatever nothing retained calls is dropped by it.
- The build records the live set in `joinbud/compute-manifest.json`: ABI version, Vite environment, build generation, target (`wasm32-unknown-unknown`), a SHA-256 of each module's interface, and each live export with the reason it was retained. Client and server environments each get their own manifest.
- An empty live set emits nothing: no manifest, no binding runtime, no artifact.
- Compute crates live in `compute/`, a workspace of its own with its own toolchain file. The root workspace, the CLI and the compiler do not depend on it and need no WASM target.

Decided in iteration 2.2, the production pipeline of PRD 14.5:

1. **Analysis pass.** When a build has a compute crate, the Vite plugin first runs the same build again in memory (`write: false`, same inline configuration) and records which binding ids survive in each environment.
2. **Link.** For the browser environment it writes the generated entry and a `Cargo.toml` under `.joinbud/compute/<environment>/`, depending on the application's crate and on the same `joinbud-compute` that crate uses, and runs `cargo build --release --target wasm32-unknown-unknown` (profile: `opt-level = "s"`, LTO, `panic = "abort"`, stripped). One artifact per environment; 2.2 allowed one crate, later sections lift that.
3. **Final pass.** The artifact is emitted as a hashed asset. Each generated binding carries a loader for that file, so the bundle and the module are tied to each other by name. A build with no live binding emits neither.
4. **Verify.** The final bundle's live set must equal the analysis pass's. If it differs the build fails and writes nothing (A-36). A shrinking set is not relinked; it fails the same way.
5. **Manifest.** `joinbud/compute-manifest.json` adds the artifact's file name, SHA-256, size, link profile and `rustc --version`.

In 2.2 server builds recorded their live set but compiled no module; they do since 2.4, see below. No WASM optimizer is run: `wasm-opt` is not a dependency. Cargo's own cache under `.joinbud/compute/target` is the build cache.

- **Read the artifact back.** After `cargo` finishes, the build lists the module's function exports and compares them with the live set. A difference fails the build. This checks the linked file itself, where the live-set comparison in step 4 only compares two scans of JavaScript.

## Alternatives considered

- One artifact per crate: more files to load and no shared Rust code between crates. Rejected for production; development uses it because relinking one crate is faster.
- Splitting silently when crates need incompatible dependencies: rejected. `cargo` reports the conflict and the build fails.

## Consequences

A production build with compute runs the bundler twice and `cargo` once per environment. Compute crates stay out of the root Cargo workspace.

## Evidence

- `bun test tests/compute-build.test.ts`: a production build writes one module whose function exports are the live binding plus `jb_alloc` and `jb_free`, the manifest's hash and size match the file, the bundle names that file, and the built application run from disk returns the Rust result. Building again gives the same hash. A build with no live binding leaves no compute file. Browser and server builds of one source record different live sets, and the server-only function is not in the browser module. A final pass that calls an extra binding fails the build with nothing written.
- `bun test tests/compute-liveness.test.ts`, "the linked artifact exports the live set and nothing else".
- `bun run analyze` rejects compute crates (`wasm-*`, `joinbud-compute`, `joinbud-*-compute`) in the default Cargo tree.

## Server modules, the process entry and development (iterations 2.4 to 2.6)

- **Server builds** link their own module from the server bundle's live set and carry it inside the bundle (base64 in a lazily imported chunk), so a server bundle or a single-file executable has no separate file to locate.
- **The two passes share state through the process, not a closure.** The analysis build reads the configuration file again, which creates a second plugin instance; a closure flag would not be seen by it and the analysis would start another analysis. Each environment is analysed by building that same environment in memory.
- **Names.** Generated bindings use generated local names and export them under the Rust-derived name, so no Rust name can collide with a local. Names JavaScript reserves, names that collide after camel-casing, and items under `#[cfg]` are refused with a diagnostic. An export counts as live only when its whole id is in the output, not when it is the start of a longer one.
- **Process entry.** `computeEntry(roots, live, build, 'process')` generates a `main` that serves the same exports over standard input and output.
- **Development** links every eligible export, one module per crate, and relinks on save. See ADR-10.

## Several crates, the native executable and Bun

- **Several crates, one artifact (A-35).** `compute::entry` takes every crate of the application. The generated entry crate depends on all of them and exports each live binding under its id, which already names its crate. There is one module per environment however many crates there are. The entry takes its `joinbud-compute` dependency from the first crate; crates that need different versions fail in `cargo`.
- **Native executable.** With `computeProcess: true` the Vite plugin generates the process entry for a server environment's live set, builds it for the host and writes it to `joinbud/compute-server` in the output directory with its mode bits. The manifest records it under `process`. It supersedes the earlier statement that the bundler does not build it.
- **Bun.** `build()` in `@joinbud/bun` runs the same pipeline: an in-memory bundle to find the live set, one link, the written bundle, and a check that both agree, removing the output directory when they do not. A browser build imports the module as a file so Bun emits it; a server build carries it inline. Bun does not bundle a worker found through `new URL(..., import.meta.url)`, so `build()` bundles the runtime's worker to `worker.js` in the output root. As a plain plugin Bun exposes no output to inspect, so every eligible export is linked.
- The build steps both bundlers share (bindings, entry manifest, cargo, the liveness scan) are in `@joinbud/compiler`.

Open: `wasm-opt` is not run; the Bun development server links every export and does not hot-replace compute.
