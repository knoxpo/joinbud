# Decorators

`@joinbud/decorators` puts decorators on plain functions:

```ts
@path('/users/:id')
@cache({ ttl: 60_000 })
export async function loadUser(id: string): Promise<User> {
  return fetchUser(id);
}
```

TypeScript only allows decorators on classes, so the plugin rewrites these before anything else reads the file. The package works in any TypeScript project on Vite or Bun; nothing else from Joinbud is required.

## Set up

| Tool                   | Setup                                                                                                       |
| ---------------------- | ----------------------------------------------------------------------------------------------------------- |
| Vite                   | `import { decorators } from '@joinbud/decorators/vite'`, then `plugins: [decorators()]`                     |
| `Bun.build`            | `import { decorators } from '@joinbud/decorators/bun'`, then `plugins: [decorators()]`                      |
| `bun run`, `bun test`  | `bunfig.toml`: `preload = ["@joinbud/decorators/bun/register"]`                                             |
| Joinbud apps           | `joinbud({ decorators: true })` in the [Vite](vite.md#configure) or [Bun](bun.md) plugin                    |
| Type checking          | `joinbud-decorators typecheck -p tsconfig.json`; [`joinbud check`](cli/check.md) runs it for you            |
| VS Code                | The [Joinbud extension](editors/index.md). It loads the plugin into VS Code's TypeScript, for TS 5, 6 and 7 |
| Other tsserver editors | `"compilerOptions": { "plugins": [{ "name": "@joinbud/decorators" }] }` in `tsconfig.json`                  |
| TS 7 (tsgo) editors    | `joinbud-decorators lsp --stdio` as the TypeScript language server, in trusted workspaces                   |

::pm add @joinbud/decorators

A module with decorated functions cannot run without one of these plugins, and plain `tsc` rejects it with TS1206. Biome cannot parse it either, so exclude those files in `biome.json`. The lowering runs in Rust: through a small native addon on macOS, Linux (glibc) and Windows x64, and through a bundled WebAssembly build everywhere else.

## Write a decorator

A decorator receives the function and a context, and returns a replacement or nothing. A replacement must have the same type, so code that imports the function sees the type you wrote:

::example decorators-runtime#define

The context has the function's `name` and `module`, a `metadata` object shared by every decorator on the function, and `addInitializer`. Decorators are evaluated top to bottom and applied bottom to top, as in TC39. `decoratorsOf(fn)` returns the names in source order and the metadata.

::demo tools-decorators Reorder two decorators on one function and see the result change. The one closest to the function wraps it first, so the top one receives the call first and changes the result last. A decorator that does not call the function it was given stops everything below it.

Without the plugin, call what it emits:

::example decorators-runtime#apply

## Services, caches and paths

Joinbud ships three decorators built the same way:

::example decorators-joinbud#services

- [`@injectable`](/docs/api/di/injectable) turns a zero-argument factory into a service with the same options as [`service`](dependency-injection/tokens-and-services.md#services). [`serviceOf(fn)`](/docs/api/di/serviceOf) returns it, always the same object, for providers and `useInject`.

::example decorators-joinbud#cache

- [`@cache`](/docs/api/resource/cache) keeps an async function's results by argument and shares calls already in flight. `ttl` sets how long a result stays fresh, `key` builds the cache key, and `maxEntries` caps the size. Failures are not kept, and [`clearCache(fn)`](/docs/api/resource/clearCache) empties it. The cache belongs to the function, so on a server every request shares it: include the user in `key`, or do not cache per-user data.
- [`@path`](/docs/api/router/path) records a URL pattern; read it with [`pathOf(fn)`](/docs/api/router/pathOf) where you assemble routes or handlers.

Components get their providers with [`withProviders`](dependency-injection/react.md#providers-on-a-component), a plain function, so component files stay ordinary TypeScript for every tool:

::example decorators-joinbud#components

## Tooling

[`lower`](/docs/api/decorators/lower/lower) is what the plugins call. It returns the code, a source map and any problems:

::example decorators-tooling#lower

A decorator on something other than a top-level function with a body is `JB-DEC-001`. A decorated function used before its declaration, in code that runs when the module loads, is `JB-DEC-002`, because in built code it no longer hoists:

::example decorators-tooling#problems

::example decorators-tooling#plugins

[`typecheck`](/docs/api/decorators/typecheck/typecheck) runs the project's own `tsc`, TS 5 to 7, on a mirror of the program with decorated files rewritten. It reports errors on the lines you wrote, including a wrong decorator argument on its `@` line:

::example decorators-tooling#typecheck

## Pitfalls

- **Nested functions, arrows and overloads.** Only top-level function declarations with a body can be decorated. Class decorators are left to TypeScript.
- **Calling a decorated function before its declaration.** It does not hoist in built code. The plugin reports it as `JB-DEC-002`.
- **Per-user data in `@cache`.** One cache per function serves every caller in the process.
- **Project references.** `typecheck` does not support `tsc -b`.

## API reference

- [`defineDecorator`](/docs/api/decorators/defineDecorator), [`decoratorsOf`](/docs/api/decorators/decoratorsOf), [`FunctionDecoratorContext`](/docs/api/decorators/FunctionDecoratorContext)
- [`lower`](/docs/api/decorators/lower/lower), [`typecheck`](/docs/api/decorators/typecheck/typecheck)
- [`injectable`](/docs/api/di/injectable), [`serviceOf`](/docs/api/di/serviceOf), [`cache`](/docs/api/resource/cache), [`path`](/docs/api/router/path), [`withProviders`](/docs/api/react/withProviders)
