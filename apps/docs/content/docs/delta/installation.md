# Installation

JoinBud Delta is a set of npm packages: the core, `@joinbud/delta`, and one optional binding per UI framework. Install only what you use.

## Requirements

- **The core** is plain ES modules with no dependencies and no runtime-specific code. It runs on Node.js, Bun, Deno, in browsers and in workers.
- **TypeScript** is optional; the packages ship their own declarations.
- **The bindings** need their framework as a peer dependency:

| Binding                  | Needs               |
| ------------------------ | ------------------- |
| `@joinbud/delta-react`   | React 19            |
| `@joinbud/delta-preact`  | Preact 10 or 11     |
| `@joinbud/delta-vue`     | Vue 3.4 or later    |
| `@joinbud/delta-angular` | Angular 22 or later |

## Add the core

::pm add @joinbud/delta

Everything else in the core is a subpath of the same package, loaded only when imported:

| Import                       | Gives                                              |
| ---------------------------- | -------------------------------------------------- |
| `@joinbud/delta`             | Signals, computed values, batches, scopes, effects |
| `@joinbud/delta/collections` | [Collections](collections.md)                      |
| `@joinbud/delta/store`       | [Stores](stores.md)                                |
| `@joinbud/delta/atoms`       | [Atoms](atoms.md)                                  |
| `@joinbud/delta/resources`   | [Resources](resources.md)                          |
| `@joinbud/delta/transaction` | [Transactions](transactions.md) (experimental)     |
| `@joinbud/delta/devtools`    | [Devtools](devtools.md)                            |

## Add a binding

Add the binding for your framework next to the core:

::pm add @joinbud/delta @joinbud/delta-react

With the JoinBud command line, [`joinbud add delta`](../cli/features.md) installs the core and picks the binding from your `package.json`.

The others are `@joinbud/delta-preact`, `@joinbud/delta-vue` and `@joinbud/delta-angular`. See [React](react.md), [Preact](preact.md), [Vue](vue.md) and [Angular](angular.md).

## Static checks

`joinbud delta explain` is part of the JoinBud command line. To use it, [install the CLI](/docs/installation#install-the-cli), then see [Devtools](devtools.md#joinbud-delta-explain).
