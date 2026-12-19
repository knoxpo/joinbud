import { useEffect, useState } from 'react';
import { localClient } from './local.ts';
import { fixtureReader } from './orders.ts';

type OrderResult = Awaited<ReturnType<(typeof localClient)['order']>>;

function describeOrder(result: OrderResult) {
  if (!result.ok) return `Error ${result.error.code}`;
  const { id, customer, totalCents, scopeUses } = result.value;
  const total = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(
    totalCents / 100,
  );
  return `Order ${id} · ${customer} · ${total} · Scope uses ${scopeUses}`;
}

export default function App() {
  const [status, setStatus] = useState('Loading typed order');
  useEffect(() => {
    const controller = new AbortController();
    void localClient
      .order({ id: 'JB-00042' }, { authorization: fixtureReader, signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setStatus(describeOrder(result));
      });
    return () => controller.abort();
  }, []);

  function lookup(id: string, authorization?: string) {
    setStatus('Looking up order');
    void localClient
      .order({ id }, { authorization })
      .then((result) => setStatus(describeOrder(result)));
  }

  function cancel() {
    const controller = new AbortController();
    setStatus('Looking up order');
    const pending = localClient.order(
      { id: 'JB-00043', waitMs: 10_000 },
      { authorization: fixtureReader, signal: controller.signal },
    );
    const timer = setTimeout(() => controller.abort(), 25);
    void pending.then((result) => {
      clearTimeout(timer);
      setStatus(describeOrder(result));
    });
  }

  function showNote() {
    void localClient.localNote({ id: 'JB-00042' }).then((result) => {
      setStatus(result.ok ? result.value.note : `Error ${result.error.code}`);
    });
  }

  return (
    <native-surface theme="light">
      <strong>Typed orders</strong>
      <native-split>
        <div>
          <span>Order lookup</span>
          <button type="button" onClick={() => lookup('JB-00043', fixtureReader)}>
            Load another order
          </button>
          <button type="button" onClick={() => lookup('JB-00042')}>
            Lookup without credentials
          </button>
          <button type="button" onClick={() => lookup('JB-00042', 'Bearer wrong-fixture-role')}>
            Lookup without permission
          </button>
          <button type="button" onClick={() => lookup('invalid', fixtureReader)}>
            Validate order ID
          </button>
          <button type="button" onClick={() => lookup('JB-99999', fixtureReader)}>
            Lookup missing order
          </button>
          <button type="button" onClick={cancel}>
            Cancel lookup
          </button>
        </div>
        <div>
          <span>Local result</span>
          <p>{status}</p>
          <button type="button" onClick={showNote}>
            Local note
          </button>
        </div>
      </native-split>
    </native-surface>
  );
}
