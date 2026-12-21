# Decorators on functions

`@joinbud/decorators` lets you put decorators on plain functions:

```ts
@path('/users/:id')
@cache({ ttl: 60_000 })
export async function loadUser(id: string): Promise<User> { … }
```

TypeScript only allows decorators on classes, so a build plugin rewrites these before anything else reads the file. The package works in any TypeScript project on Vite or Bun, and needs nothing else from Joinbud. The design and its trade-offs are in [ADR-25](decisions/ADR-25-function-decorators.md).

## Set up

| Tool                   | Setup                                                                                                                                                           |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vite                   | `import { decorators } from '@joinbud/decorators/vite'`, then `plugins: [decorators()]`                                                                         |
| `Bun.build`            | `import { decorators } from '@joinbud/decorators/bun'`, then `plugins: [decorators()]`                                                                          |
| `bun run`, `bun test`  | `bunfig.toml`: `preload = ["@joinbud/decorators/bun/register"]`                                                                                                 |
| Joinbud apps           | `joinbud({ decorators: true })` in `@joinbud/vite` or `@joinbud/bun`                                                                                            |
| Another bundler        | `lower(file, code, { module })` from `@joinbud/decorators/lower` returns `{ code, map, diagnostics }`                                                           |
| Type checking          | `joinbud-decorators typecheck -p tsconfig.json`; `joinbud check` runs it for you                                                                                |
| VS Code                | The Joinbud extension. It loads the plugin into VS Code's built-in TypeScript, for TS 5, 6 and 7 projects                                                       |
| Other tsserver editors | `"compilerOptions": { "plugins": [{ "name": "@joinbud/decorators" }] }`                                                                                         |
| tsgo editors (TS 7)    | `joinbud-decorators lsp --stdio` as the TypeScript language server. It runs the workspace's TypeScript, so use it in trusted workspaces or pin one with `--tsc` |

Files with decorated functions cannot run without one of these plugins. `tsc` rejects them with TS1206 unless you check through `joinbud-decorators typecheck`. Biome cannot parse them, so exclude them in `biome.json`.

The lowering runs in Rust. On macOS (arm64, x64), Linux glibc (arm64, x64) and Windows x64 it uses a small native addon, `@joinbud/decorators-<platform>`, that installs automatically. Every other platform uses the bundled WASM build. `backend()` from `@joinbud/decorators/lower` reports which one is in use.

## Write a decorator

A decorator gets the function and a context, and returns a replacement or nothing. A replacement must have the same type, so code that imports the function sees the type you declared.

```ts
import { defineDecorator } from '@joinbud/decorators';

export const logged = defineDecorator('logged', (fn: (n: number) => number, context) => {
  context.metadata.logged = true; // read later with decoratorsOf(fn)
  return (n) => {
    console.log(`${context.name}(${n})`);
    return fn(n);
  };
});

// Decorators with arguments are factories.
export const times = (factor: number) =>
  defineDecorator('times', (fn: (n: number) => number) => (n: number) => fn(n) * factor);
```

- `context` has `kind` (always `function`), `name`, `module` (relative to the project), `metadata` (shared by every decorator on the function) and `addInitializer(fn)` (runs once, after all of them).
- Decorators are evaluated top to bottom and applied bottom to top, as in TC39. Stacked `@logged @times(10)` returns `logged(times(10)(fn))`.
- `decoratorsOf(fn)` returns the decorator names in source order and the frozen metadata.
- To decorate without the plugin, call what the plugin emits: `__jbDecorate(fn, [logged, times(10)], { kind: 'function', name: 'inc', module: 'src/math.ts' })`.

Example: [decorators-runtime.ts](../apps/docs/examples/decorators-runtime.ts).

## Joinbud decorators

### `@injectable` (`@joinbud/di`)

Marks a zero-argument factory as a service. `serviceOf(fn)` returns its descriptor, always the same one, which works as a provider and as an injection key.

