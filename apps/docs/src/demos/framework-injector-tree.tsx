import { createInjector, service } from '@joinbud/di';
import { useState } from 'react';
import { Arrow, Badge, Choice, Panel, Result, Switch } from '../kit';

const levels = [
  { id: 'root', name: 'Root', theme: 'light' },
  { id: 'page', name: 'Page', theme: 'dark' },
  { id: 'dialog', name: 'Dialog', theme: 'contrast' },
] as const;
type Level = (typeof levels)[number]['id'];
type Lookup = 'default' | 'self' | 'skipSelf';

function lookUp(provides: Record<Level, boolean>, bound: boolean, from: Level, lookup: Lookup) {
  const Theme = service(() => 'system', { name: 'Theme', providedIn: bound ? 'root' : null });
  const providers = (level: number) =>
    provides[levels[level].id] ? [{ provide: Theme, useValue: levels[level].theme }] : [];
  const root = createInjector({ providers: providers(0) });
  const page = root.createChild({ providers: providers(1) });
  const dialog = page.createChild({ providers: providers(2) });
  try {
    return { value: { root, page, dialog }[from].get(Theme, { [lookup]: true }) };
  } catch (error) {
    return { error: (error as Error).message };
  } finally {
    root.dispose();
  }
}

export default function FrameworkInjectorTree() {
  const [provides, setProvides] = useState({ root: true, page: true, dialog: false });
  const [bound, setBound] = useState(false);
  const [from, setFrom] = useState<Level>('dialog');
  const [lookup, setLookup] = useState<Lookup>('default');
  const { value, error } = lookUp(provides, bound, from, lookup);

  const start = levels.findIndex((level) => level.id === from);
  // The service's own factory makes 'system', and only the root binds it.
  const owner = value === 'system' ? 0 : levels.findIndex((level) => level.theme === value);
  const first = lookup === 'skipSelf' ? start - 1 : start;
  const end = lookup === 'self' ? start : Math.max(owner, 0);
  const role = (index: number) =>
    index === owner
      ? 'Owns the value'
      : index <= first && index >= end
        ? 'Nothing here'
        : index === start
          ? 'Skipped'
          : 'Not searched';

  return (
    <div className="grid gap-3">
      <Choice
        label="Ask for Theme from"
        options={[
          ['root', 'Root'],
          ['page', 'Page'],
          ['dialog', 'Dialog'],
        ]}
        value={from}
        onChange={setFrom}
      />
      <Choice
        label="Lookup option"
        options={[
          ['default', 'None'],
          ['self', 'self: true'],
          ['skipSelf', 'skipSelf: true'],
        ]}
        value={lookup}
        onChange={setLookup}
      />
      <Switch
        label="Theme is providedIn: 'root'"
        note="Its own factory returns 'system'"
        checked={bound}
        onChange={setBound}
      />
      <ol>
        {levels.map(({ id, name, theme }, index) => (
          <li key={id}>
            {index > 0 && <Arrow>↑ parent injector</Arrow>}
            <Panel
              title={index === start ? `${name}, asked here` : name}
              tone={index === owner ? 'on' : 'idle'}
              dim={role(index) === 'Not searched'}
              aside={<Badge tone={index === owner ? 'on' : 'idle'}>{role(index)}</Badge>}
            >
              <Switch
                label={`Provide '${theme}' in the ${id}`}
                checked={provides[id]}
                onChange={(on) => setProvides({ ...provides, [id]: on })}
              />
            </Panel>
          </li>
        ))}
      </ol>
      <Result
        title={error ? 'The lookup throws' : `Theme is '${value}'`}
        tone={error ? 'off' : 'on'}
      >
        {error}
      </Result>
    </div>
  );
}
