import { batch } from '@joinbud/delta';
import { h, hydrate, render } from 'preact';
import { App, calls, fail, items, renders } from './app.ts';

const container = document.getElementById('root') as HTMLElement;
const settle = () => new Promise<void>((done) => setTimeout(done, 20));
const fixture = {
  async mount() {
    render(h(App, null), container);
    await settle();
  },
  async hydrate(html: string) {
    container.innerHTML = html;
    hydrate(h(App, null), container);
    await settle();
    return container.innerHTML;
  },
  async unmount() {
    render(null, container);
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
  click: () => fixture.act(() => (document.getElementById('local') as HTMLElement).click()),
  key: (key: string) => void document.dispatchEvent(new KeyboardEvent('keydown', { key })),
  text: (selector: string) => document.querySelector(selector)?.textContent ?? null,
  calls: () => ({ predicate: calls.predicate, effect: [...calls.effect], keys: [...calls.keys] }),
};
(globalThis as unknown as { deltaPreact: typeof fixture }).deltaPreact = fixture;
export type Fixture = typeof fixture;
