/** Write a decorator for plain functions and read back what it recorded. */
import assert from 'node:assert/strict';
import { __jbDecorate, decoratorsOf, defineDecorator } from '@joinbud/decorators';

// #region define
// A decorator receives the function and a context. Return a replacement, or nothing to keep it.
const logged = defineDecorator('logged', (fn: (n: number) => number, context) => {
  context.metadata.logged = true;
  return (n: number) => {
    console.log(`${context.name}(${n})`);
    return fn(n);
  };
});

// Decorators that take arguments are factories that return one.
const times = (factor: number) =>
  defineDecorator('times', (fn: (n: number) => number) => (n: number) => fn(n) * factor);
// #endregion define

// #region apply
// The Vite or Bun plugin turns this into `__jbDecorate(function inc…, [logged, times(10)], meta)`.
// Decorators apply last first, as in TC39: times(10) wraps inc, then logged wraps that.
@logged
@times(10)
export function inc(n: number) {
  return n + 1;
}
// #endregion apply

assert.equal(inc(1), 20);
const decoration = decoratorsOf(inc);
// What the plugin emits, called by hand, behaves the same.
const byHand = __jbDecorate((n: number) => n + 1, [logged, times(10)], {
  kind: 'function',
  name: 'byHand',
  module: 'src/math.ts',
});
assert.equal(byHand(1), 20);
assert.deepEqual(decoration?.decorators, ['logged', 'times']);
assert.equal(decoration?.metadata.logged, true);
