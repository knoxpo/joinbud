import { useState } from 'react';
import { Badge, Choice, Output, Result } from '../kit';

/** Recorded from `joinbud-compiler`, which cannot run in a browser. */
const samples = {
  signals: {
    source: `import { computed, signal } from '@joinbud/delta';

export function Counter() {
  'use joinbud';
  const count = signal(0);
  const double = computed(() => count() * 2);
  return (
    <button onClick={() => count.set(count() + 1)}>
      {count()} doubled is {double()}
    </button>
  );
}`,
    output: `import { useRenderValue as __joinbud_useRenderValue, useSignal as __joinbud_useSignal } from '@joinbud/react';
import { useState as __joinbud_useState } from 'react';
import { computed, signal } from '@joinbud/delta';

export function Counter() {
  'use joinbud';
'use no memo';

  const count = __joinbud_useSignal(0);
  const double = __joinbud_useState(() => computed(() => count() * 2))[0];
  return __joinbud_useRenderValue(() => ((
    <button onClick={() => count.set(count() + 1)}>
      {count()} doubled is {double()}
    </button>
  )));
}`,
    note: 'signal became useSignal, computed is created once in useState, and the markup is wrapped in useRenderValue.',
  },
  service: {
    source: `import { inject } from '@joinbud/di';
import { Cart } from './cart';

export function CartTotal() {
  'use joinbud';
  const cart = inject(Cart);
  if (cart.items().length === 0) return <p>Empty</p>;
  return <p>{cart.total()}</p>;
}`,
    output: `import { useInject as __joinbud_useInject, useRenderValue as __joinbud_useRenderValue } from '@joinbud/react';
import { inject } from '@joinbud/di';
import { Cart } from './cart';

export function CartTotal() {
  'use joinbud';
'use no memo';

  const cart = __joinbud_useInject(Cart);
  return __joinbud_useRenderValue(() => {
if (cart.items().length === 0) return <p>Empty</p>;
  return <p>{cart.total()}</p>;
});
}`,
    note: 'inject became useInject. The early return moved into useRenderValue with the rest of the render.',
  },
  late: {
    source: `import { inject } from '@joinbud/di';
import { Cart } from './cart';

export function CartTotal({ open }) {
  'use joinbud';
  if (!open) return null;
  const cart = inject(Cart);
  return <p>{cart.total()}</p>;
}`,
    output: undefined,
    note: 'Hooks, injected services and local signal allocation require unconditional top-level bindings. Move the inject line above the if.',
  },
};

export default function ToolsCompile() {
  const [name, setName] = useState<keyof typeof samples>('signals');
  const { source, output, note } = samples[name];
  return (
    <div className="grid gap-3">
      <Choice
        label="Component"
        options={[
          ['signals', 'Local signals'],
          ['service', 'Service and early return'],
          ['late', 'Service after a return'],
        ]}
        value={name}
        onChange={setName}
      />
      <Output label="You write">{source}</Output>
      <Result
        title={output ? 'Compiled' : 'Refused with JB-REACT-001'}
        tone={output ? 'on' : 'off'}
        aside={
          <Badge tone={output ? 'on' : 'off'}>{output ? 'Build goes on' : 'Build stops'}</Badge>
        }
      >
        {note}
      </Result>
      {output && <Output label="React runs">{output}</Output>}
    </div>
  );
}
