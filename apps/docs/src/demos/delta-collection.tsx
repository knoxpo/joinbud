import { collection } from '@joinbud/delta/collections';
import { useDeltaRow, useDeltaValue } from '@joinbud/delta-react';
import { useState } from 'react';
import { Action, Badge, Choice, Columns, Panel, Result } from '../kit';

interface Line {
  id: number;
  department: string;
  quantity: number;
  active: boolean;
}
const departments = ['fabric', 'trim', 'thread'];

function createLines(size: number) {
  // Every call of a selector is counted, whoever makes it.
  let calls = 0;
  const called = <T,>(result: T) => {
    calls++;
    return result;
  };
  const isActive = (line: Line) => called(line.active);
  const department = (line: Line) => called(line.department);
  const quantity = (line: Line) => called(line.quantity);
  const counted = <T,>(work: () => T) => {
    calls = 0;
    const result = work();
    return { result, calls };
  };

  const lines = collection({
    key: (line: Line) => line.id,
    initial: Array.from({ length: size }, (_, index) => ({
      id: index + 1,
      department: departments[index % 3] as string,
      quantity: 1,
      active: true,
    })),
  });
  const totals = lines.filter(isActive).groupBy(department).sum(quantity);
  return {
    lines,
    totals,
    edit(id: number, changes: Partial<Line>) {
      const delta = counted(() => {
        lines.patch(id, changes);
        return totals.snapshot();
      });
      const scan = counted(() => {
        const sums = new Map<string, number>();
        for (const line of lines.snapshot()) {
          if (!isActive(line)) continue;
          const key = department(line);
          sums.set(key, (sums.get(key) ?? 0) + quantity(line));
        }
        return sums;
      });
      return {
        delta: delta.calls,
        scan: scan.calls,
        equal:
          delta.result.length === scan.result.size &&
          delta.result.every((group) => scan.result.get(group.key) === group.value),
      };
    },
  };
}
type Model = ReturnType<typeof createLines>;

function Row({ model, id, onEdit }: { model: Model; id: number; onEdit: Edit }) {
  const line = useDeltaRow(model.lines, id) as Line;
  return (
    <Panel
      title={`Line ${id}, ${line.department}`}
      note={`Quantity ${line.quantity}, ${line.active ? 'active' : 'not active'}`}
      dim={!line.active}
    >
      <div className="flex flex-wrap gap-2">
        <Action onClick={() => onEdit(id, { quantity: line.quantity + 1 })}>
          Add 1<span className="sr-only"> to line {id}</span>
        </Action>
        <Action onClick={() => onEdit(id, { active: !line.active })}>
          {line.active ? 'Deactivate' : 'Activate'}
          <span className="sr-only"> line {id}</span>
        </Action>
      </div>
    </Panel>
  );
}
type Edit = (id: number, changes: Partial<Line>) => void;

function Lines({ size }: { size: number }) {
  const [model] = useState(() => createLines(size));
  const totals = useDeltaValue(model.totals.snapshot);
  const [work, setWork] = useState<ReturnType<Model['edit']>>();
  return (
    <>
      <Columns count={3}>
        {[1, 2, 3].map((id) => (
          <Row
            key={id}
            model={model}
            id={id}
            onEdit={(line, changes) => setWork(model.edit(line, changes))}
          />
        ))}
      </Columns>
      <Panel
        title={
          <code className="wrap-anywhere text-xs">
            filter(active).groupBy(department).sum(quantity)
          </code>
        }
      >
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {totals.map((group) => (
            <li key={group.key}>
              {group.key}{' '}
              <strong className="tabular-nums">{group.value.toLocaleString('en')}</strong>
            </li>
          ))}
        </ul>
      </Panel>
      <Result
        title={work ? 'Function calls for that edit' : 'Edit a line to count the work'}
        aside={work?.equal && <Badge tone="on">Same totals both ways</Badge>}
      >
        {work && (
          <dl className="grid grid-cols-[1fr_auto] gap-1 text-sm">
            <dt>Collection views, on that line only</dt>
            <dd className="text-end font-semibold tabular-nums">{work.delta}</dd>
            <dt>Loop over every line</dt>
            <dd className="text-end font-semibold tabular-nums">
              {work.scan.toLocaleString('en')}
            </dd>
          </dl>
        )}
      </Result>
    </>
  );
}

export default function DeltaCollection() {
  const [size, setSize] = useState('1000');
  return (
    <div className="grid gap-3">
      <Choice
        label="Lines in the collection (the first three can be edited)"
        options={[
          ['10', '10'],
          ['1000', '1,000'],
          ['100000', '100,000'],
        ]}
        value={size}
        onChange={setSize}
      />
      <Lines key={size} size={Number(size)} />
    </div>
  );
}
