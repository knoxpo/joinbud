import { __jbDecorate, decoratorsOf, defineDecorator } from '@joinbud/decorators';
import { useState } from 'react';
import { Choice, Columns, Output, Range, Result, Switch } from '../kit';

type Total = (quantity: number) => number;

/** Decorate `total` as the plugin would, and call it once, noting everything that happens. */
function run(quantity: number, order: 'double' | 'shipping', closed: boolean) {
  const log: string[] = [];
  const wrap = (name: string, change: (total: number) => number) =>
    defineDecorator(name, (fn: Total, context) => {
      log.push(`decorate: ${name} wraps ${context.name}`);
      context.metadata[name] = true;
      return (n) => {
        const inner = fn(n);
        log.push(`call: ${name} turns ${inner} into ${change(inner)}`);
        return change(inner);
      };
    });
  const double = wrap('double', (total) => total * 2);
  const shipping = wrap('shipping', (total) => total + 5);
  // Returns without calling the function it was given.
  const free = defineDecorator('free', (_fn: Total, context) => {
    log.push(`decorate: free wraps ${context.name}`);
    return () => {
      log.push('call: free returns 0 and never calls the function below it');
      return 0;
    };
  });
  const total = __jbDecorate(
    (n: number) => {
      log.push(`call: total returns ${n * 10}`);
      return n * 10;
    },
    [...(closed ? [free] : []), ...(order === 'double' ? [double, shipping] : [shipping, double])],
    { kind: 'function', name: 'total', module: 'src/total.ts' },
  );
  return { result: total(quantity), decoration: decoratorsOf(total), log };
}

export default function ToolsDecorators() {
  const [quantity, setQuantity] = useState(3);
  const [order, setOrder] = useState<'double' | 'shipping'>('double');
  const [closed, setClosed] = useState(false);
  const { result, decoration, log } = run(quantity, order, closed);
  const source = [
    ...(decoration?.decorators ?? []).map((name) => `@${name}`),
    'function total(quantity: number) {',
    '  return quantity * 10;',
    '}',
  ].join('\n');

  return (
    <div className="grid gap-4">
      <Columns>
        <Choice
          label="Order in the source"
          options={[
            ['double', '@double first'],
            ['shipping', '@shipping first'],
          ]}
          value={order}
          onChange={setOrder}
        />
        <Range label="Quantity" value={quantity} min={1} max={9} onChange={setQuantity} />
      </Columns>
      <Switch
        label="Add @free on top"
        note="A decorator that does not call the function it replaces"
        checked={closed}
        onChange={setClosed}
      />
      <Columns>
        <Output label="Source">{source}</Output>
        <Output label="decoratorsOf(total)">{JSON.stringify(decoration, null, 2)}</Output>
      </Columns>
      <Output label="What ran, in order">{log.join('\n')}</Output>
      <Result title={`total(${quantity}) returns ${result}`} tone="on">
        The decorator closest to the function wraps it first, so the top one has the last word.
      </Result>
    </div>
  );
}
