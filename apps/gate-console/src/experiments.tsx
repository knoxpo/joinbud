// Experiments: a share of people gets different values, and metrics say which one does better.
import { array, field, form, group } from '@joinbud/forms';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Button } from '@joinbud/ui/button';
import { Card } from '@joinbud/ui/card';
import { Columns, Intervals } from '@joinbud/ui/chart';
import { Choice, Segments, SelectField, TextField } from '@joinbud/ui/form-fields';
import { Facts, FieldGrid, List, ListItem, Muted, PageHeader, Section } from '@joinbud/ui/page';
import { TagsField } from '@joinbud/ui/suggest';
import { PlusIcon, SplitIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { controlPath, Session, useLoad } from './api.ts';
import { condition, When } from './condition.tsx';
import { Value } from './feature.tsx';
import {
  Ask,
  Create,
  Form,
  Nothing,
  nameLink,
  need,
  Problem,
  reading,
  Show,
  useAction,
  useForm,
  Warn,
} from './kit.tsx';
import { KnownValues, SegmentNames, useLoadKnown } from './known.ts';
import {
  type Experiment,
  enrolment,
  inExperiment,
  type Metric,
  measureName,
  type Results,
  sayLift,
  sayMean,
  sayPercent,
  verdict,
  withExperiment,
  withoutExperiment,
} from './measure.ts';
import { goals, NewMetric, useMetrics } from './metrics.tsx';
import { navigate } from './navigate.ts';
import {
  type ConditionForm,
  type ControlPolicy,
  conditionForm,
  InputError,
  identityNames,
  type Json,
  otherValue,
  own,
  readCondition,
  readNumber,
  readValue,
  say,
  sayCondition,
  time,
  valueText,
} from './policy.ts';
import { useScope } from './scope.tsx';

const DAY = 86_400_000;
const statuses = { planned: 'Planned', running: 'Running', ended: 'Ended' } as const;
const Status = ({ status }: Pick<Experiment, 'status'>) => (
  <Badge variant={status === 'running' ? 'default' : 'outline'}>{statuses[status]}</Badge>
);

const text = () => field<string>();
const part = group({ value: text(), percent: text() });

interface Input {
  name: string;
  hypothesis: string;
  metric: string;
  others: readonly string[];
  share: string;
  days: string;
  identity: string;
  parts: { value: string; percent: string }[];
  when: ConditionForm;
}

const usePath = () => `${controlPath(useScope().at)}/experiments`;
const pageOf = (name: string) => `experiments/${encodeURIComponent(name)}`;

/** Plans an experiment about one feature, or changes a plan. */
function PlanForm({
  feature,
  metrics,
  old,
  done,
}: {
  feature: string;
  metrics: readonly Metric[];
  old?: Experiment;
  done: (name: string) => Promise<unknown>;
}) {
  const { manifest } = useScope();
  const session = useInject(Session);
  const path = usePath();
  const known = useLoadKnown();
  const definition = own(manifest.features, feature);
  if (!definition) throw new Error(`no feature ${feature}`);
  const [main, ...others] = old?.metrics ?? metrics.slice(0, 1);
  const model = useForm(() =>
    form({
      structure: group({
        name: text(),
        hypothesis: text(),
        metric: text(),
        others: field<readonly string[]>(),
        share: text(),
        days: text(),
        identity: text(),
        parts: array(part),
        when: condition,
      }),
      initialValue: (): Input => ({
        name: old?.name ?? '',
        hypothesis: old?.hypothesis ?? '',
        metric: main?.name ?? '',
        others: others.map(({ name }) => name),
        share: String((old?.shareBps ?? 10_000) / 100),
        days: String(old?.days ?? 14),
        identity: old?.identity ?? 'subjectId',
        parts: old
          ? old.variants.map(({ value, weightBps }) => ({
              value: valueText(definition, value),
              percent: String(weightBps / 100),
            }))
          : [
              { value: valueText(definition, definition.default), percent: '50' },
              { value: otherValue(definition), percent: '50' },
            ],
        when: conditionForm(old?.if, manifest.attributes),
      }),
      mode: 'submit',
      schema: reading((input: Input) => {
        need(input, 'name', 'hypothesis');
        const name = input.name.trim();
        if (!measureName.test(name))
          throw new InputError(['name'], 'Use letters, digits, - and _, without spaces.');
        const share = Math.round(readNumber(input.share, ['share']) * 100);
        if (share < 1 || share > 10_000)
          throw new InputError(['share'], 'Enter a percentage above 0, up to 100.');
        const days = readNumber(input.days, ['days']);
        if (!Number.isInteger(days) || days < 1 || days > 365)
          throw new InputError(['days'], 'Enter whole days, from 1 to 365.');
        for (const one of input.others)
          if (!metrics.some((metric) => metric.name === one))
            throw new InputError(['others'], `There is no metric “${one}”.`);
        const variants = input.parts.map((one, i) => ({
          value: readValue(definition, one.value, ['parts', i, 'value']),
          weightBps: Math.round(readNumber(one.percent, ['parts', i, 'percent']) * 100),
        }));
        if (variants.length < 2)
          throw new InputError(['hypothesis'], 'An experiment needs two values to compare.');
        const last = variants.length - 1;
        if (variants.reduce((sum, one) => sum + one.weightBps, 0) !== 10_000)
          throw new InputError(['parts', last, 'percent'], 'The shares have to add up to 100.');
        if (new Set(variants.map(({ value }) => JSON.stringify(value))).size !== variants.length)
          throw new InputError(['parts', last, 'value'], 'Every value can be there once.');
        const when = readCondition(input.when, manifest.attributes, ['when']);
        return {
          name,
          body: {
            feature,
            hypothesis: input.hypothesis.trim(),
            identity: input.identity,
            shareBps: share,
            days,
            variants,
            metrics: [...new Set([input.metric, ...input.others])],
            ...(when ? { if: when } : {}),
          },
        };
      }),
    }),
  );
  const { fields } = model;
  const parts = useSignalValue(fields.parts.controls);
  return (
    <KnownValues value={known}>
      <Form
        model={model}
        submit="Save plan"
        save={async ({ name, body }) => {
          await session.send('PUT', `${path}/${encodeURIComponent(old?.name ?? name)}`, body);
          await done(old?.name ?? name);
        }}
      >
        {!old && <TextField node={fields.name} label="Name" hint="Such as green-button." />}
        <TextField
          node={fields.hypothesis}
          label="Hypothesis"
          hint="What you expect and why, such as: a shorter checkout sells more."
        />
        <SelectField
          node={fields.metric}
          label="Main metric"
          options={metrics.map(({ name }) => name)}
          hint="It decides. Choose it now, because events count only for the metrics of the plan."
        />
        <TagsField
          node={fields.others}
          label="Other metrics to watch (optional)"
          known={metrics.map(({ name }) => name)}
        />
        {parts.map((item, i) => (
          <FieldGrid key={item.id} className="items-end">
            <Value
              definition={definition}
              node={item.fields.value}
              label={i === 0 ? 'Control' : `Variant ${i}`}
            />
            <TextField
              node={item.fields.percent}
              label={i === 0 ? 'Percent of control' : `Percent of variant ${i}`}
              inputMode="decimal"
            />
            {i > 1 && (
              <Button
                variant="ghost"
                className="justify-self-start"
                onClick={() => fields.parts.remove(item.id, { source: 'user' })}
              >
                <Trash2Icon />
                Remove variant {i}
              </Button>
            )}
          </FieldGrid>
        ))}
        {definition.kind !== 'boolean' && (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() =>
              fields.parts.add({ value: otherValue(definition), percent: '0' }, { source: 'user' })
            }
          >
            <PlusIcon />
            Add variant
          </Button>
        )}
        <FieldGrid>
          <TextField
            node={fields.share}
            label="Percent of people in the experiment"
            inputMode="decimal"
            hint="Others get what the other rules say."
          />
          <TextField node={fields.days} label="Planned days" inputMode="decimal" />
        </FieldGrid>
        <SelectField
          node={fields.identity}
          label="Split by"
          options={Object.entries(identityNames)}
          hint="Events have to name the same id."
        />
        <When node={fields.when} legend="Only for people" attributes={manifest.attributes} />
      </Form>
    </KnownValues>
  );
}

