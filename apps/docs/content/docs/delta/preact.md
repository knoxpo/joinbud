# Preact

`@joinbud/delta-preact` has the same hooks as [the React binding](react.md): `useDeltaValue`, `useDeltaRow`, `useDeltaSignal`, `useDeltaScope`, `useDeltaEffect` and `useHostListener`. It uses Preact's own hooks and does not depend on Preact Signals:

::example delta-preact#preact

A Delta signal and a Preact Signals signal are different graphs: reading one inside the other's computation is not tracked.
