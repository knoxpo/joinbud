import { flushSync, mount, unmount } from 'svelte';
import { fromStore, writable } from 'svelte/store';
import App from './App.svelte';
import { setup } from './features.ts';

const { reader, count, choose, deny } = setup();
const current = writable(reader);
const props = fromStore(current);
const target = document.getElementById('root') as HTMLElement;
let app: ReturnType<typeof mount> | undefined;
const act = (change: () => void) => {
  change();
  flushSync();
  return { text: target.textContent, active: count.active };
};
const fixture = {
  mount: () =>
    act(() => {
      app = mount(App, {
        target,
        props: {
          get reader() {
            return props.current;
          },
        },
      });
    }),
  choose: (value: 'classic' | 'modern') => act(() => choose(value)),
  deny: () => act(deny),
  swap: () => act(() => current.set(setup().reader)),
  async unmount() {
    if (app) await unmount(app);
    return act(() => {});
  },
};
(globalThis as unknown as { featuresSvelte: typeof fixture }).featuresSvelte = fixture;
export type Fixture = typeof fixture;