/** The feature comes first, because the values depend on it. */
function NewExperiment({ metrics }: { metrics: readonly Metric[] }) {
  const { manifest, href, segments } = useScope();
  const features = Object.keys(manifest.features);
  const [feature, setFeature] = useState(features[0] ?? '');
  return (
    <SegmentNames value={Object.keys(segments)}>
      <Create
        label="New experiment"
        hint="A plan changes nothing. You start it with a change request."
        tone="default"
      >
        <div className="border-b p-6">
          <Choice label="Feature" options={features} value={feature} onChange={setFeature} />
        </div>
        <PlanForm
          key={feature}
          {...{ feature, metrics }}
          done={(name) => navigate(href(pageOf(name)))}
        />
      </Create>
    </SegmentNames>
  );
}

export function Experiments() {
  const { environment, manifest, can, defines, href } = useScope();
  const session = useInject(Session);
  const path = usePath();
  const loaded = useLoad(path, () => session.send<readonly Experiment[]>('GET', path));
  const { value: metrics = [], reload } = useMetrics();
  const possible = can('draft') && Object.keys(manifest.features).length > 0;
  const create = possible && metrics.length > 0 && <NewExperiment metrics={metrics} />;
  return (
    <>
      <PageHeader
        description="Give people different values, and see which one does better."
        actions={Boolean(loaded.value?.length) && create}
      >
        Experiments in {environment}
      </PageHeader>
      <Show loaded={loaded}>
        {(experiments) =>
          experiments.length === 0 ? (
            <Nothing icon={<SplitIcon />} title="No experiments">
              <p>
                An experiment shares people out among the values of a feature, and compares what
                they do afterwards.
              </p>
              {metrics.length === 0 && (
                <>
                  <p>It needs a metric first, which says what to compare.</p>
                  {defines && <NewMetric taken={[]} saved={reload} />}
                </>
              )}
              {create}
            </Nothing>
          ) : (
            <Card data-flush className="py-0">
              <List aria-label="Experiments">
                {experiments.map((one) => (
                  <ListItem key={one.name}>
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <RouterLink className={nameLink} href={href(pageOf(one.name))}>
                        {one.name}
                      </RouterLink>
                      <Status status={one.status} />
                    </p>
                    <p className="text-sm">{one.hypothesis}</p>
                    <Muted>
                      {one.feature}
                      {one.status !== 'planned' && `, ${one.people.toLocaleString('en')} people`}
                      {one.startedMs !== undefined && `, since ${time(one.startedMs)}`}
                    </Muted>
                  </ListItem>
                ))}
              </List>
            </Card>
          )
        }
      </Show>
    </>
  );
}

