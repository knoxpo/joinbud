import { useSignalValue } from '@joinbud/react';
import { store } from '@joinbud/store';
import { useEffect, useState } from 'react';
import { Action, Badge, Output, Panel } from '../kit';

function createCart() {
  const cart = store({
    lines: [{ sku: 'DESK-01', quantity: 1 }] as readonly { sku: string; quantity: number }[],
    coupon: null as string | null,
  });
  return {
    cart,
    readers: {
      'state()': cart.state,
      'select(item count)': cart.select(({ lines }) =>
        lines.reduce((sum, line) => sum + line.quantity, 0),
      ),
      'select(coupon)': cart.select(({ coupon }) => coupon),
      'select(array of SKUs)': cart.select(({ lines }) => lines.map((line) => line.sku)),
    },
  };
}

export default function DataStoreFlow() {
  const [{ cart, readers }] = useState(createCart);
  const state = useSignalValue(cart.state);
  const [last, setLast] = useState<{ call: string; notified: Record<string, number> }>();

  useEffect(() => {
    const stops = Object.entries(readers).map(([name, reader]) =>
      reader.subscribe(() =>
        setLast(
          (now) =>
            now && {
              ...now,
              notified: { ...now.notified, [name]: (now.notified[name] ?? 0) + 1 },
            },
        ),
      ),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, [readers]);

  function run(call: string, change: () => void) {
    setLast({ call, notified: {} });
    change();
  }
  const addDesk = () =>
    cart.patch(({ lines }) => ({
      lines: lines.map((line) => ({ ...line, quantity: line.quantity + 1 })),
    }));
  const toggleCoupon = () =>
    cart.patch(({ coupon }) => ({ coupon: coupon === 'SPRING' ? null : 'SPRING' }));

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <Action onClick={() => run('Patch the quantity', addDesk)}>Patch the quantity</Action>
        <Action onClick={() => run('Patch the coupon', toggleCoupon)}>Patch the coupon</Action>
        <Action
          onClick={() =>
            run('Patch the same coupon', () => cart.patch({ coupon: cart.state.peek().coupon }))
          }
        >
          Patch the same coupon
        </Action>
        <Action
          onClick={() =>
            run('Patch both', () => {
              addDesk();
              toggleCoupon();
            })
          }
        >
          Patch both
        </Action>
        <Action
          onClick={() =>
            run('Patch both in action()', () =>
              cart.action(() => {
                addDesk();
                toggleCoupon();
              }),
            )
          }
        >
          Patch both in action()
        </Action>
      </div>
      <Output label="Current snapshot">{JSON.stringify(state)}</Output>
      <div role="status" className="grid gap-2">
        <p className="text-sm font-medium">
          {last ? `Notified by "${last.call}"` : 'Subscribers, none notified yet'}
        </p>
        {Object.keys(readers).map((name) => {
          const times = last?.notified[name] ?? 0;
          return (
            <Panel
              key={name}
              title={<code>{name}</code>}
              tone={times ? 'info' : 'idle'}
              aside={
                <Badge tone={times ? 'info' : 'idle'}>
                  {times === 0
                    ? 'not notified'
                    : times === 1
                      ? 'notified once'
                      : `notified ${times} times`}
                </Badge>
              }
            />
          );
        })}
      </div>
    </div>
  );
}
