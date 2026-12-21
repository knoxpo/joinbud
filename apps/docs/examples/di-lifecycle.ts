/** Start and stop a service's external work with its owner, and see the order of activation, deactivation and disposal. */
import assert from 'node:assert/strict';
import { createInjector, inject, injectable, onActivate, onDispose, serviceOf } from '@joinbud/di';
import { effect, signal } from '@joinbud/signals';

// The regions print what happens; CI collects the lines and checks their order below.
const printed: string[] = [];
console.log = (...parts: unknown[]) => {
  printed.push(parts.join(' '));
};
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// #region hooks
@injectable({ providedIn: 'root' })
function createPresence() {
  const online = signal(0);
  // Construction only allocates. Nothing below runs until the owner is active.
  onActivate(() => {
    const timer = setInterval(() => online.set(online() + 1), 30_000);
    console.log('presence: polling');
    return () => {
      clearInterval(timer);
      console.log('presence: paused');
    };
  });
  onDispose(() => console.log('presence: closed'));
  // A signal effect created here also waits for activation.
  effect(() => console.log(`presence: ${online()} online`));
  return { online };
}
const presence = serviceOf(createPresence);
// #endregion

// #region injector
@injectable({ providedIn: 'root' })
function createChat() {
  onActivate(() => {
    console.log('chat: connect');
    return () => console.log('chat: disconnect');
  });
  onDispose(() => console.log('chat: dispose'));
  return {};
}
const chat = serviceOf(createChat);

const app = createInjector(); // inactive
app.get(chat); // constructed and cached, nothing printed
app.activate(); // chat: connect
app.deactivate(); // chat: disconnect (the instance is kept)
app.activate(); // chat: connect (the same instance)
app.dispose(); // chat: disconnect, chat: dispose
// #endregion

// #region order
const logged = (name: string) => () => {
  onActivate(() => {
    console.log(`start ${name}`);
    return () => console.log(`stop ${name}`);
  });
  onDispose(() => console.log(`dispose ${name}`));
};
@injectable({ providedIn: 'root' })
function createHttp() {
  return logged('http')();
}
const http = serviceOf(createHttp);

@injectable()
function createCart() {
  return [inject(http), logged('cart')()];
}
const cart = serviceOf(createCart);

const shop = createInjector();
const checkout = shop.createChild({ providers: [cart] });
checkout.get(cart); // builds http (owned by shop), then cart (owned by checkout)
shop.activate(); // start http
checkout.activate(); // start cart
shop.dispose(); // children first: stop cart, dispose cart, then stop http, dispose http
// #endregion

// #region staged
@injectable({ providedIn: 'root' })
function createPrices() {
  onActivate(() => {
    console.log('prices: subscribe');
  });
  onDispose(() => console.log('prices: released'));
  return { total: 0 };
}
const prices = serviceOf(createPrices);

const store = createInjector();
store.activate();
const attempt = store.beginResolution();
attempt.get(prices); // a candidate: built, not published, not started
attempt.discard(); // prices: released (it never subscribed)

const next = store.beginResolution();
next.get(prices); // a fresh candidate
next.commit(); // published to its owner, which is active: prices: subscribe
// #endregion

// #region transient
let uploads = 0;
@injectable()
function createUpload() {
  const id = ++uploads;
  onDispose(() => console.log(`upload ${id}: cleaned up`));
  return { id };
}
const upload = serviceOf(createUpload);

const form = createInjector();
form.construct(upload).id; // 1
form.construct(upload).id; // 2: a fresh instance each call, owned by the form
form.dispose(); // upload 2: cleaned up, upload 1: cleaned up
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const lines = () => printed.splice(0);
assert.deepEqual(lines(), [
  'chat: connect',
  'chat: disconnect',
  'chat: connect',
  'chat: disconnect',
  'chat: dispose',
  'start http',
  'start cart',
  'stop cart',
  'dispose cart',
  'stop http',
  'dispose http',
  'prices: released',
  'prices: subscribe',
  'upload 2: cleaned up',
  'upload 1: cleaned up',
]);
store.dispose();
assert.deepEqual(lines(), ['prices: released']);

// Presence: nothing runs on construction; effects wait for activation and pause with it.
const room = createInjector();
const live = room.get(presence);
await flush();
assert.deepEqual(lines(), []);
room.activate();
await flush();
assert.deepEqual(lines(), ['presence: polling', 'presence: 0 online']);
room.deactivate();
live.online.set(5);
await flush();
assert.deepEqual(lines(), ['presence: paused']);
room.activate();
await flush();
assert.deepEqual(lines(), ['presence: polling', 'presence: 5 online']);
room.dispose();
assert.deepEqual(lines(), ['presence: paused', 'presence: closed']);

// An active owner starts newly committed services at once, dependencies first.
const started = createInjector();
started.activate();
const child = started.createChild({ providers: [cart] });
child.activate();
child.get(cart);
assert.deepEqual(lines(), ['start http', 'start cart']);
// Deactivating a child leaves its parent running.
child.deactivate();
assert.deepEqual(lines(), ['stop cart']);
started.dispose();
assert.deepEqual(lines(), ['dispose cart', 'stop http', 'dispose http']);