/** Puts new rules of its feature into a change request. */
function useRules({ feature }: Experiment) {
  const { content, client, newest, href } = useScope();
  return async (title: string, change: (policy: ControlPolicy | undefined) => ControlPolicy) => {
    const { [feature]: old, ...rest } = content;
    const policy = change(old);
    const next = Object.keys(policy).length ? { ...rest, [feature]: policy } : rest;
    const draft = await client.createDraft(next, newest?.contentRevision ?? 0, { title });
    await navigate(href(`change-requests/${encodeURIComponent(draft.id)}`));
  };
}

function Start({ experiment }: { experiment: Experiment }) {
  const propose = useRules(experiment);
  const { busy, error, run } = useAction();
  return (
    <>
      <Button
        disabled={busy}
        onClick={() =>
          run(() =>
            propose(`Start experiment ${experiment.name}`, (old) =>
              withExperiment(old, experiment),
            ),
          )
        }
      >
        Start
      </Button>
      <Problem error={error} />
    </>
  );
}

function End({ experiment }: { experiment: Experiment }) {
  const propose = useRules(experiment);
  return (
    <Ask
      label="End"
      title={`End ${experiment.name}`}
      reason={null}
      extra={
        <Choice
          label="Afterwards"
          name="winner"
          defaultValue=""
          options={[
            ['', 'As it was before the experiment'],
            ...experiment.variants.map(
              ({ value }) => [JSON.stringify(value), `Everybody gets ${say(value)}`] as const,
            ),
          ]}
        />
      }
      act={(_, data) => {
        const winner = String(data.get('winner') ?? '');
        return propose(`End experiment ${experiment.name}`, (old) =>
          withoutExperiment(old, experiment, winner ? (JSON.parse(winner) as Json) : undefined),
        );
      }}
    >
      <p>
        This becomes a change request. The experiment ends when it is published. Its results stay,
        and what is stored about single people is deleted 30 days later.
      </p>
    </Ask>
  );
}

