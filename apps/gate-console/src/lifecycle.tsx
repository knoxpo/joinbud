// Which features are new, which stay, and which can go.
import { type StaleReason, staleFeatures } from '@joinbud/gate/analysis';
import { useInject } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Filters } from '@joinbud/ui/filters';
import { List, ListItem, Muted, PageHeader, Section } from '@joinbud/ui/page';
import { RecycleIcon } from 'lucide-react';
import { type Project, Session, useLoad } from './api.ts';
import { FeaturePeek } from './cards.tsx';
import { featureFields, fitsFeature, KindIcon } from './features.tsx';
import { useFilters } from './filter.ts';
import { Unhealthy } from './health.tsx';
import { Nothing, Show } from './kit.tsx';
import { DAY, type LifeStage, lifeStage, lifeStages } from './lifecycle.ts';
import { counted, useStates, WithProject } from './overview.tsx';
import { own, time } from './policy.ts';
import { useDefinitions } from './project.tsx';
import { projectHref } from './scope.tsx';
import { type Answer, unlessDenied } from './usage.tsx';
import { staleReasons } from './words.ts';

function LifecycleOf({ project }: { project: Project }) {
  const { name, staleDays } = project;
  const session = useInject(Session);
  const environments = project.environments.map((one) => one.name);
  const { loaded: definitions } = useDefinitions(name);
  const states = useStates(name, environments);
  const [chosen, setChosen] = useFilters(['kind', 'stage', 'owner']);
  const days = Math.min(staleDays, 90);
  const base = `projects/${encodeURIComponent(name)}`;
  const facts = useLoad(`lifecycle ${name}`, async () => {
    const [changes, unrecorded, ...uses] = await Promise.all([
      session.send<Readonly<Record<string, number>>>('GET', `/admin/${base}/changes`),
      session.send<readonly string[]>('GET', `/admin/${base}/unrecorded`),
      ...environments.map((environment) =>
        session
          .send<Answer>(
            'GET',
            `/${base}/environments/${encodeURIComponent(environment)}/usage?days=${days}`,
          )
          .catch(unlessDenied),
      ),
    ]);
    return { changes, unrecorded, uses };
  });
  return (
    <Show loaded={definitions}>
      {({ definitions: manifest }) => (
        <Show loaded={states}>
          {(known) => (
            <Show loaded={facts}>
              {({ changes, unrecorded, uses }) => {
                const now = Date.now();
                const seen = known.flatMap(([, state]) => (state ? [state] : []));
                const sums = new Map<string, number>();
                for (const answer of uses)
                  for (const [key, list] of Object.entries(answer?.features ?? {}))
                    sums.set(
                      key,
                      list.reduce((all, one) => all + one, sums.get(key) ?? 0),
                    );
                const counts = [...sums.values()].some((one) => one > 0);
                const hidden = known
                  .filter(([, state]) => !state)
                  .map(([environment]) => environment);
                const reasons = new Map<string, Set<StaleReason>>();
                // One environment where everybody gets the same says nothing about the others.
                const differs = new Set<string>();
                for (const { newest } of seen) {
                  const config = newest?.config as Parameters<typeof staleFeatures>[2];
                  const found = new Map(
                    staleFeatures(manifest, now, config).map((one) => [one.feature, one.reasons]),
                  );
                  for (const [key, list] of found)
                    reasons.set(key, new Set([...(reasons.get(key) ?? []), ...list]));
                  for (const key of Object.keys(newest?.content ?? {}))
                    if (!found.get(key)?.includes('same-for-everyone')) differs.add(key);
                }
                for (const key of differs) reasons.get(key)?.delete('same-for-everyone');
                const groups = new Map<LifeStage, string[]>();
                const features = Object.entries(manifest.features);
                for (const [key, definition] of features) {
                  const stage = lifeStage(
                    {
                      definition,
                      published: seen.some(({ newest }) => own(newest?.content ?? {}, key)),
                      changedMs: own(changes, key),
                      // What somebody may not see could still be used.
                      uses:
                        counts && !unrecorded.includes(key) && !hidden.length
                          ? (sums.get(key) ?? 0)
                          : undefined,
                      reasons: [...(reasons.get(key) ?? [])],
                    },
                    now,
                    staleDays,
                  );
                  if (fitsFeature(chosen, definition))
                    groups.set(stage, [...(groups.get(stage) ?? []), key]);
                }
                if (features.length === 0)
                  return (
                    <Nothing icon={<RecycleIcon />} title="No features">
                      <RouterLink href={projectHref(name, '/features')}>Features</RouterLink>
                    </Nothing>
                  );
                return (
                  <>
                    <Unhealthy project={project} />
                    <Filters
                      fields={featureFields(Object.values(manifest.features))}
                      values={chosen}
                      onChange={setChosen}
                    />
                    {groups.size === 0 && <Muted>No feature matches.</Muted>}
                    <div className="flex flex-col gap-1">
                      <Muted>
                        A feature is stale after {counted(staleDays, 'day')} without a change, or
                        when its review is due. The settings of the project say how many days.
                      </Muted>
                      {!counts && (
                        <Muted>
                          No application sent a count in the last {counted(days, 'day')}, so nothing
                          here says whether a stale feature is still used.
                        </Muted>
                      )}
                      {hidden.length > 0 && (
                        <Muted>
                          You cannot see {hidden.join(', ')}, so something may be missing.
                        </Muted>
                      )}
                    </div>
                    {(Object.keys(lifeStages) as LifeStage[]).map((stage) => {
                      const keys = groups.get(stage);
                      if (!keys) return null;
                      const [title, hint] = lifeStages[stage];
                      return (
                        <Section key={stage} title={`${title} (${keys.length})`} hint={hint} flush>
                          <List aria-label={title}>
                            {keys.map((key) => {
                              const definition = own(manifest.features, key);
                              const changed = own(changes, key);
                              const neededBy = features.flatMap(([other, { requires = [] }]) =>
                                requires.some(({ feature }) => feature === key) ? [other] : [],
                              );
                              return (
                                <ListItem
                                  key={key}
                                  className="flex-row flex-wrap items-center gap-3"
                                >
                                  {definition && <KindIcon kind={definition.kind} />}
                                  <div className="min-w-0 flex-1 max-sm:basis-3/4">
                                    <FeaturePeek project={name} feature={key} />
                                    <Muted>
                                      {[
                                        changed === undefined
                                          ? 'Last change unknown'
                                          : `Changed ${sayAge(now - changed)}`,
                                        ...(counts && !unrecorded.includes(key)
                                          ? [
                                              `${(sums.get(key) ?? 0).toLocaleString('en')} uses in ${counted(days, 'day')}`,
                                            ]
                                          : []),
                                        ...(definition?.owner ? [`Owner ${definition.owner}`] : []),
                                        ...(neededBy.length
                                          ? [`Needed by ${neededBy.join(', ')}`]
                                          : []),
                                        ...(definition?.reviewAtMs
                                          ? [`Review on ${time(definition.reviewAtMs)}`]
                                          : []),
                                      ].join(' · ')}
                                    </Muted>
                                  </div>
                                  <span className="flex flex-wrap gap-1 empty:hidden max-sm:pl-11">
                                    {stage !== 'permanent' &&
                                      [...(reasons.get(key) ?? [])].map((reason) => (
                                        <Badge key={reason} variant="secondary">
                                          {staleReasons[reason]}
                                        </Badge>
                                      ))}
                                  </span>
                                </ListItem>
                              );
                            })}
                          </List>
                        </Section>
                      );
                    })}
                  </>
                );
              }}
            </Show>
          )}
        </Show>
      )}
    </Show>
  );
}

const sayAge = (ms: number) => {
  const days = Math.floor(ms / DAY);
  return days < 1 ? 'today' : `${counted(days, 'day')} ago`;
};

export function Lifecycle() {
  return (
    <>
      <PageHeader description="Old features make code hard to read. This page shows which ones are finished.">
        Lifecycle
      </PageHeader>
      <WithProject>{(project) => <LifecycleOf key={project.name} project={project} />}</WithProject>
    </>
  );
}
