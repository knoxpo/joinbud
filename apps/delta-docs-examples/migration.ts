// docs/delta/migration.md: the same state with @joinbud/signals and with Delta.
import assert from 'node:assert/strict';
import {
  combine,
  computed,
  createReactiveScope,
  effect,
  flushEffects,
  signal,
} from '@joinbud/delta';

const count = signal(1);
const label = signal('a');
// combine's projection receives the tuple, as in @joinbud/signals.
const text = combine([count, label], ([n, value]) => value.repeat(n));
const doubled = computed(() => count() * 2);

// Methods are called on the signal: `count.set(2)`, not a detached `set`.
count.set(2);
assert.equal(text(), 'aa');
assert.equal(doubled(), 4);

// effect and watch need a scope to belong to.
const scope = createReactiveScope();
scope.activate();
const seen: number[] = [];
scope.run(() => effect(() => void seen.push(doubled())));
flushEffects(scope);
assert.deepEqual(seen, [4]);
scope.dispose();