function Outcome({ experiment, results }: { experiment: Experiment; results: Results }) {
  const { variants, startedMs = 0, endedMs, days, status } = experiment;
  const total = results.people.reduce((sum, one) => sum + one, 0);
  const planned = startedMs + days * DAY;
  const points = enrolment(results, endedMs ?? Date.now());
  if (total + results.several === 0)
    return (
      <Section title="Results">
        <Muted>
          Nobody yet. An application sends who saw a value and what they did afterwards. “Measuring”
          in the guides shows how.
        </Muted>
      </Section>
    );
  return (
    <>
      {results.splitChance < 0.001 && (
        <Warn>
          <p>
            The groups do not have the sizes that the plan gives them, which chance does not
            explain. Something loses people of one group, so do not trust these results.
          </p>
        </Warn>
      )}
      {results.several > 0 && (
        <Warn>
          <p>
            {results.several.toLocaleString('en')} people saw more than one value. They are not
            counted. This happens when their id changes, or when something about them does that the
            rules use.
          </p>
        </Warn>
      )}
      {results.full && (
        <Warn>
          <p>The experiment has as many people as the server counts. Later ones are left out.</p>
        </Warn>
      )}
      {status === 'running' && Date.now() < planned && (
        <Muted>
          Planned until {time(planned)}. Decide then, and not before: who stops at the first good
          number often finds a winner that is none.
        </Muted>
      )}
      {results.metrics.map((metric, i) => (
        <Section
          key={metric.name}
          title={i === 0 ? `${metric.name}, the main metric` : metric.name}
          hint={`Compared with control. ${goals[metric.goal]}.`}
        >
          <Intervals
            label={`${metric.name} compared with control`}
            format={sayLift}
            rows={metric.groups.map((group, at) => ({
              key: String(at),
              name: at === 0 ? `Control: ${say(variants[at]?.value)}` : say(variants[at]?.value),
              value: sayMean(metric, group.mean),
              ...(group.lift ? { interval: group.lift } : {}),
              ...(at === 0 ? {} : { note: verdict(group) }),
            }))}
          />
        </Section>
      ))}
      <Section
        title="People"
        hint={`${total.toLocaleString('en')} so far. ${results.sources.server.toLocaleString('en')} were reported by servers, and ${results.sources.client.toLocaleString('en')} by applications of users.`}
      >
        <Facts
          facts={variants.map(({ value }, at) => [
            at === 0 ? `Control: ${say(value)}` : say(value),
            (results.people[at] ?? 0).toLocaleString('en'),
          ])}
        />
        {points.length > 1 && (
          <Columns label="New people on each day" unit="people" points={points} />
        )}
      </Section>
    </>
  );
}

