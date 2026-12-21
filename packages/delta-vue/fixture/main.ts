import { batch } from '@joinbud/delta';
import { type App as VueApp, createApp, createSSRApp, nextTick } from 'vue';
import { App, calls, fail, items, renders } from './app.ts';

const container = document.getElementById('root') as HTMLElement;
const settle = async () => {
  await nextTick();
  await new Promise<void>((done) => setTimeout(done, 20));
};
const warnings: string[] = [];
let app: VueApp | undefined;
const fixture = {
  async mount() {
    app = createApp(App);
    app.mount(container);
    await settle();
  },
  async hydrate(html: string) {
    container.innerHTML = html;
    app = createSSRApp(App);
    app.config.warnHandler = (message) => void warnings.push(message);
    app.mount(container);
    await settle();
    return { html: container.innerHTML, warnings: warnings.filter((w) => w.includes('ydration')) };
  },
  async unmount() {
    app?.unmount();
    app = undefined;
    container.innerHTML = '';
    await settle();
  },
  async act(change: () => void) {
    renders.clear();
    change();
    await settle();
    return Object.fromEntries(renders);
  },
  patch: (id: number, quantity: number) => fixture.act(() => items.patch(id, { quantity })),
  patchMany: (ids: number[], quantity: number) =>
    fixture.act(() =>
      batch(() => {
        for (const id of ids) items.patch(id, { quantity });
      }),
    ),
  setFail: (value: boolean) => fixture.act(() => fail.set(value)),
  text: (selector: string) => document.querySelector(selector)?.textContent ?? null,
  calls: () => ({ ...calls }),
};
(globalThis as unknown as { deltaVue: typeof fixture }).deltaVue = fixture;
export type Fixture = typeof fixture;
