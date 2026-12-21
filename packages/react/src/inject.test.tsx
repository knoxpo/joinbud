import { afterEach, expect, test } from 'bun:test';
import { service } from '@joinbud/di';
import { renderToString } from 'react-dom/server';
import { InjectionProvider, rootInjector, useInject, withProviders } from './index.tsx';

let id = 0;
// What @injectable({ providedIn: 'root' }) and @injectable() produce; the decorator is tested in @joinbud/di.
const Clock = service(() => ({ id: ++id }), { name: 'Clock', providedIn: 'root' });
const Cart = service(() => ({ items: [] as string[] }), { name: 'Cart' });

const browser = () => {
  (globalThis as { window?: unknown }).window = globalThis;
};
afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

function ShowClock() {
  return <b>{useInject(Clock).id}</b>;
}

test('root services need no InjectionProvider in the browser, and share one root', () => {
  browser();
  const first = renderToString(<ShowClock />);
  expect(renderToString(<ShowClock />)).toBe(first);
  expect(rootInjector().get(Clock).id).toBe(Number(/>(\d+)</.exec(first)?.[1]));
});

test('server rendering without a provider throws instead of sharing a root', () => {
  expect(() => renderToString(<ShowClock />)).toThrow(
    'needs an InjectionProvider during server rendering',
  );
});

function CartBadge() {
  return <i>{useInject(Cart).items.length}</i>;
}

test('a missing explicit service names the component that asked and how to fix it', () => {
  browser();
  expect(() =>
    renderToString(
      <InjectionProvider>
        <CartBadge />
      </InjectionProvider>,
    ),
  ).toThrow(
    "Missing provider: Cart, requested by <CartBadge>. To fix it, list it in the providers of this injector or an ancestor, or give it providedIn: 'root'.",
  );
});

const Badges = withProviders([Cart], function Badges(props: { label: string }) {
  return (
    <p>
      {props.label}
      <CartBadge />
      <CartBadge />
    </p>
  );
});

test('withProviders gives a component its own injector that children inherit', () => {
  expect(Badges.name).toBe('WithProviders');
  expect(renderToString(<Badges label="cart:" />)).toBe('<p>cart:<i>0</i><i>0</i></p>');
});
