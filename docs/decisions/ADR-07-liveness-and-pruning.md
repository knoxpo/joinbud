# ADR-07: Liveness extraction and safe service pruning subset

- Status: Accepted (descriptors; member elimination within one module)
- PRD: §23.2 item 7, D-10
- Detail: [CLI guide](../cli-hmr.md) (`joinbud analyze`)

## Context

D-10 asks for dead TS functions, services and branches to be removable, with member elimination limited to a documented provable subset. Wrong removal breaks applications silently.

## Decision

- The compiler does not delete code itself. `crates/joinbud-analysis/src/transform.rs` marks a provider descriptor `/* @__PURE__ */` only when it can prove the call is pure, and records each decision as `pure-descriptor` or `retain` with a reason. The final bundler (Vite/Rolldown) decides what survives.
- Recognition follows actual `@joinbud/di` imports. Shadowed imports, observable arguments and ordinary runtime overrides are retained. Since Phase 2 an exported or referenced descriptor with inert arguments is still marked pure; see below.
- `joinbud analyze --json` reports these decisions with client asset sizes.
- Member-level elimination was added in Phase 2 for a subset proven within one module; see below.

## Compute liveness (iteration 2.0)

- Each generated compute binding is an ordinary function that calls the runtime with its export id as a string literal. It is never marked pure.
- After the bundler has finished, the Vite plugin looks for each id in the retained chunks. An id that is present is live; one that is absent was shaken out. The bundler's own analysis therefore decides, and aliases, re-export chains, inlining, namespace access, lazy imports and build-time defines need no model of their own.
- The scan errs towards retention: an id that appears in application text for another reason keeps its export. It cannot drop a binding that is still called, because the call carries the literal.

## Service and member pruning (A-30, A-31)

- **Descriptors.** A `token`, `service` or `computed` call with inert arguments is marked pure even when its result is exported or referenced. The annotation claims only that the call does nothing observable, which does not depend on who refers to the result. A service reached only from dead code is then dropped by the bundler along with its factory, and so are the compute bindings only that factory called.
- **Members.** The proof is closed over one module (PRD 14.6). It holds when the service is declared at the top level and not exported, every reference to it is the first argument of `inject` from `@joinbud/di`, every such call is the object of a static member access, the initializer of a local that is itself only used that way, or a destructuring with plain keys and no rest, the factory is nothing but one object literal with named fields and methods, and no member mentions `this`.
- A proven-unused member keeps its key and loses its initializer (`name: void 0`), so the object's shape does not change. Only functions and literals are removed; any other initializer is kept because evaluating it may have effects.
- When the proof fails the whole object is retained and the compiler report records one `retain` decision under `<file>#<service>.*` with the reason. Pruned members are recorded as `prune-member`.
- **Across modules.** An exported service is closed by the build, not by the compiler, which sees one file at a time. The transform reports what each module does with every named import (the members read from injected instances, or that the binding is used some other way) and which services it exports. After the analysis pass of a compute build, `@joinbud/vite` closes a service when the declaring module is not an entry and is never imported dynamically, every importer has such a report, and none of them re-exports it, imports the module as a namespace or uses the binding outside `inject`. The members read anywhere are then passed back to the transform of the declaring module, which blanks the rest. Because that can free compute bindings, a second analysis pass runs with the pruning applied and the live set is taken from it.
- `build()` of `@joinbud/bun` makes the same proof from the metafile of its analysis pass: an input is an importer when one of its import records resolves to the declaring module, a record that is not a static `import` statement retains the service, and so does an importer the plugin did not compile.
- `@joinbud/bun` as a plain plugin in `Bun.build` does the same in the in-memory bundle it already makes to find the live set.
- Not covered: builds without compute (there is no analysis pass to learn the importers from) and the development servers. There an exported service is retained whole.

## Alternatives considered

- Compiler-side deletion: duplicates bundler work and risks removing live code the compiler cannot see.
- Name-based recognition (any function called `service`): rejected by LSP-03/binding rules.
- Whole-program member pruning inside the compiler: it sees one file at a time. The bundler's module graph supplies the importers instead.

## Consequences

Savings depend on the bundler honouring pure annotations. Lazy and worker entry points are retained because nothing proves them dead.

## Evidence

- `bun test tests/compiler-transform.test.ts`: "DI annotations preserve observable arguments, shadowed imports, escaped services and ordinary runtime overrides".
- `bun run analyze` (`scripts/analyze.ts`).
- `bun test tests/compute-liveness.test.ts`: dead imports and chains produce no compute output; handlers, dynamic access, lazy imports and runtime branches retain; a define-dead branch does not; a library build retains its public exports.
