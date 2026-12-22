# Installation

This page lists what to install for the engine, for a framework and for a server, and what each package requires.

## The engine

::pm add @joinbud/features

The engine has no dependencies. It is split into entry points, so that you only load what you import:

| Import                            | Gives                                                                                       |
| --------------------------------- | ------------------------------------------------------------------------------------------- |
| `@joinbud/features`               | [Definitions](definitions.md), the engine and support for [configuration](configuration.md) |
| `@joinbud/features/schema`        | [Parsing and validation](configuration.md#validate-a-document-yourself) of untrusted JSON   |
| `@joinbud/features/testing`       | [Engines for tests](testing.md)                                                             |
| `@joinbud/features/analysis`      | [Comparing configurations and finding stale features](lifecycle.md)                         |
| `@joinbud/features/labs`          | [Features that users choose themselves](labs.md)                                            |
| `@joinbud/features/orchestration` | [Loading only the selected implementation](orchestration.md)                                |
| `@joinbud/features/providers`     | [Following a remote configuration](providers.md)                                            |
| `@joinbud/features/hydration`     | [Starting a client from a server's decisions](server.md)                                    |
| `@joinbud/features/build`         | [Leaving implementations out of a bundle](build.md)                                         |

## A framework

Add the package for your framework next to the engine, for example for React:

::pm add @joinbud/features @joinbud/features-react

These packages expect you to install their peers:

| Package                         | Peers besides `@joinbud/features`                                                                                     |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `@joinbud/features-react`       | `react` 19                                                                                                            |
| `@joinbud/features-angular`     | `@angular/core` 22                                                                                                    |
| `@joinbud/features-vue`         | `vue` 3.4 or a later 3.x version                                                                                      |
| `@joinbud/features-svelte`      | none; it follows the Svelte store contract without importing Svelte                                                   |
| `@joinbud/features-delta`       | `@joinbud/delta`                                                                                                      |
| `@joinbud/features-joinbud`     | `@joinbud/di`, and `@joinbud/router` for the route guard                                                              |
| `@joinbud/features-openfeature` | `@openfeature/core` 1.12 or later 1.x, and `@openfeature/web-sdk` 1.10 or `@openfeature/server-sdk` 1.23 or later 1.x |

## A server

To send decisions to a page, or to run the control plane:

::pm add @joinbud/features @joinbud/features-server

`@joinbud/features-admin` is the client of that control plane. It needs `react` 19 only for the console in `@joinbud/features-admin/ui`.

The command line is a development tool:

::pm add -D @joinbud/features-cli

## Requirements

- All packages are ES modules. There is no CommonJS build.
- The packages do not declare a minimum version of Node.js, Bun or a browser. The engine uses no API of a particular runtime, but it does use current JavaScript, such as `Object.hasOwn` and `Array.prototype.at`.
- TypeScript is optional. The type declarations are included and need TypeScript 5.4 or later. Set `moduleResolution` to `bundler`, `node16` or `nodenext`, so that TypeScript finds the entry points.

## Next

[Quick start](quick-start.md) builds the first features.
