// Whether monitoring says that a feature causes trouble.
import { useInject } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@joinbud/ui/field';
import { List, ListItem, Muted, Section } from '@joinbud/ui/page';
import { Switch } from '@joinbud/ui/switch';
import { useId } from 'react';
import { controlPath, type Project, Session, useLoad } from './api.ts';
import { Ask, nameLink, Problem, Show, useAction, Warn } from './kit.tsx';
import { own, time } from './policy.ts';
import { projectHref, scopeHref, useScope } from './scope.tsx';
import { unlessDenied } from './usage.tsx';

interface Health {
  /** Alerts by feature. One without an entry is healthy. */
  readonly features: Readonly<
    Record<string, readonly { readonly reason: string; readonly sinceMs: number }[]>
  >;
  /** Features that are switched off when they become unhealthy. */
  readonly guarded: readonly string[];
}

export function FeatureHealth({ feature }: { feature: string }) {
  const { at, can, project, reload: reloadScope } = useScope();
  const session = useInject(Session);
  const path = `${controlPath(at)}/health`;
  const loaded = useLoad(path, () => session.send<Health>('GET', path));
  const { busy, error, run } = useAction();
  const id = useId();
  return (
    <Section title="Health">
      <Show loaded={loaded}>
        {({ features, guarded }) => {
          const alerts = own(features, feature) ?? [];
          return (
            <>
              {alerts.length === 0 ? (
                <p>
                  Nothing says that this feature causes trouble.{' '}
                  <RouterLink
                    className="underline underline-offset-4"
                    href={projectHref(project, '/integrations')}
                  >
                    Connect your monitoring
                  </RouterLink>
                </p>
              ) : (
                <Warn>
                  <p>Your monitoring says that this feature causes trouble.</p>
                  <ul className="ml-4 list-disc">
                    {alerts.map(({ reason, sinceMs }) => (
                      <li key={`${sinceMs} ${reason}`}>
                        {reason || 'No reason given'} · since {time(sinceMs)}
                      </li>
                    ))}
                  </ul>
                </Warn>
              )}
              <Field orientation="horizontal">
                <Switch
                  id={id}
                  checked={guarded.includes(feature)}
                  disabled={busy || !can('emergency')}
                  onCheckedChange={(on) =>
                    run(async () => {
                      await session.send('PUT', `${path}/guards/${encodeURIComponent(feature)}`, {
                        on,
                      });
                      await loaded.reload();
                    })
                  }
                />
                <FieldContent>
                  <FieldLabel htmlFor={id}>Switch it off when it becomes unhealthy</FieldLabel>
                  <FieldDescription>
                    This uses the kill switch without asking anybody. A person has to lift it again.
                  </FieldDescription>
                </FieldContent>
              </Field>
              <Problem error={error} />
              {alerts.length > 0 && can('health') && (
                <Ask
                  label="Mark as healthy"
                  title={`Mark ${feature} as healthy`}
                  reason={null}
                  act={async () => {
                    await session.send('POST', path, { feature, healthy: true });
                    await Promise.all([loaded.reload(), reloadScope()]);
                  }}
                >
                  <p>All alerts about it are forgotten here. Your monitoring can send new ones.</p>
                </Ask>
              )}
            </>
          );
        }}
      </Show>
    </Section>
  );
}

/** The unhealthy features of a project, by environment, and nothing when there are none. */
export function Unhealthy({ project }: { project: Project }) {
  const session = useInject(Session);
  const { name, environments } = project;
  const { value = [] } = useLoad(`unhealthy ${name}`, () =>
    Promise.all(
      environments.map(async ({ name: environment }) => {
        const path = `${controlPath({ project: name, environment })}/health`;
        const health = await session.send<Health>('GET', path).catch(unlessDenied);
        return Object.entries(health?.features ?? {}).map(
          ([feature, alerts]) => ({ environment, feature, alerts }) as const,
        );
      }),
    ),
  );
  const all = value.flat();
  if (all.length === 0) return null;
  return (
    <Section title="Unhealthy" hint="What your monitoring says about features." flush>
      <List aria-label="Unhealthy">
        {all.map(({ environment, feature, alerts }) => (
          <ListItem key={`${environment} ${feature}`}>
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <RouterLink
                className={nameLink}
                href={scopeHref(
                  { project: name, environment },
                  `features/${encodeURIComponent(feature)}`,
                )}
              >
                {feature}
              </RouterLink>
              <Badge variant="outline">{environment}</Badge>
            </p>
            <Muted>
              {alerts.map(({ reason }) => reason || 'No reason given').join(' · ')} · since{' '}
              {time(Math.min(...alerts.map(({ sinceMs }) => sinceMs)))}
            </Muted>
          </ListItem>
        ))}
      </List>
    </Section>
  );
}
