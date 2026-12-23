// How often features are used, as far as applications send their counts.

import { AdminError } from '@joinbud/gate-admin';
import { useInject } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { Bars, Columns } from '@joinbud/ui/chart';
import { Choice, Segments } from '@joinbud/ui/form-fields';
import { Muted, Section } from '@joinbud/ui/page';
import { useState } from 'react';
import { Session, useLoad } from './api.ts';
import { nameLink, Show } from './kit.tsx';
import { projectHref } from './scope.tsx';

export type Source = 'client' | 'server' | 'unknown';
export interface Answer {
  /** Start of today in UTC. */
  readonly todayMs: number;
  /** Uses of each feature on each of the last days. The last one is today. */
  readonly features: Readonly<Record<string, readonly number[]>>;
  /** Sums by the application that counted. Older counts do not tell it. */
  readonly sources: Readonly<Record<string, Readonly<Record<Source, number | undefined>>>>;
}

/** The uses of each feature in these environments, by where they come from. */
export function addSources(answers: readonly Answer[]) {
  const all = new Map<string, Record<Source, number>>();
  for (const { sources } of answers)
    for (const [key, counts] of Object.entries(sources)) {
      const sum = all.get(key) ?? { client: 0, server: 0, unknown: 0 };
      for (const source of ['client', 'server', 'unknown'] as const)
        sum[source] += counts[source] ?? 0;
      all.set(key, sum);
    }
  return all;
}
/** Counts in words, such as `12 by clients, 3 by servers`. */
export const saySources = ({ client, server, unknown }: Record<Source, number>) =>
  [
    [client, 'by clients'],
    [server, 'by servers'],
    [unknown, 'from before the two were told apart'],
  ]
    .flatMap(([uses, by]) => (uses ? [`${uses.toLocaleString('en')} ${by}`] : []))
    .join(', ');

/** Undefined where this person has no role. */
export const unlessDenied = (error: unknown) => {
  if (error instanceof AdminError && error.code === 'denied') return undefined;
  throw error;
};

const sum = (list: readonly number[]) => list.reduce((all, one) => all + one, 0);
const dayName = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

export function Usage({
  project,
  tenant,
  environments,
  features,
}: {
  project: string;
  tenant?: string;
  environments: readonly string[];
  /** Everything that is defined, to find what nobody uses. */
  features: readonly string[];
}) {
  const session = useInject(Session);
  const [days, setDays] = useState('30');
  const [only, setOnly] = useState('');
  const loaded = useLoad(JSON.stringify(['usage', project, tenant, environments, days]), () =>
    Promise.all(
      environments.map(async (environment) => {
        const parts = ['projects', project, 'environments', environment];
        if (tenant !== undefined) parts.push('tenants', tenant);
        const path = `/${parts.map(encodeURIComponent).join('/')}/usage?days=${days}`;
        return [environment, await session.send<Answer>('GET', path).catch(unlessDenied)] as const;
      }),
    ),
  );
  return (
    <Section
      title="Use of features"
      actions={
        <>
          <Segments
            label="Period"
            hideLabel
            value={days}
            onChange={setDays}
            options={[
              ['7', '7 days'],
              ['30', '30 days'],
              ['90', '90 days'],
            ]}
          />
          <Choice
            label="Environment"
            hideLabel
            className="w-44"
            value={only}
            onChange={setOnly}
            options={[['', 'All environments'], ...environments]}
          />
        </>
      }
    >
      <Show loaded={loaded}>
        {(all) => {
          const chosen = all.flatMap(([name, answer]) =>
            answer && (only === '' || only === name) ? [answer] : [],
          );
          const count = Number(days);
          const perDay = Array.from({ length: count }, () => 0);
          const perFeature = new Map<string, number>();
          for (const { features } of chosen)
            for (const [key, uses] of Object.entries(features)) {
              const period = uses.slice(-count);
              perFeature.set(key, (perFeature.get(key) ?? 0) + sum(period));
              period.forEach((n, i) => {
                perDay[i] = (perDay[i] ?? 0) + n;
              });
            }
          const total = sum(perDay);
          if (total === 0)
            return (
              <Muted>
                No use was counted in this period. Applications decide features themselves, so they
                have to send their counts.{' '}
                <a
                  href="https://joinbud.knoxpo.com/docs/gate/self-hosting/#see-what-is-used"
                  target="_blank"
                  rel="noreferrer"
                >
                  How to count uses
                </a>
              </Muted>
            );
          const split = { client: 0, server: 0, unknown: 0 };
          for (const counts of addSources(chosen).values())
            for (const source of ['client', 'server', 'unknown'] as const)
              split[source] += counts[source];
          const today = chosen[0]?.todayMs ?? 0;
          const ranked = [...perFeature]
            .filter(([, uses]) => uses > 0)
            .sort(([, a], [, b]) => b - a);
          const unused = features.filter((key) => !perFeature.get(key));
          return (
            <div className="grid gap-8 lg:grid-cols-[3fr_2fr]">
              <div className="flex min-w-0 flex-col gap-4">
                <div>
                  <h3 className="text-sm font-medium">{total.toLocaleString('en')} uses</h3>
                  <Muted>{saySources(split)}</Muted>
                </div>
                <Columns
                  label="Uses by day"
                  unit="uses"
                  points={perDay.map((uses, i) => [
                    dayName.format(today - (count - 1 - i) * 86_400_000),
                    uses,
                  ])}
                />
              </div>
              <div className="flex min-w-0 flex-col gap-4">
                <h3 className="text-sm font-medium">Most used</h3>
                <Bars
                  label="Most used"
                  bars={ranked.slice(0, 6).map(([key, value]) => ({
                    key,
                    value,
                    name: (
                      <RouterLink
                        className={nameLink}
                        href={projectHref(project, `/features/${encodeURIComponent(key)}`)}
                      >
                        {key}
                      </RouterLink>
                    ),
                  }))}
                />
                {unused.length > 0 && (
                  <Muted>
                    Not used: {unused.slice(0, 5).join(', ')}
                    {unused.length > 5 && ` and ${unused.length - 5} more`}
                  </Muted>
                )}
              </div>
            </div>
          );
        }}
      </Show>
    </Section>
  );
}
