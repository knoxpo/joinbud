import { useSignalValue } from '@joinbud/react';
import { action } from '@joinbud/resource';
import { store } from '@joinbud/store';
import { useEffect, useRef, useState } from 'react';
import { Action, Badge, Columns, Panel, Result, Switch } from '../kit';
import { wait } from './data-wait';

const products = ['Lamp', 'Desk', 'Chair'];

function createWishlist() {
  const wishlist = store({ items: [] as readonly string[], saved: [] as readonly string[] });
  const save = action(
    async ({ item, refuse }: { item: string; refuse: boolean }, { abortSignal }) => {
      await wait(2000, abortSignal as AbortSignal);
      if (refuse) throw new Error(`${item} was refused`);
    },
  );
  return {
    state: wishlist.state,
    async add(item: string, refuse: boolean, abortSignal: AbortSignal) {
      wishlist.patch((state) => ({ items: [...state.items, item] }));
      try {
        await save({ item, refuse }, { abortSignal });
        wishlist.patch((state) => ({ saved: [...state.saved, item] }));
      } catch (error) {
        // Undo only this change, so that items added in the meantime stay.
        wishlist.patch((state) => ({ items: state.items.filter((other) => other !== item) }));
        throw error;
      }
    },
  };
}

export default function DataOptimistic() {
  const [wishlist] = useState(createWishlist);
  const { items, saved } = useSignalValue(wishlist.state);
  const [refuse, setRefuse] = useState(false);
  const [message, setMessage] = useState('Add a product');
  const owner = useRef(new AbortController());
  useEffect(() => {
    owner.current = new AbortController();
    return () => owner.current.abort();
  }, []);

  async function add(item: string) {
    setMessage(`${item} is on screen, the server has not answered`);
    try {
      await wishlist.add(item, refuse, owner.current.signal);
      setMessage(`${item} is saved`);
    } catch (error) {
      setMessage(`${(error as Error).message}, so only that change was undone`);
    }
  }

  return (
    <div className="grid gap-3">
      <Panel tone={refuse ? 'off' : 'idle'}>
        <Switch
          label="Server refuses new writes"
          note="It answers after 2 seconds"
          checked={refuse}
          onChange={setRefuse}
        />
      </Panel>
      <div className="flex flex-wrap gap-2">
        {products.map((item) => (
          <Action key={item} disabled={items.includes(item)} onClick={() => add(item)}>
            Add {item}
          </Action>
        ))}
      </div>
      <Columns>
        <List title="On screen" note="The store" items={items} saved={saved} />
        <List title="On the server" note="Writes it has accepted" items={saved} saved={saved} />
      </Columns>
      <Result title={message} />
    </div>
  );
}

function List({
  title,
  note,
  items,
  saved,
}: {
  title: string;
  note: string;
  items: readonly string[];
  saved: readonly string[];
}) {
  return (
    <Panel title={title} note={note}>
      <ul className="grid min-h-20 content-start gap-1 text-sm">
        {items.map((item) => (
          <li key={item} className="flex justify-between">
            {item}
            {saved.includes(item) ? (
              <Badge tone="on">saved</Badge>
            ) : (
              <Badge tone="warn">pending</Badge>
            )}
          </li>
        ))}
        {!items.length && <li className="text-fd-muted-foreground">Empty</li>}
      </ul>
    </Panel>
  );
}
