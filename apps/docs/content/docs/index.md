# Introduction

Joinbud is an application suite for TypeScript: the architecture that large applications need, with native tooling written in Rust. Its core packages are framework-agnostic, and React is the first renderer it supports. It gives you fine-grained signals for state, scoped dependency injection with explicit React ownership, recursive forms, cancellable resources, a typed first-party router and streaming server rendering. A native compiler, command line and language server tie them together.

Joinbud is pre-1.0. The first release is 0.1.0, and APIs may change between minor versions.

## Start here

| Step                                | Read                                                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| Install the CLI and packages        | [Installation](installation.md)                                                             |
| See how the pieces run              | [How it works](how-it-works.md): startup, interaction, data and view lifecycles, diagrammed |
| Build your first app                | [Quick start](quick-start.md)                                                               |
| Learn one building block            | The concept pages, starting with [signals](signals/index.md)                                |
| Ship it                             | [CLI basic usage](cli/basic-usage.md)                                                       |
| Run it on the desktop               | [Native](native/index.md)                                                                   |
| Add feature flags, if you need them | [Features](features/index.md), which also work without the rest of Joinbud                  |

## Toolchain

Joinbud is built for the JavaScript ecosystem. The `@joinbud/*` packages run on [Node.js](https://nodejs.org) 20 or later and [Bun](https://bun.sh) 1.4 or later, and install with npm, pnpm, Yarn or Bun. The `joinbud` CLI's development commands run TypeScript, Vite and tests through Bun today; see [Installation](installation.md#requirements). The framework targets React 19 and Vite 8.

## What Joinbud gives you

- **State that updates precisely.** Signals record exactly which values a computation reads, so derived values and effects rerun only when something they depend on changes.
- **Explicit lifetimes.** Services, effects, resources and route data belong to an owner: an application, a feature, a route or a server request. Nothing starts external work until its owner is committed and activated, and everything stops when the owner is disposed.
- **React without surprises.** Components opt in to signal subscriptions, and services resolved during a render that React abandons never start their side effects.
- **A router that knows your routes.** Route IDs, parameters and query values are typed. The native compiler can generate a saved route contract that your editor and build both check.
- **Server rendering per request.** Every request gets its own injector, loaders and transfer data, with streaming on Bun and Node.
- **Native tooling.** One `joinbud` executable scaffolds, checks, builds and packages applications, and serves editor features through the Language Server Protocol.

## Package map

Every package lives under the `@joinbud` scope and ships as ES modules with TypeScript declarations. Install only the ones you use; a new application created by `joinbud create` starts with signals, DI, React, the router, the compiler and the Vite plugin.

| Package             | Purpose                                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------- |
| `@joinbud/delta`    | Fine-grained reactive signals with dynamic dependency tracking and deterministic cleanup                 |
| `@joinbud/di`       | Typed, scoped dependency injection with owner-bound lifetimes                                            |
| `@joinbud/react`    | React ownership for signals, scoped services and routed views (`@joinbud/react/router`)                  |
| `@joinbud/forms`    | Recursive signal-backed forms with schema validation, plus React field bindings (`@joinbud/forms/react`) |
| `@joinbud/resource` | Cancellable async resources, explicit actions and resource caches                                        |
| `@joinbud/store`    | Signal-backed stores, reactive maps and reactive sets                                                    |
| `@joinbud/router`   | Typed route model, matching, navigation and server data (`@joinbud/router/server`)                       |
| `@joinbud/ssr`      | Per-request rendering, streaming and safe state transfer (`/server`, `/node`, `/rsc`)                    |
| `@joinbud/http`     | Standard Request/Response HTTP client with composable interceptors                                       |
| `@joinbud/features` | Optional [feature flags](features/index.md) and rollouts, for any app and without dependencies           |
| `@joinbud/interop`  | Bridges between signals and RxJS-style observables (`@joinbud/interop/rxjs`)                             |
| `@joinbud/devtools` | Development-time service replacement and runtime inspection                                              |
| `@joinbud/compiler` | Host adapter for the native compiler and generated route contracts                                       |
| `@joinbud/vite`     | Vite plugin for the compiler, route generation and hot reload (`@joinbud/vite/hmr`)                      |
| `@joinbud/cli`      | The `joinbud` command line and language server                                                           |

## How the pieces fit

```layers The parts of Joinbud
# Rendering | React is the first renderer
- [React adapter](react.md): Gives a subtree its own injector, and subscribes components to the signals they show
- [Server rendering](rendering/index.md): Renders each request with its own injector and streams the result
# Application building blocks | Install only the ones you use
- [Router](routing/index.md): Typed routes, each with its own services
- [Forms](forms/index.md): Trees of signal-backed fields with validation
- [Resources](resources/index.md): Cancellable reads and explicit actions
- [Stores](resources/store.md): Structured state, reactive maps and sets
- [HTTP client](resources/http-client.md): Standard requests with composable interceptors
- [Features](features/index.md): Feature flags and rollouts, which also work on their own
# * Core | State, and who owns it
- [Dependency injection](dependency-injection/index.md): Decides who owns each service, and when its work starts and ends
- [Signals](signals/index.md): Hold every value that changes, and update exactly its readers
# Native tooling | Works alongside the runtime
- [Command line](cli/index.md): Creates, checks, runs, builds and packages applications
- [Compiler](compiler.md): Checks framework code and generates route contracts
- [Vite plugin](vite.md): Runs the compiler during development and builds
- [Editors](editors/index.md): Framework diagnostics and completions from the language server
```

Signals are the base layer. Everything that holds changing state, including form fields, resource status and store snapshots, is a signal, so any of it can be read, derived and observed the same way.

Dependency injection organizes that state into services. An injector owns the services it constructs and gives each one a lifecycle: pure construction first, then activation for external work, then disposal. Injectors nest, so a feature or a route can have its own instances while sharing application-wide ones.

The React adapter connects both to components. `withProviders` and `InjectionProvider` give a subtree its own injector, `useInject` resolves services (root services need no provider in the browser), and `useSignalValue` subscribes a component to exactly the signals it shows.

Forms, resources and the router build on these layers. A form is a tree of signal-backed nodes. A resource is a cancellable read that runs only while its owner is active. Each matched route gets a child injector, so route-scoped services live exactly as long as the route.

On the server, a request scope supplies a fresh injector for each request, and the SSR package streams the result and transfers approved state to the browser.

The native tools sit alongside the runtime. The Vite plugin runs the Rust compiler during development and builds, the CLI drives the application loop, and the language server adds framework-aware diagnostics and completions to your editor next to the TypeScript server.

## Where to go next

- [Install the CLI](installation.md) and the packages.
- Follow the [quick start](quick-start.md) to create and run an application.
- Read the concepts, starting with [signals](signals/index.md) and [dependency injection](dependency-injection/index.md).
- Look up commands in the [CLI reference](cli/index.md) and set up your [editor](editors/index.md).
- Browse the generated API reference, for example [`signal`](/docs/api/delta/signal) or [`createInjector`](/docs/api/di/createInjector).
