# Build-time exclusion

A feature decided at run time needs all its implementations in the bundle, because policy may select any of them. If one of your builds only ever needs one, fix the value when building and the bundler leaves the others out. This page shows how, with Vite and with `Bun.build`, and where the limits are. The code is the checked example [Build-time exclusion](/docs/examples/features-build).

## Fix a value

Keep the definitions and the fixed values in a module that both the application and the build import:

::example features-build#define

```steps From a fixed value to a smaller bundle
# Fix the value | The definitions and the fixed values are in one module, which both sides import
# Replace the constants | The build writes the fixed values into your code
# Drop the unused code | The bundler leaves out imports that cannot run
# Check the output | The build fails if a constant is left
# Tell the engine | The application passes the same values, so policy cannot select another one
```

Only Boolean and variant features can be fixed, because only they select implementations. A key cannot be fixed if another key continues it, such as `app` next to `app.home`.

## Write the comparison in front of the import

In the application, the fixed value is the constant `__FEATURE__` followed by the key. Declare it for TypeScript and compare it directly in front of `import()`:

```ts
declare const __FEATURE__: { readonly app: { readonly home: 'classic' | 'modern' } };

const loaders = {
  classic: () => import('./classic'),
  modern: __FEATURE__.app.home === 'classic' ? undefined : () => import('./modern'),
};
```

The build replaces `__FEATURE__.app.home` with `"classic"`. The condition is then always true, and the bundler drops the import together with its file.

These two forms work as well:

- `__FEATURE__.app.home === 'modern' ? () => import('./modern') : undefined`
- `__FEATURE__.app.search ? () => import('./search') : undefined`, for a Boolean feature

Other forms may keep the file without an error, for example a comparison inside a function that you import. A module also stays if something else imports it, and a plain `import './modern'` with side effects always stays. To be sure, search the output for a text that occurs only in the excluded module.

## Build with Vite

`staticFeatures` is a Vite plugin. It adds the constants and checks the output:

::example features-build#vite

The build fails if `__FEATURE__` is left in an emitted JavaScript file. The development server replaces the constants too but does not check.

## Build with Bun

With `Bun.build`, pass the result of `staticDefines` as `define` and call `checkStaticOutput` for each JavaScript file. The example gives its source files as text and keeps the result in memory:

::example features-build#sources

::example features-build#bun

The output contains the classic page and not the modern one. In your own build, name your entry file, leave `files` out and set `outdir`. Bun then writes the files before the check runs, so do not publish them if it throws.

The same two functions can serve another bundler that replaces constants and drops unused imports, but only Vite and Bun are tested.

## Give the engine the same values

The bundler only removes code. The engine has to know about it, or policy could select an implementation that is not there, and loading it would fail. Pass the constants as `static`:

::example features-build#engine

A loader that is `undefined` marks an implementation this build leaves out. See [Loading modules](orchestration.md).

If the browser shows decisions of a [server](server.md), the server's engine needs the same `static` values.

### What still works at run time

A fixed value outranks overrides, policy, tenants and user choices. It does not outrank a denial: a kill switch, a tenant's denial, missing or expired configuration or an unmet requirement still makes the feature unavailable.

- Always ship the `unavailable` implementation.
- If the fixed variant has `requiredCapabilities` that a client may lack, the engine falls back to `safeDefault`. Do not exclude that variant then.

## Find policy without effect

A configuration may assign a value that this build cannot give. `staticConflicts` lists such assignments in a project's or a tenant's configuration:

::example features-build#conflicts

They have no effect on an engine with the same `static` values. Denials are not listed, because they still work. The function throws if the configuration is invalid.

## Limits of the check

- It finds a key that is unknown or not fixed by this build, a computed key such as `__FEATURE__.app[key]`, and destructuring. It also reports a comment or a text that contains the name.
- It does not find a misspelling after a complete key, such as `__FEATURE__.app.home.typo`, or a misspelled variant. The `declare const` lets TypeScript find both.
- It does not find an implementation that stayed although its constant was replaced.
- A script inside an HTML file is checked only if the bundler moves it into a JavaScript file.
- Avoid `__FEATURE__.app['home']` and `__FEATURE__?.app`. Whether they are replaced depends on the bundler.

Code that runs without the bundler, such as a unit test, has no `__FEATURE__`. Set `globalThis.__FEATURE__` there.

Source maps do not contain an excluded module, but they do contain the source of the module that names it. Leaving code out of one bundle is not access control either: the server must still authorize.

## Next

- [Loading modules](orchestration.md): choose between implementations at run time.
- [Lifecycle](lifecycle.md): remove a feature once only one implementation is left.
