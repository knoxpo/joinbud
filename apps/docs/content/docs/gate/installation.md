# Installation

This page lists what to install for feature flags with JoinBud Gate: the engine, a framework binding and the server package. It also says what each package requires.

## The engine

::pm add @joinbud/gate

The engine has no dependencies. It is split into entry points, so that you only load what you import:

| Import                        | Gives                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------- |
| `@joinbud/gate`               | [Definitions](definitions.md), the engine and support for [configuration](configuration.md) |
| `@joinbud/gate/schema`        | [Parsing and validation](configuration.md#validate-a-document-yourself) of untrusted JSON   |
| `@joinbud/gate/testing`       | [Engines for tests](testing.md)                                                             |
| `@joinbud/gate/analysis`      | [Comparing configurations and finding stale features](lifecycle.md)                         |
| `@joinbud/gate/labs`          | [Features that users choose themselves](labs.md)                                            |
| `@joinbud/gate/orchestration` | [Loading only the selected implementation](orchestration.md)                                |
| `@joinbud/gate/measure`       | [Sending what people do to an experiment](experiments.md#send-what-happens)                 |
| `@joinbud/gate/providers`     | [Following a remote configuration](providers.md)                                            |
| `@joinbud/gate/hydration`     | [Starting a client from a server's decisions](server.md)                                    |
| `@joinbud/gate/build`         | [Leaving implementations out of a bundle](build.md)                                         |

## A framework

Add the package for your framework next to the engine, for example for React:

::pm add @joinbud/gate @joinbud/gate-react

These packages expect you to install their peers:

| Package                     | Peers besides `@joinbud/gate`                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `@joinbud/gate-react`       | `react` 19                                                                                                            |
| `@joinbud/gate-angular`     | `@angular/core` 22                                                                                                    |
| `@joinbud/gate-vue`         | `vue` 3.4 or a later 3.x version                                                                                      |
| `@joinbud/gate-svelte`      | none; it follows the Svelte store contract without importing Svelte                                                   |
| `@joinbud/gate-delta`       | `@joinbud/delta`                                                                                                      |
| `@joinbud/gate-joinbud`     | `@joinbud/di`, and `@joinbud/router` for the route guard                                                              |
| `@joinbud/gate-openfeature` | `@openfeature/core` 1.12 or later 1.x, and `@openfeature/web-sdk` 1.10 or `@openfeature/server-sdk` 1.23 or later 1.x |

## A server

To send decisions to a page, or to run the control plane:

::pm add @joinbud/gate @joinbud/gate-server

`@joinbud/gate-admin` is the client of that control plane. It needs `react` 19 only for the console in `@joinbud/gate-admin/ui`.

[`joinbud add gate`](../cli/features.md) installs the engine with the package for your framework, and writes the first files.

The commands for configuration files are part of `@joinbud/gate`. The JoinBud CLI runs them as [`joinbud gate`](cli.md), and [`joinbud gate init`](../cli/gate.md#set-up-a-project) adds the first files to a project:

::pm add -g @joinbud/cli

## Requirements

- All packages are ES modules. There is no CommonJS build.
- The packages do not declare a minimum version of Node.js, Bun or a browser. The engine uses no API of a particular runtime, but it does use current JavaScript, such as `Object.hasOwn` and `Array.prototype.at`.
- TypeScript is optional. The type declarations are included and need TypeScript 5.4 or later. Set `moduleResolution` to `bundler`, `node16` or `nodenext`, so that TypeScript finds the entry points.

## Next

[Quick start](quick-start.md) builds the first features.
