/** Render a scoped counter on the server without starting client subscriptions. */
import assert from 'node:assert/strict';
import { service } from '@joinbud/di';
import {
  InjectionProvider,
  type InjectionProviderProps,
  useInject,
  useSignal,
  useSignalEffect,
  useSignalValue,
} from '@joinbud/react';
import { signal } from '@joinbud/signals';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

const count = service(() => signal(3), { name: 'Docs counter', providedIn: null });
let starts = 0;
function Display() {
  const state = useInject(count);
  const unit = useSignal('items');
  const total = useSignalValue(state);
  const label = useSignalValue(unit);
  useSignalEffect(() => {
    starts++;
  });
  return createElement('output', null, `${total} ${label}`);
}
const props: InjectionProviderProps = { providers: [count], children: createElement(Display) };
assert.equal(renderToString(createElement(InjectionProvider, props)), '<output>3 items</output>');
assert.equal(starts, 0);
