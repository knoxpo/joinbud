# Atoms

An **atom** describes a piece of state without holding it. An **atom store** holds a value for each atom it is asked about. The same atoms can therefore serve many independent owners: one store per server request, per test, per open document or per tab.

Imported from `@joinbud/delta/atoms`. The examples are [Stores, atoms and resources](/docs/examples/delta-state).

## Why atoms

A signal created at the top of a module is a singleton: every request on a server and every test in a run shares it. To avoid that you would write a factory that creates the signals, and pass its result everywhere. Atoms are that factory, built in:

- Define the state once, at module level, as descriptions.
- Create an atom store for each owner.
- Each store creates its own signal for an atom the first time it is asked for it.

## The three descriptions

| Function                                                                         | Describes                                                        |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| [`atom(initial)`](/docs/api/delta/atoms/atom)                                    | A writable value. Each store's instance starts at `initial`      |
| [`atomDerive((get) => ...)`](/docs/api/delta/atoms/atomDerive)                   | A derived value. `get(atom)` reads other atoms of the same store |
| [`atomAction(({ get, set }, ...args) => ...)`](/docs/api/delta/atoms/atomAction) | A write to one or more atoms, run in one batch                   |

## Atom stores

[`createAtomStore(options?)`](/docs/api/delta/atoms/createAtomStore) creates a store:

| Member                 | Does                                                                                                                        |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `bind(atom)`           | The signal holding this store's instance: writable for an atom, read-only for a derived atom. The same signal on every call |
| `run(action, ...args)` | Runs an action against this store inside one batch and returns its result                                                   |

The instances are ordinary Delta signals on the shared graph, so a `computed`, an effect or a framework binding reads them like any other signal.

::example delta-state#atoms

## Releasing a store

Pass `scope` to release every instance when that scope is disposed. On a server, create a scope and an atom store per request:

::example delta-state#atoms-scope

## Call sequence

The same atom descriptions, used by two atom stores, such as two server requests:

```mermaid
sequenceDiagram
  participant M as module
  participant A as atom store A
  participant B as atom store B
  participant G as graph
  M->>M: atom, atomDerive and atomAction descriptions
  A->>G: bind(countAtom) creates A's signal
  B->>G: bind(countAtom) creates B's signal
  A->>G: run(reset, 9), one batch
  Note over B: B's instance is unchanged
  A->>G: scope disposed, A's instances released
```

## States

One atom's instance in one atom store:

```mermaid
stateDiagram-v2
  [*] --> Unbound: atom(initial) describes it
  Unbound --> Bound: store.bind creates the instance at initial
  Bound --> Bound: set, update or store.run(action)
  Bound --> Released: the store's scope is disposed
  Released --> [*]
```

## When to use atoms

- **Use atoms** when the same state is needed once per owner and you want to define it once: per-request state in server rendering, per-test state, per-document state in an editor.
- **Use signals** for state that genuinely exists once in the application.
- **Use a [store](stores.md)** for one structured object; an atom can hold a store's value too, but then each field is not separately reactive.
