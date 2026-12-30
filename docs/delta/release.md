# Releasing Delta

Delta's packages are released with every other package, at the shared version ([ADR-33 §5](../decisions/ADR-33-delta-integration-and-release.md)). The framework packages depend on `@joinbud/delta`, so a framework release always ships Delta.

## Before

- [x] Trademark: the owner dropped the clearance gate (ADR-33 §5). Use "JoinBud Delta" in public material, never "Delta" alone.
- [x] Version: the packages and the `delta-analysis` crate carry the shared version.
- [x] Integration: the framework runs on Delta; `@joinbud/signals` is private (ADR-33 §5).
- [x] `transaction` ships, marked experimental.
- [ ] `bun run test` passes, browser checks included (Chrome or `CHROME_PATH`).
- [ ] `bun scripts/delta/pack-smoke.ts` passes.
- [ ] `bun run bench:delta` and the two React benchmarks (`bun run --cwd packages/delta-react bench`, `bench:hydrate`) rerun on the release machine, then `bun benchmarks/delta/report.ts`; any gate regression is investigated, not hidden.
- [ ] `joinbud delta explain` runs clean on the example apps.

## Release

1. Add the entry below under `## Unreleased` in `CHANGELOG.md` (already done for the first release).
2. Follow [releasing.md](../releasing.md) from "Cut a release".

## Changelog entry

```md
### Delta

- New: `@joinbud/delta`, a reactive computation engine with no dependencies. Signals, `computed`, `batch`, `effect` and `watch` owned by explicit scopes, `linkedSignal`, `combine`, `mergeSignals`, `select` and `observe`. Subpaths: `/collections` (keyed collections whose `filter`, `map`, `sum`, `count`, `average`, `groupBy`, `distinct`, `min`, `max`, `sortBy`, `limit`, `join` and `leftJoin` are maintained one changed row at a time, with exact integer sums), `/store` (field handles), `/atoms`, `/resources`, `/devtools` (`inspect`, `trace`, `graph`, `whyUpdated`) and an experimental `/transaction`. See [Delta](https://joinbud.knoxpo.com/docs/delta/).
- New: `@joinbud/delta-react`, `@joinbud/delta-preact`, `@joinbud/delta-vue` and `@joinbud/delta-angular` read Delta signals and collection rows in each framework, render on the server without subscribing and hydrate. `fromAngularSignal` feeds Angular signals into Delta.
- New: `joinbud delta explain` reports collection operators created inside computeds, selectors that read signals, async computeds and writes inside computeds, and explains each computed's dependencies.
- Changed: `@joinbud/store`, `di`, `react`, `forms`, `resource`, `interop` and `compute` run on `@joinbud/delta`. Breaking: a destructured `set` (`const { set } = s`) throws; call `s.set(v)`. `effect` and `watch` need an owner scope. `@joinbud/signals` is no longer published; import from `@joinbud/delta`.
- New: `captureReads` in `@joinbud/delta`, the render-time read capture `@joinbud/react` uses.
- New: `hostListener` in `@joinbud/delta` listens for `window`, `document` or element events while a scope is active, and `useHostListener` in `@joinbud/delta-react` and `@joinbud/delta-preact` while a component is mounted.
```
