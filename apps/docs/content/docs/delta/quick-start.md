# Quick start

This page builds a small invoice in plain TypeScript: customer details, a list of lines, a discount, and a total that stays correct as lines change. It touches the main building blocks of JoinBud Delta, one step at a time. The code is the checked example [Invoice totals with JoinBud Delta](/docs/examples/delta-quick-start), and it runs without any UI framework.

## 1. Install

::pm add @joinbud/delta

See [Installation](installation.md) for the framework bindings.

## 2. Hold the state

An invoice has three kinds of state, and each goes in the building block made for it:

- **The customer and tax rate** are one object with a few fields: a [`store`](stores.md), so each field can be read and written on its own.
- **The lines** are many rows of the same shape with an id: a [`collection`](collections.md), so totals over them are maintained per changed line.
- **The discount** is a single value: a [`signal`](signals.md).

::example delta-quick-start#state

Amounts are integers in minor units, such as cents or paise. Collection sums are exact over safe integers and throw on overflow rather than round.

## 3. Derive the totals

`lines.sum(...)` is a collection view: when one line changes it subtracts that line's old amount and adds its new one, instead of adding up every line. `base`, `tax` and `total` are [`computed`](signals.md#computed-values) values: they run when read, only after one of their inputs changed, and they find their inputs by recording what they read.

::example delta-quick-start#derived

Nothing has run yet. Each value is calculated the first time it is read.

## 4. React to changes

To do something when the total changes, such as print it, render it or save it, create an [`effect`](scopes.md#effects). Every effect belongs to a [scope](scopes.md), which starts it and later stops it:

::example delta-quick-start#react

The effect runs once now, printing 23,600, and again whenever `total` changes.

## 5. Change it

Writes apply at once, so a read right after a write sees it. [`batch`](signals.md#writes-and-batches) groups writes so that effects run once, with the final values, instead of once per write:

::example delta-quick-start#write

After the batch the effect runs once and prints 28,910. Changing line A recomputed only line A's contribution to the subtotal. `untracked` reads the customer name without making `label` depend on it.

## What you used

| Building block  | For                                             | Read more                                           |
| --------------- | ----------------------------------------------- | --------------------------------------------------- |
| `store`         | One object with independent fields              | [Stores](stores.md)                                 |
| `collection`    | Many keyed rows, with totals maintained per row | [Collections](collections.md)                       |
| `signal`        | One value                                       | [Signals and computed](signals.md)                  |
| `computed`      | A cached value derived from others              | [Signals and computed](signals.md#computed-values)  |
| `effect`, scope | Side effects, started and stopped together      | [Scopes and effects](scopes.md)                     |
| `batch`         | One notification for several writes             | [Writes and batches](signals.md#writes-and-batches) |

## Next

- [How it works](how-it-works.md): how a write travels through the graph, and when to use which building block.
- Show these totals in [React](react.md), [Preact](preact.md), [Vue](vue.md) or [Angular](angular.md).
- [Agent guide](agents.md): the same rules, written for coding agents.
