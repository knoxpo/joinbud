// Browser side of the fixture, driven by run.ts through `window.deltaAngular`.
// The JIT compiler must load before any Angular package that ships partially compiled code.
import '@angular/compiler';
import 'zone.js';
import {
  type ApplicationRef,
  ErrorHandler,
  provideZoneChangeDetection,
  provideZonelessChangeDetection,
} from '@angular/core';
import { bootstrapApplication, provideClientHydration } from '@angular/platform-browser';
import { App, batch, calls, fail, items } from './app.ts';

const errors: string[] = [];
const console_ = console.error.bind(console);
console.error = (...args: unknown[]) => {
  errors.push(args.map(String).join(' '));
  console_(...args);
};
let app: ApplicationRef | undefined;
let mutations = 0;
const settle = () => new Promise<void>((done) => setTimeout(done, 30));
const providers = (zoneless: boolean) => [
  zoneless ? provideZonelessChangeDetection() : provideZoneChangeDetection(),
  {
    provide: ErrorHandler,
    useValue: { handleError: (error: unknown) => errors.push(String(error)) },
  },
];

const fixture = {
  async start(zoneless: boolean) {
    const host = document.createElement('app-root');
    document.body.append(host);
    app = await bootstrapApplication(App, { providers: providers(zoneless) });
    await settle();
    new MutationObserver((records) => {
      mutations += records.length;
    }).observe(host, { subtree: true, childList: true, characterData: true });
  },
  // Insert server-rendered markup and its transfer-state script, then hydrate it.
  async hydrate(markup: string) {
    document.body.insertAdjacentHTML('afterbegin', markup);
    const before = document.querySelector('#total');
    app = await bootstrapApplication(App, {
      providers: [...providers(true), provideClientHydration()],
    });
    await settle();
    return {
      reused: before !== null && before === document.querySelector('#total'),
      hydrated: document.querySelector('app-root')?.hasAttribute('ngh') ?? false,
    };
  },
  async stop() {
    app?.destroy();
    app = undefined;
    document.querySelector('app-root')?.remove();
    document.querySelector('#ng-state')?.remove();
    await settle();
  },
  async act(change: () => void) {
    mutations = 0;
    change();
    await settle();
    return mutations;
  },
  patch: (id: number, quantity: number) => fixture.act(() => items.patch(id, { quantity })),
  patchMany: (ids: number[], quantity: number) =>
    fixture.act(() =>
      batch(() => {
        for (const id of ids) items.patch(id, { quantity });
      }),
    ),
  setFail: (value: boolean) => fixture.act(() => fail.set(value)),
  click: (selector: string) =>
    fixture.act(() => (document.querySelector(selector) as HTMLElement).click()),
  text: (selector: string) => document.querySelector(selector)?.textContent ?? null,
  calls: () => ({ ...calls }),
  errors: () => errors.splice(0),
};
(globalThis as unknown as { deltaAngular: typeof fixture }).deltaAngular = fixture;
export type Fixture = typeof fixture;
