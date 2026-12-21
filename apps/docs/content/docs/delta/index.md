# JoinBud Delta

JoinBud Delta is a reactive state engine for JavaScript and TypeScript. One small graph holds signals, derived values, effects, structured stores, atoms, resources and keyed collections, and results derived from a collection are kept up to date one changed row at a time: changing one line of a 100,000-line invoice updates its total without adding up the other 99,999.

It stands on its own. React, Preact, Vue and Angular read it through small bindings, and so can plain TypeScript on a server, in a worker or in a test.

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
