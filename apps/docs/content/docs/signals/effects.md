# Effects and watchers

Effects and watchers run your code when signals change, so you can save drafts, start timers, write logs or call APIs in response to state. They are the bridge from the reactive graph to the world outside it.

## When to use them

Use an effect or a watch when a change must cause something to happen, not when it must produce a value. For values, use a [computed value](computed.md): it is lazy, cached and always consistent.

|             | `effect(fn)`                         | `watch(source, callback)`                            |
| ----------- | ------------------------------------ | ---------------------------------------------------- |
| Tracks      | Every signal `fn` reads              | Only the signals `source` reads                      |
| Receives    | Nothing                              | The new value and the previous value                 |
| First run   | Always                               | Only with `{ emitInitial: true }`                    |
| Reruns when | Any value it read changes            | The source result changes, compared with `Object.is` |
| Good for    | Keeping something in sync with state | Reacting to a transition from one value to another   |

Both must be created inside a [scope](scopes.md), and both return a function that stops them early.

## Effects

`effect(fn)` runs `fn` and records the signals it reads. When any of them changes, the effect runs again. If `fn` returns a function, that cleanup runs before the next run and when the effect stops:

::example signals-effects#effect

The cleanup is what makes this an autosave rather than a save on every keystroke: each edit cancels the timer of the edit before it.

An effect is created inside `scope.run(...)`. Calling `effect` anywhere else throws an error, because nothing would own it or stop it.

## Watches

`watch(source, callback)` tracks only what `source` reads. The callback receives the new value and the previous one, and signals it reads are not tracked:

::example signals-effects#watch

The callback runs only when the source result changes. By default, the first value is recorded without calling the callback. Pass `{ emitInitial: true }` to call it straight away, with `undefined` as the previous value.

Each time the scope is activated, a watch starts over. Changes made while the scope was inactive are not reported as a transition: the first value after activation is treated as the initial one.

A callback may return a cleanup, which runs before the next call and when the watch stops.

::demo framework-effects Change the title, the author or both, and pause the scope. The effect runs once for any number of writes and cleans up first. The watch ignores the author, and does not report what changed during the pause.

## Read without tracking

Inside an effect, `untracked(fn)` runs `fn` without recording its reads. Use it for values you need but should not react to:

::example signals-effects#untracked

For a single signal, `signal.peek()` does the same thing.

## When effects run

Effects do not run during the write that triggers them. A write queues them, and they run on a microtask, in the queue of their scope:

::example signals-effects#lifecycle

- **Several writes, one run.** All synchronous writes before the microtask lead to one run, with the latest values. You don't need a [batch](batching.md) for that.
- **Only real changes.** Before rerunning, an effect checks whether the values it read really changed. If a computed value it reads recalculated to an equal result, the effect does not run.
- **Tests.** `flushEffects(scope)` runs the scope's pending effects synchronously. Errors thrown by those effects are thrown from `flushEffects`.

An effect goes through these states:

```mermaid
stateDiagram-v2
  [*] --> Registered: effect inside scope.run
  Registered --> Queued: scope.activate
  Queued --> Running: microtask or flushEffects
  Running --> Waiting: reads recorded
  Waiting --> Queued: a value it read changes
  Waiting --> Registered: scope.deactivate, cleanup runs
  Registered --> Queued: scope.activate again
  Waiting --> [*]: stop or scope.dispose, cleanup runs
  Registered --> [*]: stop or scope.dispose
```

## Effects in React

`useSignalEffect(fn)` from `@joinbud/react` runs an effect for as long as a component is mounted. It creates a scope after the component commits and disposes it on unmount. Without React, you do the same with a scope of your own:

::tabs React=signals-react-effect#component | Without React=signals-react-effect#scope

`useSignalEffect` restarts the effect when it receives a different function. An inline arrow function is a new function on every render, so the effect restarts each time the component renders. Define the function outside the component, or wrap it in `useCallback`, to keep the effect running across renders.

## Errors

When an effect throws, the other effects in the queue still run. The error then goes to the scope's `onError` option, if you passed one to `createReactiveScope`. Without `onError`, the error is reported without stopping anything: a browser raises the page's global `error` event, and a server logs it with `console.error`. Services created by an injector report to the injector's own [`onError`](../dependency-injection/lifecycle.md) when it has one. When you call `flushEffects`, errors are thrown from that call instead.

## How they relate to the other kinds

- Effects are the eager counterpart of [computed values](computed.md). A computed value waits to be read; an effect runs as soon as its scope's queue does.
- Effects may write signals, unlike computed values. A write from an effect queues the effects that read that signal. If effects keep triggering each other, the scope stops after 100 rounds and reports an error.
- `subscribe` on a signal is the low-level alternative. It runs synchronously and is not owned by a scope, so you must stop it yourself. See [writable signals](writable.md#subscribe-to-changes).

## Pitfalls

- **Async effects.** Only reads made before the first `await` are tracked, and `scope.run` does not carry over an `await`. Keep the effect synchronous: start async work inside it, and cancel it in the cleanup, for example with an `AbortController`. For loading data, use a [resource](../resources/index.md#resources).
- **Deriving state in an effect.** An effect that writes `b` whenever `a` changes leaves `b` stale until the microtask. Use a computed value or a [linked signal](linked.md).
- **Missing cleanup.** Timers, listeners and subscriptions started in an effect keep running after the effect stops unless the cleanup releases them.

## API reference

- [`effect`](/docs/api/delta/effect), [`watch`](/docs/api/delta/watch)
- [`untracked`](/docs/api/delta/untracked), [`flushEffects`](/docs/api/delta/flushEffects)
- [`WatchOptions`](/docs/api/delta/WatchOptions)
- [`useSignalEffect`](/docs/api/react/useSignalEffect)
