# ADR-14: Route instances, ownership, guard order, cancellation and POP restoration

- Status: Accepted
- PRD: §23.2 item 14, D-24, D-25, ROUTE-02, §5.2
- Detail: [navigation](../routing-navigation.md), [React routing](../routing-react.md)

## Context

Route-scoped services must follow route instances, not URLs. Guards and resolvers need a fixed order, cancellation, and a defined recovery when a browser back/forward navigation is denied.

## Decision

Implemented in `packages/router/src/navigation.ts` and `policy.ts`:

- `instanceKey` combines root ID, placement trail and consumed concrete segments. Changing a business parameter yields a new instance; retained ancestors keep their keys.
- Each instance owns a child injector under its matched parent. `retain(instanceKey, snapshot)` from a commit-phase hook leases it; render-time reads never activate.
- Order: `canMatch` during recognition; `canDeactivate` in reverse plan order; `canActivateChild` then `canActivate` parent before child; resolvers in declaration order after all guards, parents first. The full plan and data publish together.
- A new navigation aborts the older attempt via `abortSignal`. Late results cannot publish; uncommitted services are released.
- A denied POP between known entries restores the committed entry by lineage, index and key, and swallows the one restoration event. An unknown entry reports `history-recovery-required` and keeps the UI and drafts.

React binding: the PRD names `@joinbud/react/router` (dedicated export of the React package, router as optional peer). The binding lives in `packages/react/src/router.tsx`, exported as `@joinbud/react/router` with `@joinbud/router` as an optional peer. The former `@joinbud/router/react` export was removed, not aliased, so `@joinbud/router` has no React dependency.

## Alternatives considered

- Key services by URL: query-only changes would recreate services.
- Parallel guards: ordering and dependency lookup would be nondeterministic.
- Automatic retry after a denied POP: can loop and re-run guards.

## Consequences

Authorization is rechecked on retained matches, including query-only changes. Hosts must present their own recovery action for `history-recovery-required`.

## Evidence

- `bun test packages/router` (`navigation.test.ts`).
- `bun run test:routing`: denied back navigation, one leave check, unknown-entry recovery, invoice inspector open/close in Chrome. A-74 must be rerun after the export move.