```ts
@injectable({ providedIn: 'root' })        // one per application root, no registration
export function createClock() { return { now: () => Date.now() }; }

@injectable()                              // explicit: exists where a provider lists it
export function createCart() {
  const http = inject(Http);
  return { items: signal<string[]>([]) };
}

export const Clock = serviceOf(createClock);
export const Cart = serviceOf(createCart);
```

`@injectable` is the same as `service(fn, { name, providedIn })`, so every rule in [dependency injection](di.md) applies. A factory runs in the injector that registered it, not the one that asked. Providing a root service again in a child gives that child its own instance. Lifecycle work belongs in `onActivate` and `onDispose`.

### `@cache` (`@joinbud/resource`)

Caches an async function's results by argument and shares calls already in flight. `ttl` sets how long a result stays fresh (forever by default), `key` builds the cache key (`JSON.stringify(args)` by default), and `maxEntries` limits the size (128 by default). Failures are not kept. `clearCache(fn)` empties it.

The cache belongs to the function, so everything in the process shares it. On a server that means every request: include the user in `key`, or do not cache per-user data.

### `@path` (`@joinbud/router`)

Records a URL pattern on a function, such as a handler or a loader. It does nothing else; read it with `pathOf(fn)` where you assemble routes or server handlers.

Example: [decorators-joinbud.tsx](../apps/docs/examples/decorators-joinbud.tsx).

## Providers in React

- **No provider for root services.** In the browser, `useInject` with no `InjectionProvider` above uses one implicit application root, so an app whose services are all `providedIn: 'root'` needs no provider. `rootInjector()` returns that root for code outside React. During server rendering `useInject` still needs a provider, `<InjectionProvider injector={requestInjector}>`, so requests never share services.
- **Providers on a component.** `withProviders(providers, Component)` gives the component its own injector, and everything rendered inside it inherits that injector:

  ```tsx
  export const ShopPage = withProviders([Cart], function ShopPage() {
    return <><CartBadge /><CheckoutPanel /></>;   // both get ShopPage's cart
  });
  ```

  It is a plain function rather than a decorator, so component files stay ordinary TypeScript for every tool. The provider list is fixed when the module loads.

## When a provider is missing

At run time, a lookup that nothing satisfies throws. In development the error names the component that asked:

```
Missing provider: Cart, requested by <CartBadge>. To fix it, list it in the providers of
this injector or an ancestor, or give it providedIn: 'root'.
```

`inject(key, { optional: true })` returns `undefined` instead.

Before you run anything, `joinbud check` and the editor report `JB-DI-005` for an explicit service or token that is injected (`inject`, `useInject`, `injector.get`) but listed in no `providers` array, `providers={…}` attribute or `withProviders(...)` call anywhere in the app:

```
src/main.ts:16:26 JB-DI-005 createUserApi is injected here but never provided. …
```

Root services are never reported. If a provider list is built at run time, from a call or a computed `provide`, the check reports nothing rather than guess. Whether a provider sits above a particular component is still checked at run time.

## Limits

- **Only top-level declarations.** A decorator works on a top-level function declaration. Nested functions, overloads, `declare function` and variables or arrow functions are `JB-DEC-001`. Class decorators are left to TypeScript.
- **No hoisting.** In built code a decorated function is a constant, so it does not hoist. A use before the declaration, in code that runs when the module loads, is `JB-DEC-002`.
- **Same-line decorators.** In Bun builds, which take no source map from a plugin, a decorator written on the same line as `function` shifts that line's columns. Line numbers are always right.
- **Project references.** `typecheck` does not support project references (`tsc -b`).
- **Zed.** It is not verified. Through vtsls it should take the tsconfig plugin. For TS 7, point its TypeScript server at the proxy.

The fixture in [apps/decorators](../apps/decorators) uses all of this with real `@` syntax. `bun apps/decorators/verify.mts` builds it with Vite and with Bun, runs both outputs and type-checks it.
