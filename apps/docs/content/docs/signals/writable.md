# Writable signals

A writable signal holds one value that you read by calling it and replace with `set` or `update`. It is the source of every change in the reactive graph: computed values, effects and components all start from signals like these.

## When to use a writable signal

Use `signal(initial)` for state that your code changes directly: a counter, a form field, the selected tab, a list of cart items. If a value can be calculated from other signals, use a [computed value](computed.md) instead. If it is calculated but the user can also override it, use a [linked signal](linked.md).

## Create, read and write

Call `signal` with an initial value. Call the signal to read it. `set` replaces the value, and `update` calculates the new value from the current one:

::example counter#basics

`update` reads the current value without tracking it, so calling `update` inside an effect does not make the effect depend on that signal.

## Equality

A write only counts when the new value differs from the current one. By default, values are compared with `Object.is`. When the comparison says the values are equal, the signal keeps its current value and nobody is notified.

Pass `{ equal }` to supply your own comparison. This thermostat ignores changes smaller than half a degree:

::example signals-writable#equality

The comparison must be pure. Writing to a signal inside it throws an error.

## Replace objects instead of mutating them

A signal holds its value by reference. Changing a property of the stored object does not change the reference, so nobody is notified. Write a new object or array instead:

::example signals-writable#immutable

## Read without tracking

Calling a signal inside a computed value or an effect makes it a dependency. `peek()` returns the current value without adding that dependency:

::example signals-writable#peek

`peek()` is shorthand for one signal. To read several signals, or call a function that reads them, without tracking, use [`untracked`](effects.md#read-without-tracking).

## Read-only views

`asReadonly()` returns a view of the same signal that can be read, peeked and subscribed to, but has no `set` or `update`. Keep the writable signal private to the module or service that owns the state, and export the view:

::example counter#readonly

The view is stable: every call to `asReadonly()` returns the same object. Computed values and the helpers in [selecting and combining](selecting.md) also return read-only signals, with the same `ReadonlySignal` type.

## Subscribe to changes

`subscribe(listener)` calls the listener with each new value, and returns a function that stops the subscription:

::example counter#subscribe

How subscriptions behave:

- The listener runs synchronously, right after the write, or after the outermost [batch](batching.md) ends.
- It receives only values that differ from the last one it received, using the signal's equality.
- `{ emitInitial: true }` also delivers the current value straight away.
- Calling the returned function more than once is safe.
- If a listener throws, the other listeners still run, and the error is thrown from the write that triggered them.

Every readable signal has `subscribe`, including computed values. React's `useSignalValue` is built on it. Inside an application, you usually observe signals with [effects](effects.md) or React hooks rather than with `subscribe`, because those clean up with their owner.

## Call methods on the signal

A signal is a single function. Calling it reads the value, and both that call and `set` are bound to the signal, so you can pass them around on their own:

```tsx
<TextBox value={name()} onChange={name.set} />;
```

The other methods are different. `update`, `peek`, `subscribe` and `asReadonly` are shared by every signal and find their signal through the call, so they only work when called on it:

```ts
count.update((n) => n + 1); // works
const { peek } = count;
peek(); // TypeScript error, and it would fail at run time
```

TypeScript reports a detached method that you call directly. It cannot report one passed as a callback, such as `items.forEach(log.update)`, so wrap those in an arrow function. To observe a signal from React, use [`useSignalValue`](../react.md) instead of handing `subscribe` and `peek` to `useSyncExternalStore` yourself.

`set` receives whatever the callback is called with. A native `<input onChange>` passes an event, not a value, so write `onChange={(event) => name.set(event.currentTarget.value)}` there.

## Pitfalls

- **Passing a method other than `set` without its signal.** `const { peek } = count` and `button.onclick = count.update` lose the signal. Write `() => count.update(fn)`.
- **Mutating in place.** `items().push(item)` changes the array but notifies nobody. Use `items.update((list) => [...list, item])`.
- **Writing during a calculation.** Computed values and equality functions must not write signals. Joinbud throws an error if they do. Write from event handlers, effects or services.
- **Forgetting to unsubscribe.** A subscription keeps its listener and the signals it reads alive. Call the function that `subscribe` returns when you are done.

## API reference

- [`signal`](/docs/api/signals/signal)
- [`WritableSignal`](/docs/api/signals/WritableSignal), [`ReadonlySignal`](/docs/api/signals/ReadonlySignal)
- [`SignalOptions`](/docs/api/signals/SignalOptions), [`SubscribeOptions`](/docs/api/signals/SubscribeOptions)
