# ADR-41: Build-time exclusion of feature implementations

- Status: Accepted (built and tested)
- Scope: `packages/features/src/build.ts`
- Source: JoinBud Features PRD 14
- Ledger: [Features ledger](../specification/features-ledger.md)
- Related: [ADR-35](ADR-35-features-standalone-engine.md)

## Decision

**The bundler's own `define` does the work.** `staticDefines` turns fixed values into constants such as `__FEATURE__.app.home`. The bundler folds the comparison in front of an `import()` and drops the chunk. There is no compiler package and no source transform of our own.

**One form is supported.** The comparison stands directly in front of the `import()`. Other forms can keep a chunk without an error, for example a comparison inside an imported function.

**A leftover constant fails the build.** The Vite plugin checks every emitted script. `checkStaticOutput` does the same for other bundlers. A kept chunk with a replaced constant cannot be found this way.

**The engine gets the same values.** A fixed value outranks policy and preferences, but not a denial. Otherwise a kill switch would stop working in builds that fix a feature. The `unavailable` implementation must therefore always ship.

**Only Boolean and variant features can be fixed**, because only they select implementations. A key that another key continues is refused, because its constant would replace the beginning of the other.

## Consequences

- Runtime policy that assigns an excluded value has no effect. `staticConflicts` lists such policy.
- A client that follows a server's decisions needs a server whose engine has the same values.
- Vite's development server replaces the constants but does not check for leftovers.

## Evidence

- `tests/features-build.test.ts` builds with Vite and Bun, minified and not, and looks for the excluded module in every emitted file. It covers workers, source maps and a plugin that adds code later.
- An independent check tried 13 deliberate faults. Each made at least one test fail.
