# Releasing Delta

Delta's packages are `private` and are skipped by `scripts/release.ts` and the docs site until the owner approves a release ([ADR-33](../decisions/ADR-33-delta-integration-and-release.md)).

## Before

- [ ] Owner decisions in ADR-33 §2: publish, names, trademark, integration path, `transaction` status.
- [ ] `bun run test` passes, browser checks included (Chrome or `CHROME_PATH`).
- [ ] `bun scripts/delta/pack-smoke.ts` passes.
- [ ] `bun run bench:delta` and the two React benchmarks (`bun run --cwd packages/delta-react bench`, `bench:hydrate`) rerun on the release machine, then `bun benchmarks/delta/report.ts`; any gate regression is investigated, not hidden.
- [ ] `joinbud delta explain` runs clean on the example apps.

## Release

1. Remove `"private": true` from `packages/delta`, `delta-react`, `delta-angular`, `delta-preact` and `delta-vue`. `scripts/release.ts check` then requires them to carry the shared version: run `bun scripts/release.ts version <next>`.
2. Move the guides into the docs site: `docs/delta/*.md` into `apps/docs/content/docs/delta/`, add a "Delta" module to `apps/docs/content/docs/meta.json`, and move `apps/delta-docs-examples/*.ts` into `apps/docs/examples` so `examples:check` covers them.
3. Add the entry below under `## Unreleased` in `CHANGELOG.md`.
4. Follow [releasing.md](../releasing.md) from "Cut a release".

## Changelog entry

```md
### Delta

- New: `@joinbud/delta`, a reactive computation engine with no dependencies. Signals, `computed`, `batch`, `effect` and `watch` owned by explicit scopes, `linkedSignal`, `combine`, `mergeSignals`, `select` and `observe`. Subpaths: `/collections` (keyed collections whose `filter`, `map`, `sum`, `count`, `average`, `groupBy`, `distinct`, `min`, `max`, `sortBy`, `limit`, `join` and `leftJoin` are maintained one changed row at a time, with exact integer sums), `/store` (field handles), `/atoms`, `/resources`, `/devtools` (`inspect`, `trace`, `graph`, `whyUpdated`) and an experimental `/transaction`. See [Delta](https://joinbud.knoxpo.com/docs/delta/).
- New: `@joinbud/delta-react`, `@joinbud/delta-preact`, `@joinbud/delta-vue` and `@joinbud/delta-angular` read Delta signals and collection rows in each framework, render on the server without subscribing and hydrate. `fromAngularSignal` feeds Angular signals into Delta.
- New: `joinbud delta explain` reports collection operators created inside computeds, selectors that read signals, async computeds and writes inside computeds, and explains each computed's dependencies.
```
