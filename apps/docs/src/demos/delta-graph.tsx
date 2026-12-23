import { computed, signal } from '@joinbud/delta';
import { useState } from 'react';
import { Arrow, Badge, Choice, Columns, Panel, Result, Switch } from '../kit';

const formulas = {
  goods: 'quantity × 100',
  shipping: 'quantity < 3 ? 50 : 0',
  total: 'goods + shipping',
  notice: "shipping ? 'Add more to ship free' : 'Free shipping'",
};
type Name = keyof typeof formulas;

function createGraph() {
  const runs: Partial<Record<Name, number>> = {};
  const results: Partial<Record<Name, string | number>> = {};
  const same = new Set<Name>();
  const counted = <T extends string | number>(name: Name, fn: () => T) =>
    computed(() => {
      const result = fn();
      runs[name] = (runs[name] ?? 0) + 1;
      if (results[name] === result) same.add(name);
      results[name] = result;
      return result;
    });

  const quantity = signal(2);
  const goods = counted('goods', () => quantity() * 100);
  const shipping = counted('shipping', () => (quantity() < 3 ? 50 : 0));
  const total = counted('total', () => goods() + shipping());
  const notice = counted('notice', () => (shipping() ? 'Add more to ship free' : 'Free shipping'));
  const read = () => {
    total();
    notice();
  };
  read();
  return {
    quantity,
    /** Do one thing and report only what ran because of it. */
    act(write: () => void, reading: boolean) {
      for (const name of Object.keys(formulas) as Name[]) delete runs[name];
      same.clear();
      write();
      if (reading) read();
      return { runs: { ...runs }, results: { ...results }, same: new Set(same) };
    },
  };
}

export default function DeltaGraph() {
  const [graph] = useState(createGraph);
  const [reading, setReading] = useState(true);
  const [seen, setSeen] = useState(() => graph.act(() => {}, false));
  const [unread, setUnread] = useState(false);
  const count = Object.values(seen.runs).reduce((sum, runs) => sum + runs, 0);

  const node = (name: Name) => {
    const runs = seen.runs[name];
    return (
      <Panel
        title={<code>{name}</code>}
        note={<code>{formulas[name]}</code>}
        tone={runs ? (seen.same.has(name) ? 'info' : 'on') : 'idle'}
        aside={
          <Badge tone={runs ? (seen.same.has(name) ? 'info' : 'on') : 'idle'}>
            {runs ? `Ran ${runs}×${seen.same.has(name) ? ', equal result' : ''}` : 'Did not run'}
          </Badge>
        }
      >
        <p className="text-sm font-semibold">
          {seen.results[name]}
          {unread && <span className="font-normal text-fd-muted-foreground"> (last computed)</span>}
        </p>
      </Panel>
    );
  };

  return (
    <div className="grid gap-3">
      <Panel tone="accent">
        <Choice
          label="quantity, a signal"
          options={['1', '2', '3', '4', '5']}
          value={String(graph.quantity.peek())}
          onChange={(value) => {
            setSeen(graph.act(() => graph.quantity.set(Number(value)), reading));
            setUnread(!reading);
          }}
        />
        <Switch
          label="Read total and notice after each write"
          checked={reading}
          onChange={(next) => {
            setReading(next);
            setSeen(graph.act(() => {}, next));
            if (next) setUnread(false);
          }}
        />
      </Panel>
      <Arrow />
      <Columns>
        {node('goods')}
        {node('shipping')}
      </Columns>
      <Arrow />
      <Columns>
        {node('total')}
        {node('notice')}
      </Columns>
      <Result title={`The last action ran ${count} of 4 functions`} tone={count ? 'on' : 'idle'}>
        {unread
          ? 'The write only marked them. Turn reading back on to bring them up to date.'
          : 'Go from 3 to 4: shipping stays 0, so notice, which reads only shipping, does not run.'}
      </Result>
    </div>
  );
}
