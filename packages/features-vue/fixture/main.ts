// Browser side of the fixture, driven by run.ts through `window.featuresVue`.
import type { FeaturePolicy } from '@joinbud/features';
import { type HydratedFeatures, hydrateFeatures } from '@joinbud/features/hydration';
import { createApp, createSSRApp, type App as VueApp } from 'vue';
import { App } from './app.ts';
import { manifest, setup } from './features.ts';

const container = document.getElementById('root') as HTMLElement;
const settle = () => new Promise<void>((done) => setTimeout(done, 20));
const text = (part: string) => document.querySelector(`[data-part="${part}"]`)?.textContent;
const themes = () => `${text('app.header')}/${text('app.footer')}`;
const { reader, publish, live } = setup();
let app: VueApp;
let hydrated: HydratedFeatures<typeof manifest.features>;
let seen: string[] = [];
new MutationObserver(() => seen.push(themes())).observe(container, {
  subtree: true,
  childList: true,
  characterData: true,
});

const fixture = {
  async mount() {
    app = createApp(App, { reader });
    app.mount(container);
    await settle();
  },
  async hydrate(html: string, projection: unknown) {
    container.innerHTML = html;
    const before = container.firstElementChild;
    const warnings: string[] = [];
    hydrated = hydrateFeatures(manifest, projection, { environment: 'test' });
    app = createSSRApp(App, { reader: hydrated });
    app.config.warnHandler = (message) => void warnings.push(message);
    app.mount(container);
    await settle();
    return { html: container.innerHTML, kept: before === container.firstElementChild, warnings };
  },
  /** Publish policies, and return what was rendered on the way. */
  async publish(features: { [key: string]: FeaturePolicy }) {
    seen = [];
    publish(features);
    await settle();
    return seen;
  },
  async update(projection: unknown) {
    hydrated.update(projection);
    await settle();
  },
  unmount: () => app.unmount(),
  themes,
  exporting: () => document.querySelector('#export') !== null,
  live,
};
(globalThis as unknown as { featuresVue: typeof fixture }).featuresVue = fixture;
export type Fixture = typeof fixture;
