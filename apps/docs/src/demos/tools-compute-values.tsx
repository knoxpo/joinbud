import { type ComputeShape, callSync, isComputeError } from '@joinbud/compute';
import { useState } from 'react';
import { Badge, Choice, Panel, Result } from '../kit';

const values: Record<string, unknown> = {
  '300': 300,
  '-1': -1,
  '2.5': 2.5,
  '300n': 300n,
  "'300'": '300',
  null: null,
  '[1, 2]': [1, 2],
  'Float64Array [1, 2]': new Float64Array([1, 2]),
};
const types: [rust: string, shape: ComputeShape][] = [
  ['u8', 'u8'],
  ['i32', 'i32'],
  ['i64', 'i64'],
  ['f64', 'f64'],
  ['Option<f64>', ['option', 'f64']],
  ['String', 'string'],
  ['Vec<f64>', ['list', 'f64']],
  ['Buffer<f64>', ['buffer', 'f64']],
];

/** Why the runtime refuses the value, or `undefined` when it is accepted. */
function refusal(shape: ComputeShape, value: unknown) {
  try {
    callSync('docs#take', [[shape], 'bool', null], [value]);
  } catch (error) {
    // Without a Rust module, an accepted value gets as far as BACKEND_UNAVAILABLE.
    if (isComputeError(error) && error.code === 'INPUT_INVALID') return error.message;
  }
  return undefined;
}

export default function ToolsComputeValues() {
  const [text, setText] = useState('300');
  const checked = types.map(([rust, shape]) => ({ rust, why: refusal(shape, values[text]) }));
  const accepted = checked.filter(({ why }) => !why).map(({ rust }) => rust);

  return (
    <div className="grid gap-3">
      <Choice
        label="Value passed from TypeScript"
        options={Object.keys(values)}
        value={text}
        onChange={setText}
      />
      <Result
        title={
          accepted.length
            ? `${text} is accepted by ${accepted.join(', ')}`
            : `No parameter type below accepts ${text}`
        }
        tone={accepted.length ? 'on' : 'off'}
      >
        A refused call fails with INPUT_INVALID before any Rust runs.
      </Result>
      <ul className="grid gap-2 @lg:grid-cols-2">
        {checked.map(({ rust, why }) => (
          <li key={rust} className="grid">
            <Panel
              title={<code>{rust}</code>}
              tone={why ? 'off' : 'on'}
              note={why}
              aside={<Badge tone={why ? 'off' : 'on'}>{why ? 'Refused' : 'Accepted'}</Badge>}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
