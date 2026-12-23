import { computed, signal } from '@joinbud/delta';
import { graph, label, type UpdateReason, whyUpdated } from '@joinbud/delta/devtools';
import { useDeltaValue } from '@joinbud/delta-react';
import { useEffect, useState } from 'react';
import { Action, Badge, Output, Result, Switch } from '../kit';

function createInvoice() {
  const price = label(signal(100), 'price');
  const quantity = label(signal(2), 'quantity');
  const member = label(signal(false), 'member');
  const discount = label(signal(10), 'discount');
  const subtotal = label(
    computed(() => price() * quantity()),
    'subtotal',
  );
  const total = label(
    computed(() => (member() ? subtotal() - discount() : subtotal())),
    'total',
  );
  return { price, quantity, member, discount, total };
}

export default function DeltaWhy() {
  const [{ price, quantity, member, discount, total }] = useState(createInvoice);
  const amount = useDeltaValue(total);
  const isMember = useDeltaValue(member);
  const [wrote, setWrote] = useState<string>();
  const [reason, setReason] = useState<UpdateReason>();
  useEffect(() => whyUpdated(total, setReason), [total]);

  const act = (name: string, write: () => void) => {
    setReason(undefined);
    setWrote(name);
    write();
  };
  const edges = graph([total])
    .filter((node) => node.kind === 'computed')
    .map((node) => `${node.id} reads ${node.dependencies.join(', ')}`);

  return (
    <div className="grid gap-3">
      <Output label="The computed value">
        {'total = member()\n  ? subtotal() - discount()\n  : subtotal()'}
      </Output>
      <Switch
        label="member"
        checked={isMember}
        onChange={(value) => act('member', () => member.set(value))}
      />
      <div className="flex flex-wrap gap-2">
        <Action onClick={() => act('price', () => price.update((value) => value + 10))}>
          Raise price
        </Action>
        <Action onClick={() => act('quantity', () => quantity.update((value) => value + 1))}>
          Raise quantity
        </Action>
        <Action onClick={() => act('discount', () => discount.update((value) => value + 5))}>
          Raise discount
        </Action>
      </div>
      <Result
        title={`total is ${amount}`}
        tone={reason ? 'on' : 'idle'}
        aside={
          wrote && <Badge tone={reason ? 'on' : 'idle'}>{reason ? 'Updated' : 'Not updated'}</Badge>
        }
      >
        {!wrote
          ? 'Change an input to ask why total updated.'
          : reason
            ? `whyUpdated reports: ${reason.changed.join(', ')}`
            : `Wrote ${wrote}. total does not depend on it now, so whyUpdated was not called.`}
      </Result>
      <Output label="graph([total]), computed values only">{edges.join('\n')}</Output>
    </div>
  );
}
