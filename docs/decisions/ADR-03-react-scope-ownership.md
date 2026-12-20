# ADR-03: React tentative and committed scope ownership

- Status: Accepted
- PRD: §23.2 item 3, D-07, D-11, R-02
- Detail: [DI guide](../di.md), [React ownership guide](../react-ownership.md)

## Context

React can render, replay (Strict Mode) or abandon work without running cleanup. Services must not start external work from a render that never commits, and no module-global "current injector" may survive an `await` or a render.

## Decision

- `packages/di/src`: resolution collects candidates without starting them. Before commit a binding holds only a weak reference to the candidate. Commit publishes dependencies before dependants. `onActivate` holds external work, `onDispose` final cleanup. Each factory group owns an initially inactive reactive scope.
- `packages/react/src/index.tsx`: `InjectionProvider` creates an inactive injector during render. Only a committed effect leases the owner and allows activation. `useInject` holds a draft through render and publishes it at commit. Deactivation is synchronous; final disposal is scheduled for the next microtask and cancelled if the same mounted owner reacquires a lease (Strict Mode replay).
- Resolving a service does not subscribe a component. Signal reads use `useSyncExternalStore` with a stable snapshot and a matching server snapshot. Prop-dependent derived values see committed props.

## Alternatives considered

- Activate services during render: leaks work from abandoned and replayed renders.
- A module-global current injector: forbidden by the PRD; unsafe across `await` and concurrent roots.
- Activate on first `useEffect` without drafts: concurrent consumers of one owner could build duplicate instances.

## Consequences

A provider configuration change needs a new React key. Hosts that can hide a subtree across effect cleanup and later revive it need separate evidence.

## Evidence

- `bun test packages/di` (`injector.test.ts`): lookup, overrides, transactional resolution, disposal.
- `bun run test:react` (`scripts/react-browser.ts`, `apps/ownership`): Strict Mode replay, abandoned first resolution, keyed owner replacement, independent roots in Chrome.
