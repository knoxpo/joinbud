# Computed values

A computed value derives a result from other signals, runs only when read, and caches the result until one of its inputs changes. It is how you express "this value is always a function of those values" without writing code to keep them in sync.

## When to use a computed value

Use `computed(fn)` for anything you can calculate from other signals: a cart total, a filtered list, a formatted label, whether a form is valid. If the user should also be able to override the result, use a [linked signal](linked.md). If you only need one field of a signal, or a few signals side by side, the shortcuts in [selecting and combining](selecting.md) are computed values with the equality already set up.

Don't store derived data in a second writable signal and update it from an effect. The two can disagree between the write and the effect, and you have to remember every input. A computed value is always consistent with its inputs.

## Lazy and cached

A computed value does nothing until something reads it. The first read runs the calculation and stores the result. Later reads return the stored result until an input changes:

::example signals-computed#lazy

What happens on a read:

```mermaid
flowchart TD
  read[Read the computed value] --> before{Calculated before?}
  before -- No --> run[Run the calculation]
  before -- Yes --> changed{Did an input change?}
  changed -- No --> cached[Return the cached value]
  changed -- Yes --> run
  run --> equal{Equal to the old value?}
  equal -- Yes --> keep[Keep the old value]
  equal -- No --> store[Store the new value]
```

"Did an input change?" is answered by asking each input in turn, which may recalculate an input that is itself a computed value. This is the "pull" half of [how a change propagates](index.md#how-a-change-propagates).

A computed value that is observed, by an effect, a subscription or a component, is told when an input changes and marks itself dirty. A computed value that nobody observes is not told anything: it checks its inputs on the next read instead. Its inputs keep no reference to it, so an unobserved computed value can be garbage collected like any other object.

## Dynamic dependencies

A computed value depends on exactly the signals it read during its last run. Dependencies can change from run to run:

::example signals-computed#dynamic

While `unit` is `'C'`, changes to `fahrenheit` are ignored, and the calculation behind it does not run at all. When `unit` becomes `'F'`, the next run reads `fahrenheit` and starts tracking it.

Reads inside `untracked(fn)` and calls to `peek()` are never recorded as dependencies.

## Equality

After a recalculation, the new result is compared with the old one using `Object.is`. If they are equal, the old result is kept, and observers of the computed value do not run. This cuts off a change before it reaches code that does not need it.

A calculation that builds a new object or array produces a new reference every time, so it never looks equal. Pass `{ equal }` to compare by content:

::example signals-computed#equal

## Errors

If the calculation throws, the computed value stores the error. Reading it rethrows the same error, without running the calculation again, until one of the inputs changes:

::example signals-computed#errors

## Rules for the calculation

- **Synchronous.** Returning a promise throws a `TypeError`. Load async data with a [resource](../resources/index.md#resources).
- **No writes.** Writing a signal inside a calculation throws an error. Calculations describe values; [effects](effects.md) change things.
- **No cycles.** A computed value that reads itself, directly or through others, throws an error that names the path, such as `Reactive dependency cycle: outer -> inner -> outer`. The names come from the functions you pass, so named functions make cycles easier to find.

## How it relates to the other kinds

- A [writable signal](writable.md) is a source. A computed value is read-only and has no `set`.
- A [linked signal](linked.md) is a computed value you can also write to, until its source changes.
- [`select`, `combine` and `mergeSignals`](selecting.md) create computed values for common shapes.
- An [effect](effects.md) is like a computed value that produces side effects instead of a result. It reruns eagerly, while a computed value waits to be read.

## Pitfalls

- **Creating computed values over and over.** Each call to `computed` creates a new node with an empty cache. Create them once, in a module or a service. Inside a React component, use `useRenderValue` for a calculation that belongs to one render.
- **Relying on side effects in the calculation.** A calculation can run fewer times than you expect, because of caching, or not at all, because of laziness. Put side effects in effects.

## API reference

- [`computed`](/docs/api/signals/computed)
- [`untracked`](/docs/api/signals/untracked)
- [`SignalOptions`](/docs/api/signals/SignalOptions), [`ReadonlySignal`](/docs/api/signals/ReadonlySignal)
