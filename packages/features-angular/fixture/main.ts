// Browser side of the fixture, driven by run.ts through `window.featuresAngular`.
// The JIT compiler must load before any Angular package that ships partially compiled code.
import '@angular/compiler';
import 'zone.js';
import {
  type ApplicationRef,
  provideZoneChangeDetection,
  provideZonelessChangeDetection,
} from '@angular/core';
import { bootstrapApplication, provideClientHydration } from '@angular/platform-browser';
import type { FeaturePolicy } from '@joinbud/features';
import { type HydratedFeatures, hydrateFeatures } from '@joinbud/features/hydration';
import { App } from './app.ts';
import { manifest, provideFeatures, setup } from './features.ts';

const settle = () => new Promise<void>((done) => setTimeout(done, 30));
const text = (part: string) => document.querySelector(`[data-part="${part}"]`)?.textContent;
const themes = () => `${text('app.header')}/${text('app.footer')}`;
const changeDetection = (zoneless: boolean) =>
  zoneless ? provideZonelessChangeDetection() : provideZoneChangeDetection();
const { reader, publish, live } = setup();
let app: ApplicationRef;
let hydrated: HydratedFeatures<typeof manifest.features>;
let seen: string[] = [];
new MutationObserver(() => seen.push(themes())).observe(document.body, {
  subtree: true,
  childList: true,
  characterData: true,
});

const fixture = {
  async start(zoneless: boolean) {
    document.body.append(document.createElement('app-root'));
    app = await bootstrapApplication(App, {
      providers: [changeDetection(zoneless), provideFeatures(() => reader)],
    });
    await settle();
  },
  // Insert server-rendered markup and its transfer-state script, then hydrate it.
  async hydrate(zoneless: boolean, markup: string, projection: unknown) {
    document.body.insertAdjacentHTML('afterbegin', markup);
    const nodes = () => [...document.querySelectorAll('app-root *')];
    const before = nodes();
    const errors: string[] = [];
    const { error, warn } = console;
    console.error = console.warn = (...args: unknown[]) => void errors.push(args.join(' '));
    hydrated = hydrateFeatures(manifest, projection, { environment: 'test' });
    app = await bootstrapApplication(App, {
      providers: [
        changeDetection(zoneless),
        provideClientHydration(),
        provideFeatures(() => hydrated),
      ],
    });
    await settle();
    Object.assign(console, { error, warn });
    const after = nodes();
    const kept = before.length === after.length && before.every((node, i) => node === after[i]);
    // This page loads zone.js for both modes, which Angular remarks on when zoneless.
    return { kept, errors: errors.filter((message) => !message.startsWith('NG0914')) };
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
  stop() {
    app.destroy();
    document.querySelector('app-root')?.remove();
    document.querySelector('#ng-state')?.remove();
  },
  themes,
  exporting: () => document.querySelector('#export') !== null,
  live,
};
(globalThis as unknown as { featuresAngular: typeof fixture }).featuresAngular = fixture;
export type Fixture = typeof fixture;
