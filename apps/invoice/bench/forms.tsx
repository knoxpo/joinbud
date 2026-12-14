import { array, field, form, group, type NodeFor } from '@joinbud/forms';
import { useField } from '@joinbud/forms/react';
import { type ReactNode, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { type Cell, cell, check, setInput, useCell, type Variant } from './common';

const line = group({ quantity: field<string>() });
const structure = group({ lines: array(line) });
interface Invoice {
  lines: { quantity: string }[];
}
function validate(data: Invoice) {
  let sum = 0;
  for (const [index, row] of data.lines.entries()) {
    if (!/^[1-9]\d*$/.test(row.quantity))
      return {
        issues: [{ path: ['lines', index, 'quantity'], message: 'Positive integer required' }],
      };
    sum += Number(row.quantity);
  }
  return { value: sum };
}
function Input({
  index,
  value,
  write,
}: {
  index: number;
  value: string;
  write: (text: string) => void;
}) {
  return (
    <fieldset>
      <legend>Line {index + 1}</legend>
      <label>
        Quantity <input value={value} onChange={(e) => write(e.currentTarget.value)} />
      </label>
    </fieldset>
  );
}
function JoinRow({ index, node }: { index: number; node: NodeFor<typeof line> }) {
  const value = useField(node.fields.quantity);
  return <Input index={index} value={value.value} write={value.write} />;
}
function ReactRow({ index, state }: { index: number; state: Cell<string> }) {
  return <Input index={index} value={useCell(state)} write={state.write} />;
}
function Surface({
  submit,
  wait,
  children,
}: {
  submit: () => Promise<string>;
  wait: (pending: Promise<void>) => void;
  children: ReactNode;
}) {
  const [result, display] = useState('pending');
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        wait(
          submit().then((answer) => {
            flushSync(() => display(answer));
          }),
        );
      }}
    >
      <h1>Invoice</h1>
      {children}
      <button type="submit">Validate</button>
      <output>{result}</output>
    </form>
  );
}
export async function measureForms(host: HTMLElement, variant: Variant, size: number) {
  const started = performance.now(),
    data = {
      lines: Array.from({ length: size }, (_, index) => ({ quantity: String((index % 9) + 1) })),
    };
  let validations = 0;
  function counted(value: Invoice) {
    validations++;
    return validate(value);
  }
  const doc =
    variant === 'joinbud'
      ? form<typeof structure, number>({
          structure,
          initialValue: () => data,
          schema: {
            '~standard': {
              version: 1,
              vendor: 'shared-invoice-benchmark',
              validate(input) {
                return counted(input as Invoice);
              },
            },
          },
        })
      : undefined;
  const stores = doc ? [] : data.lines.map((row) => cell(row.quantity));
  const root = createRoot(host);
  let afterSubmit: Promise<void> = Promise.resolve();
  async function submit() {
    if (doc) {
      const result = await doc.validate();
      return result.status === 'valid' ? String(result.value) : result.status;
    }
    const result = counted({ lines: stores.map((store) => ({ quantity: store.read() })) });
    return result.issues ? 'invalid' : String(result.value);
  }
  const rows = data.lines.map((_, index) =>
    doc ? (
      <JoinRow key={String(index)} node={doc.fields.lines.at(index)} index={index} />
    ) : (
      <ReactRow key={String(index)} index={index} state={stores[index]} />
    ),
  );
  try {
    flushSync(() =>
      root.render(
        <Surface
          submit={submit}
          wait={(pending) => {
            afterSubmit = pending;
          }}
        >
          {rows}
        </Surface>,
      ),
    );
    const mountMs = performance.now() - started;
    const inputs = Array.from(host.querySelectorAll('input')),
      button = host.querySelector('button'),
      output = host.querySelector('output');
    check(inputs.length === size && button && output, 'Incomplete invoice DOM');
    const trace = performance.now(),
      last = size - 1;
    setInput(inputs[0], '12');
    setInput(inputs[last], '0');
    button.click();
    await afterSubmit;
    check(output.textContent === 'invalid', 'Invalid input passed');
    setInput(inputs[last], '14');
    button.click();
    await afterSubmit;
    const measured = performance.now() - trace;
    const values = inputs.map((input) => input.value),
      expected = data.lines.map((row, i) => (i === 0 ? '12' : i === last ? '14' : row.quantity));
    check(
      validations === 2 && values.every((v, i) => v === expected[i]),
      'Different validated input or number of checks',
    );
    const sum = expected.reduce((n, v) => n + Number(v), 0);
    check(output.textContent === String(sum), 'Incorrect invoice output');
    const dom = Array.from(host.querySelectorAll('*'), (e) => e.tagName).join(',');
    const unmount = performance.now();
    flushSync(() => root.unmount());
    doc?.dispose();
    return {
      mountMs,
      traceMs: measured,
      releaseMs: performance.now() - unmount,
      output: [sum, validations, values.join(','), dom].join('|'),
    };
  } catch (error) {
    root.unmount();
    doc?.dispose();
    throw error;
  }
}
