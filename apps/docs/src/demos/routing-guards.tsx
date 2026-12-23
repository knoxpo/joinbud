import { createInjector } from '@joinbud/di';
import {
  createNavigation,
  createRouteMatcher,
  defineRoutes,
  type GuardDecision,
} from '@joinbud/router';
import { useEffect, useState } from 'react';
import { Badge, Choice, Panel, Result } from '../kit';

const guards = [
  { id: 'canMatch', on: 'admin', options: ['true', 'false'] },
  { id: 'canDeactivate', on: 'editor', options: ['true', 'false'] },
  { id: 'canActivate', on: 'admin', options: ['true', 'false', 'redirectTo'] },
] as const;
type Settings = Record<(typeof guards)[number]['id'], string>;

const decide = (value: string): GuardDecision =>
  value === 'redirectTo' ? { redirectTo: '/login' } : value === 'true';

/** Open the editor, then navigate from there to /admin. */
async function navigate(settings: Settings, maxRedirects: number) {
  const asked: string[] = [];
  const guard = (id: keyof Settings) => [
    () => {
      asked.push(id);
      return decide(settings[id]);
    },
  ];
  const app = createInjector();
  const navigation = createNavigation(
    createRouteMatcher(
      defineRoutes([
        { id: 'editor', path: 'editor', canDeactivate: guard('canDeactivate') },
        {
          id: 'admin',
          path: 'admin',
          canMatch: guard('canMatch'),
          canActivate: guard('canActivate'),
        },
        { id: 'login', path: 'login' },
        { id: 'not-found', path: '**' },
      ]),
      { rootId: 'shop' },
    ),
    { injector: app },
  );
  try {
    await navigation.navigate('/editor');
    const result = await navigation.navigate('/admin', { maxRedirects });
    const page = navigation.current()?.plan.matches[0].route.id;
    return { asked, page, status: result.status };
  } finally {
    navigation.dispose();
    app.dispose();
  }
}

export default function RoutingGuards() {
  const [settings, setSettings] = useState<Settings>({
    canMatch: 'true',
    canDeactivate: 'true',
    canActivate: 'redirectTo',
  });
  const [maxRedirects, setMaxRedirects] = useState<'0' | '1'>('0');
  const [outcome, setOutcome] = useState<Awaited<ReturnType<typeof navigate>>>();

  useEffect(() => {
    let stale = false;
    navigate(settings, Number(maxRedirects)).then((next) => {
      if (!stale) setOutcome(next);
    });
    return () => {
      stale = true;
    };
  }, [settings, maxRedirects]);

  return (
    <div className="grid gap-3">
      <p className="text-sm">
        The user is on <code>/editor</code> and opens <code>/admin</code>.
      </p>
      <ol className="grid gap-2">
        {guards.map(({ id, on, options }) => {
          const asked = outcome?.asked.includes(id);
          return (
            <li key={id}>
              <Panel
                title={<code>{id}</code>}
                aside={
                  <Badge tone={asked ? 'info' : 'idle'}>{asked ? 'Asked' : 'Not asked'}</Badge>
                }
                dim={!asked}
                tone={asked && settings[id] === 'true' ? 'on' : 'idle'}
              >
                <Choice
                  label={`On the ${on} route, it returns`}
                  options={options}
                  value={settings[id]}
                  onChange={(value) => setSettings({ ...settings, [id]: value })}
                />
              </Panel>
            </li>
          );
        })}
      </ol>
      <Choice
        label="maxRedirects of the navigation"
        options={['0', '1']}
        value={maxRedirects}
        onChange={setMaxRedirects}
      />
      {outcome && (
        <Result
          title={`Result: ${outcome.status}`}
          tone={
            ({ committed: 'on', denied: 'off' }[outcome.status as string] as 'on' | 'off') ?? 'warn'
          }
        >
          The user {outcome.page === 'editor' ? 'stays on' : 'is now on'} the {outcome.page} page.
          {outcome.status === 'redirect' && ' Your code gets the URL /login and decides.'}
        </Result>
      )}
    </div>
  );
}
