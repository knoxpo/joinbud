# Explicit React ownership

## Provider lifetime

An InjectionProvider supplies a stable injector through React context. Each mounted provider fixes its provider configuration and parent. A different provider configuration needs a new React key. A provider created during a render owns an inactive injector. Rendering can allocate pure values. Only a committed effect leases that owner and permits activation.

Each useInject resolution holds a draft through the render. At commit its effect publishes that draft to the actual provider owner. A lazy service in an already active ancestor follows the same rule. Merely reaching it in an abandoned descendant can never start its external work. Concurrent proposals for the same owner and token share their pure candidate while referenced. The parent must be able to release an uncommitted child without React running cleanup for that child.

Deactivation releases each active service's external work synchronously. The provider schedules final disposal at the next microtask and cancels it when the same mounted owner reacquires a lease. Verify the release/reacquire sequence using development React Strict Mode. Independent application or server owners have explicit disposal. Record support separately for any host behavior that can retain a hidden component across effect cleanup and later reactivate it.

## Signal reads

Resolving a service does not subscribe a component to signals it contains. The explicit signal hook reads a stable snapshot and subscribes through useSyncExternalStore. The initial server snapshot must be available to matching client hydration. The prototype exercises identical request inputs. The independently versioned delayed-hydration registry is a 1.6 obligation. Hold per-component signal identity for its committed lifetime. Derived values that depend on props must see committed props.

## Acceptance fixtures

1. In development Strict Mode, capture activation, deactivation and final disposal counts. Confirm replay is reversible and a permanent unmount releases the owner.
2. Suspend a descendant on its first lazy resolution in an active ancestor and navigate away before it commits. Inspect the service's activation and subscription counters.
3. Render independent application roots and sibling feature scopes. Update a leaf via an unobserving intermediate component. Verify the subscribed display and independent root.
4. Replace a provider with a new key. Exercise error and suspense boundaries, a changing prop and an update between render and subscription.
5. Render request-specific server HTML and hydrate it. Measure service access independently of leaf signal subscription.

The renderer's external-store contract requires a stable snapshot identity and a matching initial server snapshot. Strict Mode and Suspense exercise render and effect lifetimes that application code must tolerate. [React external stores](https://react.dev/reference/react/useSyncExternalStore) · [React Strict Mode](https://react.dev/reference/react/StrictMode) · [React Suspense](https://react.dev/reference/react/Suspense)
