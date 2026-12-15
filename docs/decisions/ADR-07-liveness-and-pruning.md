# ADR-07: Liveness extraction and safe service pruning subset

- Status: Accepted (service descriptor subset only; member elimination not implemented)
- PRD: §23.2 item 7, D-10
- Detail: [CLI guide](../cli-hmr.md) (`joinbud analyze`)

## Context

D-10 asks for dead TS functions, services and branches to be removable, with member elimination limited to a documented provable subset. Wrong removal breaks applications silently.

## Decision

- The compiler does not delete code itself. `crates/joinbud-analysis/src/transform.rs` marks a provider descriptor `/* @__PURE__ */` only when it can prove the call is pure, and records each decision as `pure-descriptor` or `retain` with a reason. The final bundler (Vite/Rolldown) decides what survives.
- Recognition follows actual `@joinbud/di` imports. Shadowed imports, escaped services, observable arguments and ordinary runtime overrides are retained.
- `joinbud analyze --json` reports these decisions with client asset sizes.
- Member-level elimination is not implemented in Phase 1.

## Compute liveness (iteration 2.0)

- Each generated compute binding is an ordinary function that calls the runtime with its export id as a string literal. It is never marked pure.
- After the bundler has finished, the Vite plugin looks for each id in the retained chunks. An id that is present is live; one that is absent was shaken out. The bundler's own analysis therefore decides, and aliases, re-export chains, inlining, namespace access, lazy imports and build-time defines need no model of their own.
- The scan errs towards retention: an id that appears in application text for another reason keeps its export. It cannot drop a binding that is still called, because the call carries the literal.
- Service-member pruning (A-30, A-31) is not attempted. Those cases are retained.

## Alternatives considered

- Compiler-side deletion: duplicates bundler work and risks removing live code the compiler cannot see.
- Name-based recognition (any function called `service`): rejected by LSP-03/binding rules.
- Member pruning now: no proven subset yet; deferred.

## Consequences

Savings depend on the bundler honouring pure annotations. Lazy and worker entry points are retained because nothing proves them dead.

## Evidence

- `bun test tests/compiler-transform.test.ts`: "DI annotations preserve observable arguments, shadowed imports, escaped services and ordinary runtime overrides".
- `bun run analyze` (`scripts/analyze.ts`).
- `bun test tests/compute-liveness.test.ts`: dead imports and chains produce no compute output; handlers, dynamic access, lazy imports and runtime branches retain; a define-dead branch does not; a library build retains its public exports.
