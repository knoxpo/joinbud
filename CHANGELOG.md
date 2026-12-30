# Changelog

Every Joinbud package, the CLI and the editor extensions share one version. Joinbud follows [semantic versioning](https://semver.org); while it is below 1.0, a minor version can contain breaking changes, and each one is listed under **Breaking changes**.

## Unreleased

## 0.4.1

Released 30 December 2026.

### Breaking changes

- This patch release contains breaking changes. A range such as `^0.4.0` installs it: to stay on the earlier behaviour, pin every Joinbud package to exactly `0.4.0`.

- The framework runs on `@joinbud/delta`. `@joinbud/signals` is no longer published: import `signal`, `computed`, `effect`, `batch` and `createReactiveScope` from `@joinbud/delta`. A destructured `set` (`const { set } = s`) throws; call `s.set(v)`. `effect` and `watch` need an owner scope (`scope.run`).

- `joinbud` exits with 2 for wrong usage, such as an unknown command or option. It was 1, which now always means that a check failed or an operation was refused.

### CLI

- New: `joinbud` is one command line composed of components, `joinbud <component> <command>`: `app`, `routes`, `forms`, `native`, `delta`, `compute` and `gate`. Every earlier command still works. `joinbud dev` is short for `joinbud app dev`, and `joinbud native dev` for `joinbud dev --target native`.
- New: `joinbud <component> --help` and `joinbud <component> <command> --help`, and a suggestion for a mistyped name. `joinbud dev --help` and `joinbud preview --help` now show the help of `joinbud`, not that of Vite.

- New: `joinbud add`, `remove` and `update` change the JoinBud features of any project with its own package manager. They show a plan and ask first. `joinbud init` sets up an existing project. See [features](https://joinbud.knoxpo.com/docs/cli/features/).
- New: monorepos. `--project <name>` runs any command in one project of an npm, pnpm, Yarn or Bun workspace, and `--all` runs `check`, `test`, `build`, `doctor` or `update` in all of them. At the root of a workspace, commands ask which project you mean. See [Monorepos](https://joinbud.knoxpo.com/docs/cli/monorepos/).
- New: `joinbud` without a command opens a menu in a terminal, and `joinbud create` without a directory asks for each choice. `create` also takes `--with <features>` and `--install`.
- New: `joinbud completion` prints Tab completion for Bash, Zsh, Fish and PowerShell.
- New: `joinbud --version` and `joinbud help` show the CLI logo in a terminal. Piped output is unchanged.
- Changed: `joinbud doctor` works in any directory, reports every problem with a fix instead of stopping at the first, and checks the workspace, package versions and missing peers. It shows the Rust version, and a missing Rust toolchain or WebAssembly target is a problem in a project that uses `@joinbud/compute`. It looks for VS Code, Cursor, Antigravity, Zed and similar editors, and says when the JoinBud extension is missing or does not match the CLI. It has `--json` and `--verbose`. The layout of its text output is new.
- Fixed: commands found Vite, TypeScript and other tools only in the application's own `node_modules`, so they failed in workspaces that install packages at the root.

### Delta

- New: `@joinbud/delta`, a reactive computation engine with no dependencies. Signals, `computed`, `batch`, `effect` and `watch` owned by explicit scopes, `linkedSignal`, `combine`, `mergeSignals`, `select` and `observe`. Subpaths: `/collections` (keyed collections whose `filter`, `map`, `sum`, `count`, `average`, `groupBy`, `distinct`, `min`, `max`, `sortBy`, `limit`, `join` and `leftJoin` are maintained one changed row at a time, with exact integer sums), `/store` (field handles), `/atoms`, `/resources`, `/devtools` (`inspect`, `trace`, `graph`, `whyUpdated`) and an experimental `/transaction`. See [Delta](https://joinbud.knoxpo.com/docs/delta/).
- New: `@joinbud/delta-react`, `@joinbud/delta-preact`, `@joinbud/delta-vue` and `@joinbud/delta-angular` read Delta signals and collection rows in each framework, render on the server without subscribing and hydrate. `fromAngularSignal` feeds Angular signals into Delta.
- New: `joinbud delta explain` reports collection operators created inside computeds, selectors that read signals, async computeds and writes inside computeds, and explains each computed's dependencies.
- Changed: `@joinbud/store`, `di`, `react`, `forms`, `resource`, `interop` and `compute` run on `@joinbud/delta`. Breaking: a destructured `set` (`const { set } = s`) throws; call `s.set(v)`. `effect` and `watch` need an owner scope. `@joinbud/signals` is no longer published; import from `@joinbud/delta`.
- New: `captureReads` in `@joinbud/delta`, the render-time read capture `@joinbud/react` uses.
- New: `hostListener` in `@joinbud/delta` listens for `window`, `document` or element events while a scope is active, and `useHostListener` in `@joinbud/delta-react` and `@joinbud/delta-preact` while a component is mounted.

### Gate

- New: `@joinbud/gate`, typed feature flags for any app. It has no dependencies and works without JoinBud, a server or a network. Boolean, string, number, JSON and variant features; targeting rules, percentage and weighted rollouts, time windows, prerequisites, exclusion groups and kill switches; one deterministic decision per input, with an explanation. Subpaths: `/schema` (validate untrusted JSON), `/labs` (features users choose), `/orchestration` (load only the selected implementation), `/providers` (polling, push, retries and a last known good configuration), `/hydration`, `/analysis` (compare and simulate configurations, find stale features), `/build` (leave implementations out of a Vite or Bun bundle) and `/testing`. See [JoinBud Gate](https://joinbud.knoxpo.com/docs/gate/).
- New: `@joinbud/gate-server` sends the decisions of one request to its page, and contains an optional control plane: drafts, approval of exact content, publication, schedules, rollback, emergency kill switches and a hash-chained audit log, with an HTTP handler, roles and a check for storage adapters. Only a memory store is included.
- New: `@joinbud/gate-react`, `@joinbud/gate-angular`, `@joinbud/gate-vue`, `@joinbud/gate-svelte` and `@joinbud/gate-delta` read features in each framework. `@joinbud/gate-joinbud` adds a route guard and services selected by a feature. `@joinbud/gate-openfeature` provides OpenFeature providers for browsers and servers.
- New: a [self-hosting guide](https://joinbud.knoxpo.com/docs/gate/self-hosting/) from a file to an embedded control plane, with a storage adapter for SQLite as an example. The [comparison](https://joinbud.knoxpo.com/docs/gate/compared/) covers runtimes, data formats and what self-hosting takes, and the [performance page](https://joinbud.knoxpo.com/docs/gate/performance/) has measurements next to the SDKs of GrowthBook, Unleash, Flagsmith and LaunchDarkly.
- New: a guide to [set up the admin server](https://joinbud.knoxpo.com/docs/gate/setup/) for a project, with its settings, keys, and the configuration of your application.
- New: `@joinbud/gate-admin`, a typed client for the control plane and a React console.
- New: `joinbud gate serve` starts a self-hosted server with a web console, storage in SQLite and sign-in. It manages features, rollouts, reviews, kill switches, tenants, people and API keys in the browser, shows how often features are used, what clients receive and which rules use an attribute, tries features for a described person and checks saved tests with every change request, plans changes, compares environments, features and people, finds features that can be removed, exports the audit log, and offers the HTTP interface of `@joinbud/gate-server`. `joinbud gate backup` and `joinbud gate reset-password` maintain it. See [Self-hosting](https://joinbud.knoxpo.com/docs/gate/self-hosting/#the-joinbud-gate-server).
- New: segments, groups of people with a name that rules can use, by conditions or as a list of up to 50,000 ids. In `joinbud gate serve` they belong to an environment or to the whole project, change with a review, and lists get members from a CSV file, Amplitude, Mixpanel, Twilio Segment or your own code. A configuration with segments has `schemaVersion: 2`, which earlier versions of `@joinbud/gate` refuse. See [Segments](https://joinbud.knoxpo.com/docs/gate/segments/).
- New: identities in the console of `joinbud gate serve`. Look up one person, see what they get and why, and give them a value of their own through a change request. An environment can keep the users that applications send. That is off by default. See [Identities](https://joinbud.knoxpo.com/docs/gate/identities/).
- New: metrics and experiments in `joinbud gate serve`. An experiment starts and ends with a change request, and shows the difference to control with a 95% interval. The new entry point `@joinbud/gate/measure` sends exposures and events, with a switch for consent. See [Experiments](https://joinbud.knoxpo.com/docs/gate/experiments/).
- New: release pipelines in `joinbud gate serve` bring a value to more and more people, with a change request for each step. They stop when the feature becomes unhealthy or somebody changes it. See [Release pipelines](https://joinbud.knoxpo.com/docs/gate/releases/).
- New: webhooks of `joinbud gate serve`, signed or as text for Slack, and an address where Grafana, Alertmanager or a script says that a feature is unhealthy. On request the server then uses the kill switch by itself. See [Integrations](https://joinbud.knoxpo.com/docs/gate/integrations/).
- New: in the console of `joinbud gate serve`, lists have filters with several values that stay in the address, the audit log and the history are timelines, and cards show more about a person, an environment, a feature or a change request when the pointer rests on it. See [The console](https://joinbud.knoxpo.com/docs/gate/console/#find-an-entry).
- New: each environment in the console of `joinbud gate serve` has a page for its integrations. It can copy exposures and events to ClickHouse, BigQuery, Snowflake or any HTTPS address, and shows which lists other tools keep up to date. See [Integrations](https://joinbud.knoxpo.com/docs/gate/integrations/).
- New: schedules in `joinbud gate serve`. A feature has a start and an end, or repeats on days of the week in a time zone, and a calendar shows what is planned in an environment or in the whole project. See [Schedules](https://joinbud.knoxpo.com/docs/gate/schedules/).
- New: `joinbud gate` validates, explains, compares, simulates, publishes and rolls back configuration files, with the rules of the project's own `@joinbud/gate`. See [Command line](https://joinbud.knoxpo.com/docs/gate/cli/).
- New: `joinbud gate init` writes the first definitions and a first draft into the current directory, before anything is installed, and prints the next commands.

### Documentation

- New: Framework, CLI, Native, Delta, Gate and Plugins each have a mark of their own, drawn from the Joinbud logo. The files are in [`assets/modules`](https://github.com/knoxpo/joinbud/tree/main/assets/modules). The marks and the logo play short animations, in a random order, while you hover their card, unless your system asks for reduced motion.
- New: every integration has a mark of its own, the other tool's logo under Joinbud's leaves: React, Preact, Vue, Angular, Svelte, OpenFeature, Vite, Bun, Rust, TypeScript, VS Code and Zed. The files are in [`assets/integrations`](https://github.com/knoxpo/joinbud/tree/main/assets/integrations).
- New: the site takes on the colour of the module you read, in the docs and on the home page. Text stays nearly neutral and meets WCAG AA contrast in light and dark.
- New: every docs, reference, example, changelog and contributing page ends with a small footer: copyright, licence and version.

### Packages

- New: `@joinbud/workspace` structures desktop-style apps as workspaces with split panes and tabs. Workspaces nest to any depth, so one model covers an editor with several projects (like Zed) and a chat app with organisations and channels (like Slack). Tabs open, focus, close, move between groups, reorder and pin; panes split, resize and close; workspaces are added, removed, switched and renamed; back and forward history follows focus. Each top-level workspace is saved to `localStorage`, or a storage you pass, and restored on the next start. Keyboard shortcuts cover `Mod+T`, `Mod+W`, `Mod+Tab`, `Mod+Shift+Tab` and `Mod+1` to `Mod+9`. `@joinbud/workspace/react` adds `WorkspaceProvider`, `useWorkspace`, `useTabs`, `useActiveTab` and `registerTabKind`; `@joinbud/workspace/ui` adds a replaceable `WorkspaceView`, `WorkspaceSwitcher`, `TabBar`, `TabPanel` and `SplitView` built from HTML elements and Tailwind classes, for the browser and JoinBud Native. See [Workspaces](https://joinbud.knoxpo.com/docs/workspaces/).
- New: `@joinbud/decorators` puts decorators on plain functions, such as `@cache() export async function load(id) {…}`, in any TypeScript project. `defineDecorator` defines one and `decoratorsOf` reads back what it recorded. Builds use its Vite and Bun plugins, or `joinbud({ decorators: true })`. `joinbud-decorators typecheck` runs the project's own `tsc`, TS 5 to 7, with errors reported on the authored lines. Editors work through a tsserver plugin, which the VS Code extension loads, and a language server proxy for TS 7. The lowering runs in Rust, through a native addon where one is published for the platform and WASM elsewhere. See [Decorators](docs/decorators.md).
- New: `@injectable` and `serviceOf` in `@joinbud/di`, `@cache` and `clearCache` in `@joinbud/resource`, and `@path` and `pathOf` in `@joinbud/router`.
- New: in the browser, `useInject` without an `InjectionProvider` uses one application root, so apps with only `providedIn: 'root'` services need no provider (`rootInjector()`). Server rendering still needs one. `withProviders(providers, Component)` gives a component its own injector.
- Fixed: leaving the first route right after it appeared, before React had run its effects, could crash the application with `inactive-route-owner`.
- Missing-provider errors say how to fix them and, in development, name the component that asked. `joinbud check` and the editor report `JB-DI-005` for an explicit service or token that is injected but never provided.

### Native

- Changed: the native host sends every key press to the focused element, or to `document` when nothing has focus, so global shortcuts work without an `onKeyDown` handler. An ancestor's handler no longer runs twice for one key press.
- New: native apps can open more windows. `<NativeWindow>` renders its children in a separate window while it is mounted, and `openWindow(element, options)` opens one from code and returns a handle with `focus()`, `close()`, `setTitle()` and `closed`. `useWindows()` lists the open windows and `useWindow()` returns the window a component is in. Windows report `onClose`, `onFocus`, `onBlur` and `onResize`, and windows with the same `tabbingId` open as tabs of one window on macOS.
- New: `<native-webview>` and `<iframe>` show a web page with the system browser engine (WKWebView on macOS, WebView2 on Windows), with `onNavigate`, `onLoad` and a JSON message bridge: `window.joinbud.postMessage` in the page reaches `onMessage`, and `ref.current.postMessage` reaches the page. Navigation is limited to the origin of `src` and `allowedOrigins`, and pages cannot open windows. Linux shows a notice instead of the page.
- New: `native-tabs`, a tab strip that selects, closes and reorders tabs by dragging, and `native-split` with `sizes`, `direction` and `onResize` for panes whose dividers can be dragged. `NativeTabs`, `NativeSplit` and `NativeWebView` are the same elements as components.
- `joinbud doctor` reports the web view engine.

## 0.4.0

Released 20 December 2026.

### Packages

- New: `@joinbud/native-react` renders every HTML element in a native window, with browser-like defaults: headings, paragraphs, links, lists, tables, images, forms, buttons, text fields, textareas, checkboxes, radio buttons, selects and progress bars. Any other lowercase tag renders as a container.
- New: native React events bubble and capture as in React DOM, with `target`, `currentTarget`, `preventDefault()` and `stopPropagation()`: click, double click, input and change, key down and up, focus and blur, submit, mouse enter and leave. Forms submit on a submit button or Enter, and links open in the default browser.
- New: a partial DOM in the native worker. `window`, `document`, `querySelector`, element refs with `focus()` and `getBoundingClientRect()`, `matchMedia`, `localStorage`, and `react-dom` with `createPortal`, `flushSync` and `createRoot`. Unsupported DOM calls throw `NotSupportedError` naming the call.
- **Breaking:** the native host protocol is version 2. Element refs are DOM-like element objects; their `id` and `tag` are unchanged. The default look of `div`, `span`, `p` and `strong` follows the browser instead of the earlier dashboard styling.
- `@joinbud/native`: broad Tailwind CSS v4 support. Classes are found with Tailwind's own scanner, so `clsx`, template strings, arrays and variant objects work, and the window resolves any `className` token by token. Translated: grid, positioning and insets, overflow, visibility, min and max sizes, aspect ratio, flex grow, shrink, basis and wrap, all alignment, negative spacing, `space-x/y`, per-side borders and per-corner radii, shadows, rings and outlines, opacity, text decoration, white space, truncation, line clamp and cursors. Variants: `hover:`, `focus:`, `focus-visible:`, `active:`, `disabled:`, `group-hover:`, `dark:`, `sm:` to `2xl:`, `max-*:` and arbitrary `min-[…]:`/`max-[…]:`. Stylesheets may use `@theme`, `@source`, `@utility`, `@custom-variant`, `@apply` and plain class rules. See [Styling native apps](https://joinbud.knoxpo.com/docs/native/styling/).
- **Breaking:** `@joinbud/native`: CSS that GPUI cannot draw (transforms, filters, blend modes, pseudo-element content, transitions and animations, `z-*`) is skipped with a `NATIVE_STYLE_UNSUPPORTED` warning instead of failing the build. Set `"joinbud": { "strictStyles": true }` in `package.json` to make those warnings errors. The `className requires string literals` error is gone.
- **Breaking:** `@joinbud/native`: `styles.json` is format version 2 (rules carry state, width and dark conditions, colors carry alpha). A host built from this release reads only version 2.
### Native

- Tailwind variants apply in the native window: `sm:` to `2xl:` and `min-[…]` follow the window width, `dark:` follows a `native-surface` theme or the system appearance, and `hover:`, `focus:`, `active:` and `disabled:` follow the element's state.
- Native style warnings (CSS GPUI cannot draw) are printed by `analyze`, `build` and `dev` without failing, listed in `analyze --json` with `"severity": "warning"`, and shown as warnings in the editor.
- Fixed: a native stylesheet's `@import "tailwindcss/…"` could read files outside the Tailwind package, and an `img` could load any local file or a network share. Images load from `https://` or from paths inside the app folder.
- New: a native app chooses its worker runtime with `"joinbud": { "runtime": "node" | "bun" }` in `package.json`. Node.js 24 or later stays the default; `bun` needs Bun 1.4.5 or later, bundles with the `bun` export condition and leaves `bun:` modules such as `bun:sqlite` to the runtime. The build and `joinbud run` start the chosen runtime (`JOINBUD_NATIVE_RUNTIME` overrides the binary), the manifest records it, `joinbud doctor` checks Bun for a Bun app, and the installer scripts ship the chosen runtime after verifying its SHA-256 (`--runtime bun --bun-binary --bun-sha256 --bun-license`).
- New: a native app calls Rust through compute crates listed in `"joinbud": { "compute": ["crates/pricing"] }` and imported from `virtual:joinbud/compute/<crate>`. The build links every crate into one `compute-server` executable in the build generation, recorded under `rust.compute` in `manifest.json`; the worker starts it on the first call and restarts it after a crash, through `@joinbud/compute/process`. The installer scripts ship it. `--native-module` keeps working and is documented as experimental.
- **Breaking:** `@joinbud/native-compat` allows every built-in of the selected runtime, every JavaScript package and, with a warning, packages that ship a native `.node` addon; addons stay outside the bundle and load from `node_modules`. The probe registry is evidence for the report and no longer decides what builds. `react-dom` and `react-dom/client` are no longer rejected. A `bun:` import on Node is `NATIVE_COMPAT_RUNTIME`; an addon whose `os` or `cpu` excludes the machine, or that is listed in `knownBadAddons`, is `NATIVE_COMPAT_ADDON`. New: `rejectedImports`, `knownBadAddons`, `addonDiagnostic`, `addonWarning`, `qualifiedTargets`, `runtimeMinimums`, and Bun probes for `bun:sqlite`, `Bun.file` and `Bun.serve`. `importDiagnostic` takes the runtime as a second argument, and report entries carry `nativeAddon`.
- `@joinbud/native` depends on `@joinbud/compiler` and `@joinbud/compute`.

## 0.3.0

Released 20 December 2026.

### CLI

- New: `joinbud` builds native desktop apps. `joinbud create <dir> --target native` scaffolds a React app for a GPUI window and records `"joinbud": { "target": "native", "entry": "src/App.tsx" }` in its `package.json`, so `joinbud dev`, `build`, `check` and `analyze` run the native toolchain with no flag. `joinbud run` opens the last native build, `joinbud server build|run` builds and runs the native HTTP API server, and `joinbud doctor` checks Node.js 24, Rust 1.100.1 and the platform's graphics toolchain. `--target web|native` overrides the project's setting.
- `joinbud lsp --stdio` also reports native diagnostics (unsupported elements, classes and imports) in a native app, so editors need one language server.

### Packages

- The `@joinbud/native*` packages are released with the framework under its version, as a preview.
- **Breaking:** `@joinbud/native`: the option that selects a TypeScript module to compile to Rust is `--native-module <file.ts>`. `--native` still works for this release and prints a deprecation warning.

## 0.2.0

Released 20 December 2026.

### Packages

- New: Form UI. `@joinbud/forms/ui` renders a form node from its descriptor: `field({ ui: { kind: 'select', label: 'Currency', options } })` and `<Field node={...} />`. Built-in kinds are text, textarea, telephone, number, currency, date, file, checkbox, switch, rich text, select, multi-select, radio and matrix, plus `custom` for your own widget. `createFormUI({ widgets, variants })` replaces widgets for a whole app, `BoundField` renders a binding you already hold, and `FieldArray`, `FieldArrayItem` and `Button` render repeatable rows with drag and keyboard reordering. See the [Form UI guide](https://joinbud.knoxpo.com/docs/forms/form-ui/).
- Form UI: the plain text, checkbox, switch and file widgets are loaded with the page. Every other built-in widget loads the first time a field of its kind renders, and the field shows its label with a disabled placeholder until then. `preloadFormWidgets(kinds?)` loads them ahead of time. A synchronous server render (`renderToString`) cannot wait for a widget: await `preloadFormWidgets()` first, or it emits the placeholder. A streaming render waits by itself.
- Form UI: `@joinbud/forms/ui/styles.css` contains every widget's styles. To load less, import the parts you render from `@joinbud/forms/ui/styles/`: `base.css`, `input.css`, `choice.css`, `matrix.css` and `rich-text.css`.
- `@joinbud/forms`: a field descriptor can carry presentation metadata, `field({ ui })`, which the node exposes as `node.ui`. It is not part of a form snapshot.
- `@joinbud/forms`: array controls gain `add`, `addFirst`, `addAt`, `removeFirst`, `removeLast` and `reorder`.
- `@joinbud/forms/react`: `useField` returns `ui` and `registerDraft`. An editor holding text that is not yet a valid value, such as a half-typed number, registers a draft so that submission waits for it.
- `@joinbud/forms`: a form without arrays no longer bundles the array editing code. A form with one text field adds about 7.4 kB gzip to a React app.
- Compute: every binding has a `<name>Sync` form that returns its value without a promise, and the virtual module exports `ready()`, which loads the module on the calling thread first. A Rust function may no longer be named `ready`, and `x` and `x_sync` may not both be exported.
- Compute: a call with a `signal` or `timeoutMs` now runs in the worker unless `background: false` is passed, so cancelling it or timing it out really stops it. `timeoutMs` no longer needs `background: true`. A worker that cannot be started is reported as `TRANSPORT_ERROR` for a call that asked for it by name.
- `@joinbud/bun`: under Bun's development server a saved Rust file is rebuilt and replaced in the page without a reload.
- CLI: `joinbud forms init` creates a shared Form UI entry and stylesheet in an app, and `joinbud forms add <kind> [--as NAME]` copies a built-in widget's source and styles into the app to edit.
- CLI: `joinbud compute build` reads the linked module's export list back and fails when it is not exactly the crates' exports; new `--optimize[=<wasm-opt>]` runs Binaryen on the module.
- `@joinbud/vite` and `@joinbud/bun` (`build()` and the plain plugin): in a production build with compute, unreachable members of a service exported for other modules are pruned when every importer only injects it and reads named members. `@joinbud/compiler`: `transform` input takes `closed`, and its result has `uses` and `services`; new `computeDevBindings`.
- Fixed: `computeOptimize` failed with real Binaryen, which rejected the module until the build named the WebAssembly features Rust uses.
- The Zed extension sends Rust files to the language server, as the VS Code extension does.
- Compute: a parameter may be a slice of numbers, `values: &[f64]`, which Rust reads in place instead of copying into a `Vec`. Plain arrays of numbers are written straight into the module's memory, and a small call no longer allocates its buffers on each call. The compute ABI is now 2: a module must be built with the same Joinbud version as the runtime that calls it.
- Compute: lists of numbers are copied whole in Rust, arguments are encoded straight into the module's memory and results decoded from it. A million-number `Float64Array` argument takes half the time, and a `Buffer<f64>` round trip a quarter.
- Experimental: Rust compute. `@joinbud/vite` takes a `compute` option listing Rust crates; functions marked `#[export]` are importable from `virtual:joinbud/compute/<crate>` with generated, documented TypeScript declarations, and the build records in `joinbud/compute-manifest.json` which of them the bundled application still calls. New package `@joinbud/compute` is the runtime: it validates arguments, carries 64-bit integers and floats exactly, loads the module once on first use and rejects with a `ComputeError` whose `code` is stable. The production build compiles a module with only the functions the bundled application still calls and loads it on first use; the dev server rebuilds it on save and keeps the last good build when Rust does not compile. `{ background: true }` runs a call in a shared worker, where cancelling or a `timeoutMs` deadline interrupts it. `@joinbud/compute/resource` adds `computeResource` and a transfer encoding that keeps 64-bit integers and bytes intact from server to browser; `@joinbud/compute/process` runs a native executable instead of WebAssembly. Several crates link into one module. `computeProcess: true` also builds the native executable for a server build. `@joinbud/bun` takes the same `compute` option, and its `build()` links only the live functions. Needs `cargo` and the `wasm32-unknown-unknown` target. An application that does not use compute is unchanged.
- Compute: Rust enums cross as unions discriminated by `kind`, including as the error of a `Result`; a list of numbers accepts the matching typed array; `isComputeError` tells a compute failure from any other error; the build reads the linked module's export list and fails when it differs from what the bundle calls; a failed Rust rebuild shows in the development overlay; the native-process queue is bounded at 256 waiting calls.
- Compute: `joinbud_compute::Buffer<T>` is a `Vec` in Rust and the matching typed array in TypeScript in both directions (`Buffer<f64>` is a `Float64Array`); enum variants may have positional fields, named `0`, `1` and so on in TypeScript; `#[compute(max = N)]` on a `String`, `Vec` or `Buffer` parameter or field limits its length, checked in TypeScript before the call and again in Rust; a compute type that contains itself is refused; the server-to-browser transfer encoding carries typed arrays; a module served as `application/wasm` is compiled while it downloads.
- Compute builds: new option `computeOptimize` in `@joinbud/vite` and `@joinbud/bun` runs Binaryen's `wasm-opt -Os --strip-debug` on the linked module (off by default). `computeProcess: { target: '<rust triple>' }` in `@joinbud/vite` builds the native executable for another target (tested only with the build machine's own). `joinbud/compute-manifest.json` records `lockSha256`, `configSha256` and the optimizer's version. `@joinbud/bun` used as a plain plugin in `Bun.build` links only the functions the bundle calls. A crate may write its `joinbud-compute` dependency in any form Cargo accepts, including a table, workspace inheritance and a git revision.
- `@joinbud/compiler`: the host's `computeEntry` returns `{ source, manifest }` instead of the source alone; `computeEntryManifest` is removed; new `buildComputeEntry` writes and compiles the entry crate; `compileComputeEntry` takes a fifth `options` argument (`ComputeCompileOptions`). None of these functions was in 0.1.1.
- CLI: `joinbud compute build <crate>... [--out <file>]` links every export of the named crates into one `.wasm`; `joinbud analyze` prints a Compute section, and `--json` has a `compute` key, when the build has a compute manifest.
- CLI: `joinbud compute check` reports Rust items that cannot be bound and stale generated bindings without compiling, `joinbud compute inspect` prints a crate's bindings, and `joinbud doctor`, in an application that uses compute, says whether `cargo` and the WebAssembly target are installed.
- The compiler now marks a top-level `token`, `service` or `computed` as removable whenever its arguments are inert, including exported and referenced ones, so a service only dead code uses is dropped. Members of a module-private service that nothing asks for are blanked; the compiler report lists them as `prune-member`.
- The language server reports why a Rust function marked `#[export]` is not exported, warns when generated bindings are older than the Rust source, and opens the Rust function from a binding. The VS Code extension sends Rust files to it.

## 0.1.1

Released 15 December 2026.

### Packages

- **Breaking:** the signal methods `peek`, `subscribe`, `update` and `asReadonly` must be called on the signal (`count.peek()`); a detached `const { peek } = count` no longer works. `set` and the read call stay bound, so `onChange={count.set}` works as before. Form control methods such as `setValue`, `reset` and `markTouched` must be called on the control.
- **Breaking:** form value snapshots, child lists and control maps are frozen only outside production builds. With `NODE_ENV=production` a mutation no longer throws.
- Signals are several times cheaper to create and to evaluate for the first time, and form controls build their derived signals on first use. `useField` holds one subscription per control.
- New: `onError` on `createInjector` and `InjectionProvider` receives errors from the effects of an injector's services. Without a handler, effect errors and route cleanup errors are reported to the page's `error` event or logged; they no longer end a server process.
- New: `serializeRouteTransfer` returns transfer JSON that is safe inside a script element. `RouteServerOptions` gains `origin`, for hosts behind a TLS-terminating proxy, and `onError`. `prepareRouteDocument` accepts `HEAD`.
- Fixed: a computed value first observed after its input changed could stay stale, which let a component commit an outdated render.
- Fixed: a blur during submit validation cancelled the submit; `restore` accepted a baseline that did not match the form's structure; a nested validation issue indexed every node of the form.
- Fixed: `refresh()` on a cached resource joined a load already in flight; a loader's own `AbortError` was reported as a cancellation; `seed()` rejected a record when the server clock was ahead.
- Fixed: `reactiveMap` and `reactiveSet` kept a record of every key ever probed. A read of an absent key now reruns when any key is added or removed.
- Fixed: a web stream stayed open while a loader ignored its abort signal; late boundary errors were swallowed when no `onError` was passed.
- Fixed: one synchronous resolver failure could leave sibling resolver promises unhandled on the server.
- The compiler refuses bracket nesting deeper than 10,000 levels and no longer aborts on deeply nested or long chained source. Its per-file timeout no longer counts time spent queued. `@joinbud/vite` and `@joinbud/bun` read `JOINBUD_COMPILER` when no `binary` option is given. `@joinbud/bun`'s `build` refuses an output directory that contains an entry point.
- New `@joinbud/bun` package: a Bun bundler plugin with the same route generation, compiled components, provider analysis, policy selection and build receipt as `@joinbud/vite`, a `build()` helper for production builds, and a plugin for Bun's development server.

### CLI

- The VS Code extension starts the language server outside the workspace folder, so a repository cannot supply its own `joinbud` executable.
- Fixed: `build`, `preview`, `analyze` and `package` rejected a project reached through a linked path.
- `joinbud dev` and `joinbud build` take `--bundler vite|bun`, or read `joinbud.bundler` from `package.json`. Vite stays the default; `analyze`, `preview` and `package` work on either build.
- New apps include `@joinbud/bun` and a `bunfig.toml` that loads it in Bun's development server.

- Terminal output in the style of Vite: a coloured banner, aligned check marks, durations and sizes, and clearer hints when something fails.
- The help banner describes Joinbud as the application suite for TypeScript.

### Documentation

- The home page install box has npm, pnpm, Yarn and Bun tabs, and shares the chosen package manager with the docs. The quick start and the Bun plugin install use the same tabs.
- Wide tables scroll sideways inside the page on phones instead of running off the screen.
- The site has separate sections for the docs, the API reference, examples, the changelog and contributing, linked from a single header row that spans the window, next to a version badge.
- Each concept has an icon, shared by its guide, its API package and its example topic.
- The docs are split into **Framework**, **CLI** and **Plugins** modules, chosen from a menu at the top of the sidebar, with a version menu below it that lists every release.
- Sidebar groups start collapsed, with only the group of the current page open.
- The home page and the introduction present Joinbud as an application suite for TypeScript with a framework-agnostic core, with React as its first renderer.
- Signals, dependency injection, routing and forms each have their own section of pages, with lifecycle and flow diagrams: every kind of signal, the injector and service lifecycles, the navigation lifecycle with guards and resolvers, and one page per form building block.
- State and data has its own section with pages for stores, resources and the HTTP client, and Rendering compares client and server rendering, with pages for request scopes, streaming, hydration and server routes.
- Opening a page starts at the top; Back and Forward return to where you were, and anchor links land below the header.
- Install commands show npm, pnpm, Yarn and Bun tabs, and the docs state which runtimes each part needs: the packages run on Node.js 20+ and Bun, and the CLI's application commands use Bun.
- Editors has pages for VS Code (Marketplace, a release's `.vsix`, VSCodium and Cursor, development builds) and Zed (dev extension, updates, development builds).
- This changelog is published as the Changelog page and is the source of each GitHub release's notes.
- Internal design notes, decision records and reviews are no longer published on the site; they remain in the repository.
- API pages show the signature, parameters, return value and members as readable tables, with a usage snippet from a checked example.
- Compiler and bundlers covers bundling with Bun next to Vite, with a comparison of the two.
- Guides teach with short, React-first examples. Code that works with and without React is shown as **React** and **Without React** tabs, and every code block has line numbers.
- A new guide compares the same cart written with plain React, Zustand and Joinbud.

### Release

- The VS Code extension publishes with trusted publishing, and the Open VSX publish step runs reliably.

## 0.1.0

Released 14 December 2026. The first public release.

### Packages

- `@joinbud/signals`: signals, computed values and effects with dynamic dependency tracking and deterministic cleanup.
- `@joinbud/di`: typed, scoped dependency injection with owner-bound lifetimes.
- `@joinbud/react`: hooks and providers that connect signals, services and routes to React.
- `@joinbud/forms`: signal-backed form trees with nested arrays, dirty state, reset and schema validation.
- `@joinbud/resource`: cancellable async resources with superseding, errors and disposal.
- `@joinbud/router`: a typed route model with matching, navigation and server data.
- `@joinbud/ssr`: per-request server rendering, streaming and safe state transfer.
- `@joinbud/store`: reactive objects, maps and sets built on signals.
- `@joinbud/http`: a `fetch` client with composable interceptors.
- `@joinbud/interop`: bridges between signals and RxJS-style observables.
- `@joinbud/devtools`: runtime inspection and hot service replacement.
- `@joinbud/compiler` and `@joinbud/vite`: the native compiler host and its Vite plugin, with route generation and hot reload.

### Tooling

- The `joinbud` CLI: `create`, `dev`, `build`, `preview`, `test`, `check`, `routes`, `doctor --editor` and a language server (`lsp --stdio`). It ships as native binaries for macOS, Linux and Windows, through npm (`@joinbud/cli`) and an install script.
- The Joinbud extension for VS Code, on the VS Code Marketplace and Open VSX.
