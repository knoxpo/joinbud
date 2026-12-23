import { createInjector } from '@joinbud/di';
import {
  createMemoryLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
  type LocationAdapter,
} from '@joinbud/router';
import { useEffect, useRef, useState } from 'react';
import { Action, Badge, Columns, Panel, Switch } from '../kit';

interface View {
  entries: string[];
  index: number;
  page: string;
  log: string[];
}
const start: View = { entries: ['/'], index: 0, page: '/', log: [] };

/** A shop on an in-memory history that writes down what the navigation does with it. */
function createShop(show: (view: View) => void, hasDraft: () => boolean) {
  const memory = createMemoryLocation('/');
  let entries = ['/'];
  let log: string[] = [];
  memory.onPop((entry) => log.push(`The location reports a pop to ${entry.href}`));
  const location: LocationAdapter = {
    ...memory,
    push(href) {
      memory.push(href);
      entries = [...entries.slice(0, memory.current().index ?? 0), href];
      log.push(`The navigation adds the entry ${href}`);
    },
    go(delta) {
      log.push(`The navigation moves history by ${delta > 0 ? '+' : ''}${delta}`);
      memory.go(delta);
    },
  };
  const app = createInjector();
  const navigation = createNavigation(
    createRouteMatcher(
      defineRoutes([
        { id: 'home', path: '' },
        { id: 'product', path: 'products/desk-lamp' },
        {
          id: 'checkout',
          path: 'checkout',
          canDeactivate: [
            () => {
              log.push(`The leave guard of checkout returns ${!hasDraft()}`);
              return !hasDraft();
            },
          ],
        },
      ]),
      { rootId: 'shop' },
    ),
    { injector: app, location },
  );
  const ready = navigation.navigate('/', { history: 'replace' });
  const update = () =>
    show({
      entries,
      index: memory.current().index ?? 0,
      page: navigation.current()?.plan.href ?? '/',
      log,
    });
  /** Guards settle in microtasks here, so a macrotask later the navigation is done. */
  const settled = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    update();
  };
  return {
    async open(href: string) {
      await ready;
      log = [];
      await navigation.navigate(href);
      update();
    },
    async traverse(delta: number) {
      await ready;
      log = [];
      memory.go(delta);
      await settled();
    },
    dispose() {
      navigation.dispose();
      app.dispose();
    },
  };
}

export default function RoutingHistory() {
  const [draft, setDraft] = useState(false);
  const hasDraft = useRef(false);
  const [{ entries, index, page, log }, setView] = useState(start);
  const shop = useRef<ReturnType<typeof createShop>>(null);
  useEffect(() => {
    let live = true;
    const created = createShop(
      (next) => live && setView(next),
      () => hasDraft.current,
    );
    shop.current = created;
    return () => {
      live = false;
      created.dispose();
    };
  }, []);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <Action onClick={() => shop.current?.open('/products/desk-lamp')}>Open the product</Action>
        <Action onClick={() => shop.current?.open('/checkout')}>Open checkout</Action>
        <Action disabled={index === 0} onClick={() => shop.current?.traverse(-1)}>
          Back
        </Action>
        <Action disabled={index === entries.length - 1} onClick={() => shop.current?.traverse(1)}>
          Forward
        </Action>
      </div>
      <Panel tone={draft ? 'warn' : 'idle'}>
        <Switch
          label="Checkout has an unsaved draft"
          note="Its leave guard then refuses to leave"
          checked={draft}
          onChange={(next) => {
            setDraft(next);
            hasDraft.current = next;
          }}
        />
      </Panel>
      <Columns>
        <div className="grid content-start gap-2">
          <p className="text-xs text-fd-muted-foreground">History entries, oldest first</p>
          <ol className="grid gap-1.5">
            {entries.map((href, position) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: an entry is its position in history.
              <li key={position}>
                <Panel
                  title={<code>{href}</code>}
                  tone={position === index ? 'accent' : 'idle'}
                  aside={position === index && <Badge tone="accent">Current entry</Badge>}
                />
              </li>
            ))}
          </ol>
        </div>
        <div role="status" className="grid content-start gap-2">
          <p className="text-xs text-fd-muted-foreground">What happened</p>
          <Panel title={<>Page on screen: {page}</>}>
            {log.length > 0 && (
              <ol className="list-decimal ps-5 text-xs">
                {log.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ol>
            )}
          </Panel>
        </div>
      </Columns>
    </div>
  );
}