export function ExperimentPage() {
  const { can, content, client, newest, href, segments } = useScope();
  const session = useInject(Session);
  const { value: metrics = [] } = useMetrics();
  const name = useRoute().match.params.experiment ?? '';
  const [source, setSource] = useState('all');
  const path = `${usePath()}/${encodeURIComponent(name)}`;
  const address = source === 'server' ? `${path}?source=server` : path;
  const loaded = useLoad(address, () => session.send<Experiment>('GET', address));
  const drafts = useLoad(href('drafts'), () => client.drafts());
  return (
    <Show loaded={loaded}>
      {(experiment) => {
        const { feature, status, variants, results } = experiment;
        const there = inExperiment(own(content, feature), experiment);
        // One for older rules can no longer be published.
        const waiting = drafts.value?.find(
          (draft) =>
            draft.base === (newest?.contentRevision ?? 0) &&
            inExperiment(own(draft.content, feature), experiment) !== there,
        );
        return (
          <>
            <PageHeader
              description={experiment.hypothesis}
              actions={
                can('draft') &&
                !waiting && (
                  <>
                    {status === 'planned' && (
                      <SegmentNames value={Object.keys(segments)}>
                        <Create label="Edit plan" title={name} plain="Edit plan">
                          <PlanForm
                            {...{ feature, metrics }}
                            old={experiment}
                            done={() => loaded.reload()}
                          />
                        </Create>
                      </SegmentNames>
                    )}
                    {status === 'planned' && <Start experiment={experiment} />}
                    {status === 'running' && <End experiment={experiment} />}
                    {status !== 'running' && (
                      <Ask
                        label="Delete"
                        title={`Delete ${name}`}
                        reason={null}
                        tone="destructive"
                        act={async () => {
                          await session.send('DELETE', path);
                          await navigate(href('experiments'));
                        }}
                      >
                        <p>
                          {status === 'ended'
                            ? 'Its results are deleted with it. This cannot be undone.'
                            : 'The plan is deleted. This cannot be undone.'}
                        </p>
                      </Ask>
                    )}
                  </>
                )
              }
            >
              <span className="flex flex-wrap items-center gap-3">
                {name} <Status status={status} />
              </span>
            </PageHeader>
            {waiting && status !== 'ended' && (
              <Muted>
                {status === 'planned' ? 'It starts' : 'It ends'} with{' '}
                <RouterLink
                  className={nameLink}
                  href={href(`change-requests/${encodeURIComponent(waiting.id)}`)}
                >
                  a change request
                </RouterLink>{' '}
                that waits.
              </Muted>
            )}
            {results && (
              <Segments
                label="Reported by"
                value={source}
                onChange={setSource}
                options={[
                  ['all', 'Everyone'],
                  ['server', 'Only servers'],
                ]}
              />
            )}
            {results && <Outcome {...{ experiment, results }} />}
            <Section title="Plan">
              <Facts
                facts={[
                  [
                    'Feature',
                    <RouterLink
                      key="feature"
                      className={nameLink}
                      href={href(`features/${encodeURIComponent(feature)}`)}
                    >
                      {feature}
                    </RouterLink>,
                  ],
                  [
                    'Values',
                    variants
                      .map((one) => `${say(one.value)} ${sayPercent(one.weightBps / 10_000)}`)
                      .join(', '),
                  ],
                  ['People in it', sayPercent(experiment.shareBps / 10_000)],
                  ...(experiment.if ? [['Only', sayCondition(experiment.if)] as const] : []),
                  ['Split by', identityNames[experiment.identity]],
                  ['Metrics', experiment.metrics.map((one) => one.name).join(', ')],
                  ['Planned days', experiment.days],
                  ...(experiment.startedMs
                    ? [['Started', time(experiment.startedMs)] as const]
                    : []),
                  ...(experiment.endedMs ? [['Ended', time(experiment.endedMs)] as const] : []),
                ]}
              />
            </Section>
          </>
        );
      }}
    </Show>
  );
}
