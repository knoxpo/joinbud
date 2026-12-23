import { store } from '@joinbud/delta/store';
import { useEffect, useState } from 'react';
import { Action, Badge, Columns, Output, Panel } from '../kit';

function createSettings() {
  const settings = store({ theme: 'light', address: { city: 'Pune', type: 'home' } });
  return {
    settings,
    readers: {
      "field('theme')": settings.field('theme'),
      "field('address', 'city')": settings.field('address', 'city'),
      "field('address', 'type')": settings.field('address', 'type'),
      snapshot: settings.snapshot,
    },
  };
}

export default function DeltaStore() {
  const [{ settings, readers }] = useState(createSettings);
  const [told, setTold] = useState<string[]>([]);
  const [action, setAction] = useState('');
  const [sameAddress, setSameAddress] = useState(true);
  useEffect(() => {
    const stops = Object.entries(readers).map(([name, reader]) =>
      reader.subscribe(() => setTold((names) => [...names, name])),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, [readers]);

  const theme = settings.field('theme');
  const city = settings.field('address', 'city');
  const act = (name: string, write: () => void) => {
    const before = settings.snapshot.peek().address;
    setTold([]);
    write();
    setAction(name);
    setSameAddress(settings.snapshot.peek().address === before);
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <Action
          onClick={() =>
            act('Changed the city', () =>
              city.update((value) => (value === 'Pune' ? 'Mumbai' : 'Pune')),
            )
          }
        >
          Change the city
        </Action>
        <Action
          onClick={() =>
            act('Changed the theme', () =>
              theme.update((value) => (value === 'light' ? 'dark' : 'light')),
            )
          }
        >
          Change the theme
        </Action>
        <Action onClick={() => act('Wrote the same city', () => city.set(city.peek()))}>
          Write the same city
        </Action>
      </div>
      <Columns>
        {Object.keys(readers).map((name) => (
          <Panel
            key={name}
            title={<code className="text-xs">{name}</code>}
            tone={told.includes(name) ? 'on' : 'idle'}
            aside={
              <Badge tone={told.includes(name) ? 'on' : 'idle'}>
                {told.includes(name) ? 'Notified' : 'Not notified'}
              </Badge>
            }
          />
        ))}
      </Columns>
      <div role="status">
        <Output label={action ? `${action}. snapshot() is now` : 'snapshot() is'}>
          {JSON.stringify(settings.snapshot.peek(), null, 2)}
        </Output>
        {action && (
          <p className="mt-2 text-sm">
            The address object{' '}
            {sameAddress ? 'is still the same one.' : 'was copied for this write.'}
          </p>
        )}
      </div>
    </div>
  );
}
