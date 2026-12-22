# ADR-39: Feature integrations

- Status: Accepted (built and tested)
- Scope: `packages/features-{react,angular,vue,svelte,delta,joinbud,openfeature}`
- Source: JoinBud Features PRD 10
- Ledger: [Features ledger](../specification/features-ledger.md)
- Related: [ADR-35](ADR-35-features-standalone-engine.md), [ADR-38](ADR-38-features-delivery.md)

## Decision

**Adapters read, they do not decide.** Every adapter takes a `FeatureReader`: a scope of the engine, or features hydrated from a server. It subscribes and passes the decision on. The caller creates and disposes the reader, so no adapter holds global state and requests cannot mix.

**React shows the server's decision first.** The provider remembers the decisions of its first render and uses them for the server markup and for hydration. A part of the page that hydrates later first matches its markup and then renders the current decision. React does not repair attributes that differ, so a live value at that moment would leave a denied button enabled.

**Delta reads all signals of a reader together.** One notification refreshes every signal of that reader in one batch, so no computation sees half of a configuration change.

**Route guards use `canMatch`.** `featureGuard` keeps the code of a disabled route from being loaded. `canActivate` runs too late for that, because prefetching ignores it. The cost is that a guarded route is not prefetched while its feature is on either. A `feature` field on the route itself was rejected: the router ignores unknown fields, so a typing mistake would open the route.

**DI chooses once per injector.** `provideFeature` selects when the value is first created, and the value lives as long as the injector. A service does not change under the code that holds it.

**An OpenFeature denial is not an error.** The provider answers an unavailable feature with `DISABLED` and the safe default. With an error code, the SDK would return the default of the caller instead, which could be `true` for a feature that was switched off.

## Consequences

- A Svelte store reports one feature at a time. To combine features, read the reader inside `derived`.
- In a server render that throws, Angular and Svelte do not tell the adapter. Disposing the scope at the end of the request releases its subscriptions.
- An OpenFeature hook that throws makes the SDK return the caller's default. Callers should pass the safe value.
- Preferences and rollout assignments do not reach the engine through OpenFeature.
- React Server Components, React versions other than the installed 19.3.1, and Vue versions other than 3.5.48 are untested.

## Evidence

- Unit tests in each package. `scripts/features/browser.ts` runs the React, Angular, Vue and Svelte fixtures in Chrome: updates, a kill switch, two features that change together, release on unmount, and hydration.
- The React fixture is a sample shop that uses no other JoinBud package than the feature packages.
- Each package was reviewed by an agent that had not written it, and deliberate faults were put into copies of the source. The faults that no test noticed led to more tests, except an unmemoized React subscription, which costs time but gives the same output.
