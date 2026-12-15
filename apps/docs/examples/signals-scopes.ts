/** Own a live price panel's timers and effects with a reactive scope, and capture render reads. */
import assert from 'node:assert/strict';
import { captureSignalReads, createReactiveScope, effect, signal } from '@joinbud/signals';

// #region create
const price = signal(100);
const panel = createReactiveScope({
  // Errors thrown by this scope's effects arrive here instead of going unhandled.
  onError: (error) => console.error('Price panel failed', error),
});

// Work that runs while the panel is active. The returned cleanup runs on
// deactivate and dispose. A timer stands in for a price feed.
panel.onActivate(() => {
  const timer = setInterval(() => price.update((value) => value + 1), 1000);
  return () => clearInterval(timer);
});

// Runs once, when the panel is disposed.
panel.onDispose(() => console.log('Price panel closed'));
// #endregion

// #region run
const ticker: string[] = [];

// Effects and watches belong to the scope that is running when they are created.
panel.run(() => {
  effect(() => {
    ticker.push(`Price: ${price()}`);
  });
});
// #endregion

// #region states
panel.activate(); // start: onActivate work runs, effects are scheduled
panel.deactivate(); // pause: cleanups run, registrations are kept
panel.activate(); // start again, fresh
panel.dispose(); // stop for good: cleanups, then onDispose callbacks
// #endregion

// #region capture
const currency = signal('EUR');

// Run a calculation and record which signals it read, without subscribing yet.
const reads = captureSignalReads(() => `${currency()} ${price()}`);
console.log(reads.value); // "EUR 100"

// Subscribe later, for example once a renderer has committed the result.
const release = reads.subscribe(() => {
  if (!reads.isCurrent()) console.log('Stale: calculate again');
});
release();
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.deepEqual(ticker, []); // effects run on a microtask; the panel closed first
assert.equal(reads.value, 'EUR 100');
assert.throws(() => panel.activate(), /disposed/);

const events: string[] = [];
const scope = createReactiveScope();
scope.onActivate(() => {
  events.push('start');
  return () => events.push('stop');
});
scope.onDispose(() => events.push('first registered'));
scope.onDispose(() => events.push('second registered'));
scope.activate();
scope.activate(); // already active: no effect
scope.deactivate();
scope.activate();
scope.dispose();
assert.deepEqual(events, [
  'start',
  'stop',
  'start',
  'stop',
  'second registered',
  'first registered',
]);

const capture = captureSignalReads(() => `${currency()} ${price()}`);
let notified = 0;
const off = capture.subscribe(() => notified++);
assert.equal(capture.isCurrent(), true);
currency.set('GBP');
assert.equal(capture.isCurrent(), false);
assert.equal(notified, 1);
off();
currency.set('USD');
assert.equal(notified, 1);
