import { batch, signal } from '@joinbud/delta';
import { service } from '@joinbud/di';
import { InjectionProvider, useInject, useRenderValue, useSignalValue } from '@joinbud/react';
import type { ReactNode } from 'react';
import { Action, Badge, Panel } from '../kit';

const Cart = service(() => ({ quantity: signal(1), price: signal(10), change: signal(0) }), {
  name: 'Cart',
  providedIn: 'root',
});

/** Which change the component around it was last rendered for, read without subscribing. */
function Reader({ code, children }: { code: string; children: ReactNode }) {
  const change = useInject(Cart).change.peek();
  return (
    <Panel
      title={<code className="break-words">{code}</code>}
      aside={<Badge tone="info">{change ? `Rendered at change ${change}` : 'First render'}</Badge>}
    >
      <p className="text-sm">{children}</p>
    </Panel>
  );
}

function Quantity() {
  const quantity = useSignalValue(useInject(Cart).quantity);
  return <Reader code="useSignalValue(cart.quantity)">Shows quantity {quantity}</Reader>;
}

function Total() {
  const cart = useInject(Cart);
  const total = useRenderValue(() => cart.quantity() * cart.price());
  return (
    <Reader code="useRenderValue(() => cart.quantity() * cart.price())">Shows total {total}</Reader>
  );
}

function Unsubscribed() {
  const cart = useInject(Cart);
  return <Reader code="cart.quantity()">Shows quantity {cart.quantity()}</Reader>;
}

function Controls() {
  const { quantity, price, change } = useInject(Cart);
  const act = (source: typeof quantity) =>
    batch(() => {
      change.update((n) => n + 1);
      source.update((n) => n + 1);
    });
  return (
    <Panel
      title="Signals in the cart service"
      tone="accent"
      note={`quantity ${useSignalValue(quantity)}, price ${useSignalValue(price)}`}
      aside={<Badge tone="accent">Change {useSignalValue(change)}</Badge>}
    >
      <div className="flex flex-wrap gap-2">
        <Action onClick={() => act(quantity)}>Raise quantity</Action>
        <Action onClick={() => act(price)}>Raise price</Action>
      </div>
    </Panel>
  );
}

/** The provider is this demo's root, so the cart ends with the demo. */
export default function FrameworkRenders() {
  return (
    <InjectionProvider>
      <div className="grid gap-3">
        <Controls />
        <Quantity />
        <Total />
        <Unsubscribed />
      </div>
    </InjectionProvider>
  );
}
