import { batch, signal } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import { transaction } from '@joinbud/delta/transaction';
import { useDeltaValue } from '@joinbud/delta-react';
import { useEffect, useState } from 'react';
import { Action, Badge, Choice, Columns, Output, Panel, Result, Switch } from '../kit';

function createShop() {
  return {
    stock: signal(5),
    orders: collection({ key: (order: { id: number }) => order.id }),
  };
}

function Shop({ onRestart }: { onRestart: () => void }) {
  const [{ stock, orders }] = useState(createShop);
  const left = useDeltaValue(stock);
  const ordered = useDeltaValue(orders.size);
  const [mode, setMode] = useState<'transaction' | 'batch'>('transaction');
  const [fails, setFails] = useState(true);
  const [log, setLog] = useState<string[]>([]);
  useEffect(
    () =>
      stock.subscribe((value) => setLog((lines) => [...lines, `subscriber: stock is ${value}`])),
    [stock],
  );

  const place = () => {
    const say = (line: string) => setLog((lines) => [...lines, line]);
    setLog([]);
    try {
      (mode === 'batch' ? batch : transaction)(() => {
        stock.update((count) => count - 1);
        say(`callback: took 1, stock reads ${stock()}`);
        if (fails) throw new Error('Payment declined');
        orders.insert({ id: orders.size() + 1 });
        say('callback: order recorded');
      });
    } catch (error) {
      say(`caller: caught "${(error as Error).message}"`);
    }
  };
  const consistent = left + ordered === 5;

  return (
    <div className="grid gap-3">
      <Columns>
        <Choice
          label="Write with"
          options={['transaction', 'batch']}
          value={mode}
          onChange={setMode}
        />
        <Panel tone={fails ? 'warn' : 'idle'}>
          <Switch
            label="Payment fails"
            note="Throws after the stock was taken"
            checked={fails}
            onChange={setFails}
          />
        </Panel>
      </Columns>
      <div className="flex flex-wrap gap-2">
        <Action onClick={place} disabled={left === 0}>
          Place an order
        </Action>
        <Action onClick={onRestart}>Start again</Action>
      </div>
      <Result
        title={`${left} in stock, ${ordered} ${ordered === 1 ? 'order' : 'orders'}`}
        tone={consistent ? 'on' : 'off'}
        aside={
          <Badge tone={consistent ? 'on' : 'off'}>
            {consistent ? 'Consistent' : `${5 - left - ordered} taken without an order`}
          </Badge>
        }
      >
        The shop started with 5 in stock, so stock and orders must add up to 5.
      </Result>
      <Output label="What happened">{log.join('\n') || 'Nothing yet'}</Output>
    </div>
  );
}

export default function DeltaTransaction() {
  const [round, setRound] = useState(0);
  return <Shop key={round} onRestart={() => setRound(round + 1)} />;
}
