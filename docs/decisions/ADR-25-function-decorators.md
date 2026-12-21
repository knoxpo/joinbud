# ADR-25: Decorators on functions

- Status: Accepted (built and tested; the TS 7 proxy's latency is not yet measured against ADR-20)
- Scope: `@joinbud/decorators`, the `joinbud-decorators` and `joinbud-decorators-napi` crates, the Vite and Bun plugins, `joinbud-analysis`, the editors, and the `@joinbud/di`, `@joinbud/resource`, `@joinbud/router` and `@joinbud/react` additions.
- Related: [ADR-07](ADR-07-liveness-and-pruning.md), [ADR-18](ADR-18-language-server-and-shared-analysis.md), [ADR-19](ADR-19-editor-adapters.md), [ADR-20](ADR-20-editor-budgets.md), [ADR-23](ADR-23-aot-and-jit-modes.md)
- Guide: [decorators](../decorators.md)

## Context

Applications want to state what a function is, where it is declared: a service (`@injectable`), a cached loader (`@cache`), a handler for a URL (`@path`), or their own markers. TC39 decorators cover only classes and class members, and Joinbud is built from plain functions. `@x function f() {}` is a syntax error in TypeScript (TS1206), Oxc, esbuild and Biome.

The feature had to work outside Joinbud too: any TypeScript project on Vite or Bun, on TS 5, 6 and 7.

## Decision

### Syntax and meaning

`@expr` directly before a top-level `function`, `async function`, `export function` or `export default function`. Several stack. Decorator expressions are evaluated top-down and applied bottom-up, as in TC39. A decorator is `(fn, context) => replacement | undefined`, where `context` has the shape of TC39's method context: `kind`, `name`, `module`, `metadata`, `addInitializer`. `defineDecorator(name, apply)` makes one, and `decoratorsOf(fn)` reads back the names and metadata.

A decorator must return the same function type it receives (`FunctionDecorator<F>`). Code that imports a decorated function therefore sees its declared type, which is what lets editors check it without rewriting importers.

### Two lowerings, one crate

`crates/joinbud-decorators` finds decorator groups with a byte scanner that skips strings, comments, templates and regexes. It blanks them, parses with Oxc, attaches each group to the statement that follows it, and emits byte edits:

| Mode    | Output                                                                                                                                                   | Used by                              |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Runtime | `export const f = __jbDecorate(function f() {…}, [a, b], meta)`, written so the function keeps its line and column; the import goes after the last line  | Bundlers                             |
| Check   | The function unchanged, the decorators blanked to spaces of the same length, and `;__jbDecorate(f, [a, b], meta);` lines appended at the end of the file | `tsc`, editors and the Rust analyzer |

In check mode every authored offset is unchanged, so editors map only positions inside a decorator, and the tail. Function declarations hoist, so the appended calls are valid. The JavaScript side blanks to the same UTF-16 length, because editors count UTF-16. `joinbud-analysis` blanks to the same UTF-8 length, because it reports byte offsets.

`__jbDecorate` infers `F` from the function alone (`NoInfer` on the decorator list). A generic factory such as `@cache()` therefore takes its type arguments from the function it decorates and never widens it.

Diagnostics: `JB-DEC-001` for an unsupported target (a nested function, an overload, `declare function`, a variable), and `JB-DEC-002` for a use before the declaration in code that runs at module load. In runtime mode the function no longer hoists.

### Distribution

The crate ships three ways from one source:

- linked into `joinbud-analysis` and so into the compiler, `joinbud check` and the language server;
- as a Node-API addon, `@joinbud/decorators-<platform>`, for the same five platforms as `@joinbud/cli-*`;
- as WASM inside `@joinbud/decorators`: 292 KB gzip, size-optimized and run through `wasm-opt`. It is the fallback for every other platform and for installs that skip optional dependencies.

The loader picks the addon, then WASM, and `JOINBUD_DECORATORS_BACKEND=wasm` forces WASM. Neither path needs the Joinbud CLI.

### Tooling

- **Bundlers.** The package's `./vite` and `./bun` plugins, and `joinbud({ decorators: true })` in `@joinbud/vite` and `@joinbud/bun`. Vite gets an exact source map in which copied decorators point at their `@` line. Bun accepts no map from a plugin, so runtime mode keeps each function at its line and column. Built code records module paths relative to the project root, never local absolute paths.
- **Type checking.** `joinbud-decorators typecheck` mirrors the program under `node_modules/.cache` using `--showConfig` and `--listFilesOnly`. Decorated files are written in check mode and every other file is hard-linked. It then runs the project's own `tsc` and maps diagnostics back to the authored files. This works for TS 7, which has no JavaScript API. `joinbud check` uses it when an app installs the package.
- **Editors.** VS Code's built-in TypeScript is a JavaScript tsserver even in TS 7 projects, so one tsserver plugin (`@joinbud/decorators`, through `main`) covers VS Code and other tsserver editors. The VS Code extension ships it and it stays off in projects without the package. For tsgo editors, `joinbud-decorators lsp --stdio` proxies the workspace's `tsc --lsp --stdio`. It opens unopened decorated modules lowered and maps pull diagnostics. It runs workspace code the way tsserver's workspace version does, so it belongs in trusted workspaces, or with `--tsc` pinned.

### Joinbud decorators and DI

- `@injectable({ providedIn?, name? })` with `serviceOf(fn)` in `@joinbud/di`, `@cache({ ttl?, key?, maxEntries? })` with `clearCache(fn)` in `@joinbud/resource`, and `@path(pattern)` with `pathOf(fn)` in `@joinbud/router`. Each is a `defineDecorator` wrapper around existing code.
- In the browser, `useInject` with no `InjectionProvider` above uses one implicit application root. During server rendering it still throws, so requests never share services.
- Missing-provider errors say how to fix them and, in development, name the component that asked.
- `withProviders(providers, Component)` gives a component an injector. It is a function, not a decorator: `@` in `.tsx` files would cut component code off from Biome, ESLint, Prettier, Fast Refresh, React Compiler and the `'use joinbud'` transform.
- `JB-DI-005`, in `joinbud check` and the language server, reports an explicit service or token that is injected but listed in no provider list in the project. Root services are never reported. If any provider list cannot be read statically, it reports nothing.

### JIT parity

A decorated module is not valid TypeScript, so it cannot run without a compiler. That is a deliberate exception to ADR-23's rule that JIT works with no compiler, and it is limited to modules that use the syntax. The runtime itself is plain TypeScript, and `__jbDecorate` can be called by hand.

## Alternatives considered

- **A wrapper call** (`export const f = decorate(fn, cache())`): valid TypeScript with no tooling. Rejected because the authoring syntax was the goal. The runtime still accepts this form.
- **Class method decorators**: valid syntax, but they bring classes into a framework built from functions.
- **Directives or JSDoc tags** (`'use cache'`, `/** @cache */`): valid syntax, but their arguments are untyped strings and users cannot define their own.
- **WASM only or a native addon only**: WASM alone is slower and larger; an addon alone leaves platforms without a prebuilt binary unsupported. Both ship.
- **Rewriting importers for type checking**: unnecessary, because decorators keep the function's type.
- **A `@component({ providers })` decorator**: replaced by `withProviders` for the tooling reasons above.

## Consequences

- Biome cannot parse decorated modules, so they are listed in `biome.json` `files.includes` as excluded (see `apps/decorators/src/users.ts`).
- Project references (`tsc -b`) are not supported by `typecheck`.
- A decorator written on the same line as `function` shifts that line's columns in runtime output. Lines are unaffected.
- Zed is documented but not verified.
- Vite and Bun builds do not run `JB-DI-005`; `joinbud check` and the editor do.

## Evidence

- `cargo test -p joinbud-decorators`: scanner, both modes, export forms, `@` inside strings, comments, templates and regexes, and `JB-DEC-001`/`002`.
- `bun test packages/decorators`: runtime, the native/WASM parity test, the Bun build, `typecheck` on TS 6 and TS 7, the tsserver plugin on TS 6, and a tsgo proxy session. `JOINBUD_DECORATORS_BACKEND=wasm` runs the same suite on WASM.
- `bun apps/decorators/verify.mts`: real `@` syntax built with `@joinbud/vite` and `@joinbud/bun`, run, and type-checked.
- `bun run test:editor:vscode`: in real VS Code, the decorated module reports 2322 and 2345, the latter at the `@` line, and hover works. The control run without the extension reports TS1206.
- `cargo test -p joinbud-analysis di_project` and `cargo test -p joinbud-cli --test session decorated_services`: `JB-DI-005` cases, and the same position from the CLI and the editor.
- `bun test packages/react/src/inject.test.tsx`: the implicit root, the server refusal, the error naming the component, and `withProviders`.
- `bun scripts/release.ts native`: packs `@joinbud/decorators-<platform>`. A clean Node install loads the addon and falls back to WASM without it.
- `apps/docs/examples/decorators-*.ts*`: runnable API examples covering every new export.
