// Browser side of the sample shop, driven by fixture/run.ts through `window.featuresReact`.
import { hydrateFeatures } from '@joinbud/features/hydration';
import { StrictMode } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import {
  App,
  commits,
  createShop,
  definitions,
  environment,
  LatePage,
  prices,
  type Reader,
  Status,
} from './app.tsx';

const container = document.getElementById('root') as HTMLElement;
const settle = () => new Promise<void>((done) => setTimeout(done, 20));

const listeners = { first: 0, second: 0, hydrated: 0 };
type Name = keyof typeof listeners;

/** The same reader, with its open subscriptions counted. */
const counted = (name: Name, reader: Reader): Reader => ({
  ...reader,
  subscribe(key, listener) {
    const stop = reader.subscribe(key, listener);
    listeners[name]++;
    return () => {
      listeners[name]--;
      stop();
    };
  },
});

let root: Root;
let shops: { [K in 'first' | 'second']: ReturnType<typeof createShop> & { reader: Reader } };
let hydrated: ReturnType<typeof hydrateFeatures<typeof definitions.features>>;
let strict = false;

const fixture = {
  commits: () => ({ ...commits }),
  prices: () => prices.splice(0),
  listeners: () => ({ ...listeners }),
  html: () => container.innerHTML,
  title: () => document.title,
  async mount(mode: boolean) {
    strict = mode;
    const create = (name: Name) => {
      const shop = createShop();
      return { ...shop, reader: counted(name, shop.scope) };
    };
    shops = { first: create('first'), second: create('second') };
    root = createRoot(container);
    await fixture.show('first');
  },
  async show(name: keyof typeof shops) {
    const app = <App features={shops[name].reader} />;
    root.render(strict ? <StrictMode>{app}</StrictMode> : app);
    await settle();
  },
  async publish(name: keyof typeof shops, features: object) {
    shops[name].publish(features);
    await settle();
  },
  async unmount() {
    root.unmount();
    await settle();
  },
  /** Returns whether React kept the element that the server sent. */
  async hydrate(html: string, projection: string) {
    container.innerHTML = html;
    const button = container.querySelector('button');
    hydrated = hydrateFeatures(definitions, JSON.parse(projection), { environment });
    root = hydrateRoot(container, <App features={counted('hydrated', hydrated)} />);
    await settle();
    return button === container.querySelector('button');
  },
  async follow() {
    hydrated.follow(shops.first.scope);
    await settle();
  },
  /** Show another feature in the same component, then change that feature. */
  async switchKey() {
    const shop = createShop();
    root = createRoot(container);
    root.render(<Status features={shop.scope} name="chat" />);
    await settle();
    root.render(<Status features={shop.scope} name="region" />);
    await settle();
    shop.publish({ region: { assign: 'eu' } });
    await settle();
  },
  /** Deny the chat after the page has hydrated, but before its button has. */
  async hydrateLate(html: string, projection: string) {
    container.innerHTML = html;
    const features = hydrateFeatures(definitions, JSON.parse(projection), { environment });
    const ready = Promise.withResolvers<void>();
    root = hydrateRoot(container, <LatePage features={features} ready={ready.promise} />);
    await settle();
    const shop = createShop();
    shop.publish({ chat: { killSwitch: true } });
    features.follow(shop.scope);
    ready.resolve();
    await settle();
    return container.querySelector('button')?.disabled;
  },
};
export type Fixture = typeof fixture;
Object.assign(globalThis, { featuresReact: fixture });
