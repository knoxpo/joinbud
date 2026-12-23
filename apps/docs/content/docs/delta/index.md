# JoinBud Delta

JoinBud Delta is a reactive state engine for JavaScript and TypeScript. One small graph holds signals, derived values, effects, structured stores, atoms, resources and keyed collections, and results derived from a collection are kept up to date one changed row at a time: changing one line of a 100,000-line invoice updates its total without adding up the other 99,999.

It stands on its own. React, Preact, Vue and Angular read it through small bindings, and so can plain TypeScript on a server, in a worker or in a test.

```layers How the packages fit together
# Frameworks | Optional: install the one you use, or none
- [React](react.md): Hooks that read signals and collection rows in components
- [Preact](preact.md): The same reads for Preact components
- [Vue](vue.md): Delta values as Vue refs
- [Angular](angular.md): Delta values as Angular signals, and the other way
# Building blocks | Subpaths of @joinbud/delta, loaded only when imported
- [Collections](collections.md): Keyed rows with filters, totals, groups, order and joins kept up to date per changed row
- [Stores](stores.md): One object with a signal for each field
- [Atoms](atoms.md): State described once, with separate values for each owner
- [Resources](resources.md): Asynchronous data that follows a reactive source
- [Transactions](transactions.md): Writes that all happen or none do. Experimental
- [Devtools](devtools.md): Inspects the graph and explains why a value changed
# * @joinbud/delta | The core graph, without dependencies
- [Signals](signals.md): Values you write
- [Computed values](signals.md#computed-values): Values derived from others, cached and calculated when read
- [Derived values](derived.md): Linked, selected and combined values
- [Effects and watches](scopes.md): Code that runs after a change
- [Scopes](scopes.md#scopes): Own effects and stop them together
```

## What is in it

| Package                                               | What it gives you                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@joinbud/delta`](/docs/api/delta/signal)            | [`signal`](/docs/api/delta/signal), [`computed`](/docs/api/delta/computed), [`batch`](/docs/api/delta/batch), [`effect`](/docs/api/delta/effect) and [`watch`](/docs/api/delta/watch) owned by scopes, [`linkedSignal`](/docs/api/delta/linkedSignal), [`combine`](/docs/api/delta/combine), [`observe`](/docs/api/delta/observe) |
| `@joinbud/delta/collections`                          | [`collection`](/docs/api/delta/collections/collection): keyed rows with maintained filters, sums, groups, sorting and joins                                                                                                                                                                                                       |
| `@joinbud/delta/store`, `/atoms`, `/resources`        | [`store`](/docs/api/delta/store/store) with field handles, [`atom`](/docs/api/delta/atoms/atom)s, cancellable [`resource`](/docs/api/delta/resources/resource)s                                                                                                                                                                   |
| `@joinbud/delta/transaction`                          | [`transaction`](/docs/api/delta/transaction/transaction): all-or-nothing writes (experimental)                                                                                                                                                                                                                                    |
| `@joinbud/delta/devtools`                             | [`inspect`](/docs/api/delta/devtools/inspect), [`graph`](/docs/api/delta/devtools/graph), [`whyUpdated`](/docs/api/delta/devtools/whyUpdated)                                                                                                                                                                                     |
| `@joinbud/delta-react`, `-preact`, `-vue`, `-angular` | Bindings for [React](react.md), [Preact](preact.md), [Vue](vue.md) and [Angular](angular.md)                                                                                                                                                                                                                                      |
| `joinbud delta explain`                               | [Static checks](devtools.md#joinbud-delta-explain) in the JoinBud command line                                                                                                                                                                                                                                                    |

The core has no dependencies and uses only ECMAScript built-ins. Importing `signal`, `computed` and `batch` alone costs about 2.6 KB gzipped.

## Start here

| Step                                      | Read                            |
| ----------------------------------------- | ------------------------------- |
| Add the packages                          | [Installation](installation.md) |
| Understand the graph                      | [How it works](how-it-works.md) |
| Build an invoice total in a few lines     | [Quick start](quick-start.md)   |
| Direct a coding agent                     | [Agent guide](agents.md)        |
| Weigh it against other libraries          | [Comparison](compared.md)       |
| Keep large lists and their totals current | [Collections](collections.md)   |
| Coming from `@joinbud/signals`            | [Migration](migration.md)       |
| See the measurements                      | [Performance](performance.md)   |

## Delta and the framework

The Framework module's [signals](/docs/signals), services, forms and routing run on Delta: a signal from `@joinbud/delta` is the same signal there. Coming from `@joinbud/signals`, see [Migration](migration.md).
