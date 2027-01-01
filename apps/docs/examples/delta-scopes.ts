/** Own JoinBud Delta effects, watches and host listeners with a scope, flush them deterministically, observe failures and capture a render's reads. */
import assert from 'node:assert/strict';
import {
  captureReads,
  computed,
  createReactiveScope,
  effect,
  flushEffects,
  hostListener,
  observe,
  signal,
  watch,
} from '@joinbud/delta';

// #region scope
const quantity = signal(1);
const log: string[] = [];

// Effects and watches belong to the scope running when they are created.
const scope = createReactiveScope();
scope.run(() => {
  effect(() => {
    log.push(`effect ${quantity()}`);
    return () => log.push('cleanup'); // runs before the next run and on stop
  });
  watch(quantity, (next, previous) => void log.push(`watch ${previous} -> ${next}`));
});
scope.activate();
flushEffects(scope); // effects run on a microtask; tests flush them at once
// #endregion

// #region update
quantity.set(2);
flushEffects(scope);
scope.dispose(); // stops both and runs the last cleanup
// #endregion

// #region lifecycle
// A scope's life: created inactive, activated, possibly deactivated and reactivated, disposed.
const events: string[] = [];
const app = createReactiveScope({
  onError: (error) => events.push(`error ${(error as Error).message}`), // instead of console.error
});
// A child scope is disposed with its parent: one per screen, request or feature.
const screen = createReactiveScope({ parent: app });
screen.onActivate(() => {
  events.push('start polling'); // timers, sockets, listeners: started on activation
  return () => events.push('stop polling'); // and stopped on deactivation or dispose
});
screen.onDispose(() => events.push('released')); // final cleanup, once
screen.activate();
screen.deactivate(); // paused: active work stops, registrations stay
screen.activate(); // started again
app.dispose(); // disposes `screen` too
// #endregion

// #region watch-options
// `emitInitial` delivers the current value at once, with `undefined` as the previous one.
const page = signal(1);
const pages: string[] = [];
const viewer = createReactiveScope();
viewer.run(() =>
  watch(page, (next, previous) => void pages.push(`${previous} -> ${next}`), {
    emitInitial: true,
  }),
);
viewer.activate();
flushEffects(viewer);
page.set(2);
page.set(3); // one run per flush, with the latest value
flushEffects(viewer);
viewer.dispose();
// #endregion

// #region host
// Listeners start and stop with their scope. In a browser the target is usually 'window',
// 'document' or an element: hostListener('document', 'keydown', (event) => event.key).
const socket = signal<EventTarget | undefined>(undefined); // none yet
const heard: string[] = [];
const feed = createReactiveScope();
feed.run(() => {
  hostListener(socket, 'message', () => heard.push('message')); // follows the signal
  hostListener('window', 'resize', () => heard.push('resize')); // no window here: does nothing
});
feed.activate();
const connection = new EventTarget();
socket.set(connection);
flushEffects(feed);
connection.dispatchEvent(new Event('message'));
feed.dispose(); // stops listening
connection.dispatchEvent(new Event('message'));
// #endregion

// #region observe
// `observe` reports every change of state, a failure included; `subscribe` delivers values.
const divisor = signal(2);
const share = computed(() => {
  if (divisor() === 0) throw new Error('no divisor');
  return 10 / divisor();
});
let changes = 0;
const stop = observe(share, () => changes++);
divisor.set(0); // `share` now throws when read: observers are told
stop();
// #endregion

// #region capture
// A renderer evaluates once, then subscribes only if it keeps the result.
const price = signal(20);
const label = captureReads(() => `Total: ${price() * 2}`);
let stale = false;
const release = label.subscribe(() => {
  stale = !label.isCurrent();
});
price.set(25);
release();
// #endregion

assert.deepEqual(events, [
  'start polling',
  'stop polling',
  'start polling',
  'stop polling',
  'released',
]);
assert.deepEqual(heard, ['message']);
assert.deepEqual(pages, ['undefined -> 1', '1 -> 3']);
assert.deepEqual(log, ['effect 1', 'cleanup', 'effect 2', 'watch 1 -> 2', 'cleanup']);
assert.equal(changes, 1);
assert.throws(() => share(), /no divisor/);
assert.equal(label.value, 'Total: 40');
assert.equal(stale, true);
