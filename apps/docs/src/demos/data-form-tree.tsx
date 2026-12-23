import { array, type FormNode, field, form, group, validateWith } from '@joinbud/forms';
import { useField, useNumberInput, useTextInput } from '@joinbud/forms/react';
import { useRenderValue, useSignalValue } from '@joinbud/react';
import { type ReactNode, useEffect, useState } from 'react';
import { Action, Badge, Columns, Panel, Switch } from '../kit';

const quantity = validateWith(field<number | null>(), {
  '~standard': {
    version: 1,
    vendor: 'docs',
    validate: (value) =>
      Number(value) >= 1
        ? { value: value as number }
        : { issues: [{ message: 'Order at least one' }] },
  },
});
const createOrder = () =>
  form({
    structure: group({
      customer: field<string>(),
      lines: array(group({ product: field<string>(), quantity })),
    }),
    initialValue: () => ({
      customer: 'Northwind Traders',
      lines: [
        { product: 'Desk', quantity: 1 },
        { product: 'Chair', quantity: 2 },
      ],
    }),
    mode: 'change',
  });

/** One node of the tree, with the state it reports. */
function Node({
  node,
  name,
  children,
}: {
  node: FormNode<unknown>;
  name: string;
  children: ReactNode;
}) {
  const { status, flags } = useRenderValue(() => ({
    status: node.status(),
    flags: (['dirty', 'modified', 'touched'] as const).filter((flag) => node[flag]()),
  }));
  return (
    <Panel
      title={<code>{name}</code>}
      tone={status === 'invalid' ? 'off' : flags.length ? 'info' : 'idle'}
      dim={status === 'disabled'}
      // One line whatever the state, so that no field moves while the reader types.
      note={flags.join(', ') || 'not dirty, modified or touched'}
      aside={
        <Badge tone={status === 'valid' ? 'on' : status === 'invalid' ? 'off' : 'idle'}>
          {status}
        </Badge>
      }
    >
      {children}
    </Panel>
  );
}

const inputClass =
  'w-full rounded-md border bg-fd-background px-2.5 py-1.5 font-mono text-sm disabled:opacity-50';

function TextNode({ node, name }: { node: FormNode<string>; name: string }) {
  return (
    <Node node={node} name={name}>
      <input aria-label={name} className={inputClass} {...useTextInput(useField(node))} />
    </Node>
  );
}
function NumberNode({ node, name }: { node: FormNode<number | null>; name: string }) {
  const [error] = useSignalValue(node.errors);
  return (
    <Node node={node} name={name}>
      <input aria-label={name} className={inputClass} {...useNumberInput(useField(node))} />
      <p className="min-h-4 text-xs">{error && `errors: ${error.message}`}</p>
    </Node>
  );
}

export default function DataFormTree() {
  const [order] = useState(createOrder);
  const { customer, lines } = order.fields;
  const rows = useSignalValue(lines.controls);
  const disabled = useSignalValue(lines.disabled);
  useEffect(() => {
    order.activate();
    return () => order.deactivate();
  }, [order]);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Switch
          label="Disable lines"
          checked={disabled}
          onChange={(value) => lines.setDisabled(value)}
        />
        <Action onClick={() => order.reset()}>Reset the form</Action>
      </div>
      <Node node={order} name="order">
        <TextNode node={customer} name="customer" />
        <Node node={lines} name="lines">
          {rows.map((row, index) => (
            <Node key={row.id} node={row} name={`lines[${index}]`}>
              <Columns>
                <TextNode node={row.fields.product} name="product" />
                <NumberNode node={row.fields.quantity} name="quantity" />
              </Columns>
            </Node>
          ))}
        </Node>
      </Node>
    </div>
  );
}
