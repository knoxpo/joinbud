import { array, type FormNode, field, form, group } from '@joinbud/forms';
import { useField, useTextInput } from '@joinbud/forms/react';
import { useSignalValue } from '@joinbud/react';
import { useState } from 'react';
import { Action, Badge, Panel, Result } from '../kit';

const createInvoice = () =>
  form({
    structure: group({ lines: array(group({ sku: field<string>(), note: field<string>() })) }),
    initialValue: () => ({
      lines: [
        { sku: 'desk', note: 'Oak' },
        { sku: 'chair', note: 'Grey' },
        { sku: 'lamp', note: 'Brass' },
      ],
    }),
  });
/** What the server returns: another order, no lamp, one new line. */
const fromServer = [
  { sku: 'shelf', note: 'White' },
  { sku: 'chair', note: 'Grey' },
  { sku: 'desk', note: 'Oak' },
];

function Note({ node, label }: { node: FormNode<string>; label: string }) {
  return (
    <input
      aria-label={label}
      className="w-full rounded-md border bg-fd-background px-2.5 py-1.5 font-mono text-sm"
      {...useTextInput(useField(node))}
    />
  );
}
function Touched({ node }: { node: FormNode<unknown> }) {
  return useSignalValue(node.touched) ? (
    <Badge tone="info">touched</Badge>
  ) : (
    <Badge>untouched</Badge>
  );
}

export default function DataFormRows() {
  const [{ fields }] = useState(createInvoice);
  const { lines } = fields;
  const rows = useSignalValue(lines.controls);
  const [last, setLast] = useState<{ call: string; kept: number; created: number }>();

  function run(call: string, change: () => void) {
    const before = new Set(lines.controls.peek());
    change();
    const after = lines.controls.peek();
    const kept = after.filter((row) => before.has(row)).length;
    setLast({ call, kept, created: after.length - kept });
  }

  return (
    <div className="grid gap-3">
      <ol className="grid gap-2">
        {rows.map((row, index) => (
          <li key={row.id}>
            <Panel
              title={`${index}: ${row.fields.sku.value.peek()}`}
              aside={
                <span className="flex flex-wrap gap-1">
                  <Badge tone="accent">node {row.id.split('-').at(-1)}</Badge>
                  <Touched node={row} />
                </span>
              }
            >
              <Note node={row.fields.note} label={`Note for ${row.fields.sku.value.peek()}`} />
            </Panel>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Action onClick={() => run('move(last, 0)', () => lines.move(rows.length - 1, 0))}>
          Move the last row up
        </Action>
        <Action onClick={() => run('setValue(value())', () => lines.setValue(lines.value.peek()))}>
          Write the same list
        </Action>
        <Action
          onClick={() =>
            run('reconcile(values, { key })', () =>
              lines.reconcile(fromServer, { key: (line) => line.sku }),
            )
          }
        >
          Merge server data
        </Action>
      </div>
      <Result
        title={last ? <code>{last.call}</code> : 'Leave a note field, then change the list'}
        tone={!last ? 'idle' : last.kept ? 'on' : 'warn'}
      >
        {last
          ? `${last.kept} nodes kept, ${last.created} new.`
          : 'A row is touched once you leave its field.'}
      </Result>
    </div>
  );
}
