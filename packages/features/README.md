# @joinbud/features

Typed feature flags with targeting, rollouts, dependencies and user preferences. No dependencies, no network, no clock: the same inputs give the same decision everywhere.

```ts
import { configured, createFeatures, defineFeatures } from '@joinbud/features';

const definitions = defineFeatures({
  'app.export': { kind: 'boolean', default: false, safeDefault: false },
  'app.home': {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
  },
});

// Local definitions only.
const local = createFeatures({ definitions });
local.scope({ environment: 'production', nowMs: Date.now() }).isEnabled('app.export');

// Following a project's configuration.
const features = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
const scope = features.scope({ environment: 'production', nowMs: Date.now(), subjectId: 'u-1' });
const stop = scope.subscribe('app.home', ({ value }) => render(value));
features.apply(await loadConfiguration());
```

- Check `available` before activating anything. An unavailable feature returns its `safeDefault`.
- `apply` returns why a configuration was refused. The previous one stays in effect.
- The engine reads no clock. Call `scope.refreshTime(Date.now())` when a window or an expiry may have passed.
- A rollout is not an access control. Authorize on the server.

| Entry                             | Use                                                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `@joinbud/features/providers`     | Keep an engine supplied from HTTP, a push channel or your own source, with retries, a cache and a status |
| `@joinbud/features/orchestration` | Load only the implementation a feature selects, and replace it safely                                    |
| `@joinbud/features/labs`          | List what a user may try, and store their choices                                                        |
| `@joinbud/features/hydration`     | Start a client from the decisions a server made                                                          |
| `@joinbud/features/schema`        | Parse and validate untrusted JSON                                                                        |
| `@joinbud/features/analysis`      | Compare and simulate configurations, and find stale features                                             |
| `@joinbud/features/build`         | Leave implementations out of a bundle                                                                    |
| `@joinbud/features/testing`       | Isolated engines with forced values                                                                      |

Behavior is defined by [the specification](https://github.com/knoxpo/joinbud/blob/main/spec/features/v1/semantics.md).

## Build-time exclusion

A runtime feature ships every implementation, because policy may select any of them. If one build only ever needs one implementation, fix the value when building. The bundler then leaves the others out. `@joinbud/features/build` does this with the bundler's own `define` option, for Vite and for `Bun.build`.

```ts
// features.ts, used by the application and by the build
export const definitions = defineFeatures({
  'app.home': {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
  },
});

// vite.config.ts
import { staticFeatures } from '@joinbud/features/build';
export default defineConfig({
  plugins: [staticFeatures(definitions, { 'app.home': 'classic' })],
});

// home.ts
declare const __FEATURE__: { readonly app: { readonly home: 'classic' | 'modern' } };

const features = createFeatures({
  definitions,
  static: { 'app.home': __FEATURE__.app.home },
});
const home = featureModule(features.scope(context), 'app.home', {
  variants: {
    classic: () => import('./classic'),
    modern: __FEATURE__.app.home === 'classic' ? undefined : () => import('./modern'),
  },
  unavailable: () => import('./classic'),
});
```

With `Bun.build`, pass the constants and check the output yourself:

```ts
import { checkStaticOutput, staticDefines } from '@joinbud/features/build';

const result = await Bun.build({
  entrypoints: ['src/main.ts'],
  outdir: 'dist',
  splitting: true,
  define: staticDefines(definitions, { 'app.home': 'classic' }),
});
for (const output of result.outputs)
  if (/\.[cm]?js$/.test(output.path)) checkStaticOutput(output.path, await output.text());
```

**The engine must get the same values.** Pass them as `static`, best from the constants as above. The bundler only removes code; without `static`, policy could select an implementation that is not there, and loading it fails. A client that uses `hydrateFeatures` shows what the server decided, so the server's engine needs the same `static` values too.

**A fixed value is not a permission.** It outranks overrides, policy, tenants and preferences, but not a denial. A kill switch, a tenant denial, missing configuration or an unmet requirement still makes the feature unavailable, so the `unavailable` implementation must always ship. If the fixed variant has `requiredCapabilities` that a client lacks, the engine falls back to `safeDefault`, so do not exclude that one.

**Supported form.** Write the comparison directly in front of the `import()`:

```ts
__FEATURE__.app.home === 'classic' ? undefined : () => import('./modern');
```

`__FEATURE__.app.home === 'modern' ? () => import('./modern') : undefined` and, for a Boolean feature, `__FEATURE__.app.new ? () => import('./new') : undefined` work too. Other forms may keep the chunk without an error, such as a comparison inside an imported function. So may a module that is also imported elsewhere. A static `import './modern'` with side effects always stays.

- Only Boolean and variant features can be fixed. A key cannot be fixed if another key continues it, such as `app` next to `app.home`.
- The Vite build, or `checkStaticOutput`, fails when `__FEATURE__` is left in emitted JavaScript: an unknown key, a key that this build does not fix, a computed key such as `__FEATURE__.app[key]`, or destructuring. A comment or text with that name also counts. `__FEATURE__.app['home']` and `__FEATURE__?.app` depend on the bundler, so avoid them. Vite's development server does not check. A script written inside an HTML file is checked only if the bundler moves it into a JavaScript file.
- A misspelling after a complete key, such as `__FEATURE__.app.home.typo`, is not found, and neither is a misspelled variant. The `declare const` above lets TypeScript find both.
- Code that runs without the bundler, such as a unit test, has no `__FEATURE__`. Set `globalThis.__FEATURE__` there.
- Source maps do not contain an excluded module, but they do contain the source of the module that names it.

`staticConflicts(definitions, values, config)` lists the assignments in a project's or tenant's configuration that ask for another value than the fixed one. They have no effect on an engine with these `static` values. Denials are not listed, because they still work.
