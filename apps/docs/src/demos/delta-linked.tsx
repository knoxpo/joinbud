import { linkedSignal, signal } from '@joinbud/delta';
import { useDeltaValue } from '@joinbud/delta-react';
import { useState } from 'react';
import { Badge, Choice, Columns, Panel } from '../kit';

const products = { shirt: ['S', 'M', 'L'], cap: ['M', 'L'], scarf: ['One size'] };
type Product = keyof typeof products;

function createChoice() {
  const product = signal<Product>('shirt');
  const linked = linkedSignal<string[], string>({
    source: () => products[product()],
    computation: (sizes, previous) =>
      previous && sizes.includes(previous.value) ? previous.value : (sizes[0] as string),
  });
  return { product, linked, plain: signal('S') };
}

export default function DeltaLinked() {
  const [{ product, linked, plain }] = useState(createChoice);
  const current = useDeltaValue(product);
  const sizes = products[current];
  const values = { linkedSignal: useDeltaValue(linked), signal: useDeltaValue(plain) };

  return (
    <div className="grid gap-3">
      <Choice
        label="Product, which decides the sizes"
        options={['shirt', 'cap', 'scarf']}
        value={current}
        onChange={(value) => product.set(value)}
      />
      <Choice
        label="Size, written to both signals below"
        options={sizes}
        value={values.linkedSignal}
        onChange={(size) => {
          linked.set(size);
          plain.set(size);
        }}
      />
      <div role="status">
        <Columns>
          {Object.entries(values).map(([name, value]) => {
            const offered = sizes.includes(value);
            return (
              <Panel
                key={name}
                title={
                  <>
                    <code>{name}</code> holds {value}
                  </>
                }
                tone={offered ? 'on' : 'off'}
                aside={
                  <Badge tone={offered ? 'on' : 'off'}>{offered ? 'Offered' : 'Not offered'}</Badge>
                }
              />
            );
          })}
        </Columns>
      </div>
    </div>
  );
}
