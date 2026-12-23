// What is planned: a month of an environment or a project, and the schedule of one feature.
import { array, field, form, group, type NodeFor } from '@joinbud/forms';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Button } from '@joinbud/ui/button';
import { DateTimeField, firstWeekday, TimeField } from '@joinbud/ui/date-time';
import { Filters } from '@joinbud/ui/filters';
import { ChecksField } from '@joinbud/ui/form-fields';
import { Actions, FieldGrid, Muted, PageHeader, Section } from '@joinbud/ui/page';
import { SuggestField } from '@joinbud/ui/suggest';
import { Timeline, type TimelineEntry } from '@joinbud/ui/timeline';
import {
  AlarmClockIcon,
  AlarmClockOffIcon,
  CalendarClockIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  LayersIcon,
  PowerIcon,
  RepeatIcon,
  ShapesIcon,
  ToggleLeftIcon,
  Trash2Icon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { controlPath, Session, useLoad } from './api.ts';
import { FeaturePeek, PlacePeek, RequestPeek } from './cards.tsx';
import { choices, fits, useFilters } from './filter.ts';
import { Ask, Create, Form, reading, Show, useForm } from './kit.tsx';
import { navigate } from './navigate.ts';
import { type ControlPolicy, InputError, own, readTime, time, timeText } from './policy.ts';
import { type Repeat, type Repeats, sayRepeat, shortDays } from './repeats.ts';
import { useScope } from './scope.tsx';
import type { ServerDraft } from './trial.ts';

interface Plan {
  readonly kind: 'publish' | 'start' | 'end' | 'repeat' | 'restore';
  readonly environment: string;
  readonly tenant?: string;
  readonly atMs: number;
  readonly endMs?: number;
  readonly feature?: string;
  readonly rule?: string;
  /** Change request that publishes itself. */
  readonly draft?: string;
  readonly title?: string;
  readonly by?: string;
}
interface Plans {
  readonly entries: readonly Plan[];
  /** Whether there are more than the server sends. */
  readonly more: boolean;
}

const kinds: Readonly<Record<Plan['kind'], readonly [name: string, icon: ReactNode]>> = {
  publish: ['Publishes itself', <CalendarClockIcon key="publish" />],
  start: ['Starts', <AlarmClockIcon key="start" />],
  end: ['Ends', <AlarmClockOffIcon key="end" />],
  repeat: ['Repeating time', <RepeatIcon key="repeat" />],
  restore: ['Kill switch ends', <PowerIcon key="restore" />],
};
const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { timeStyle: 'short' });
const keyOf = ({ kind, environment, tenant, atMs, feature, rule, draft }: Plan) =>
  [kind, environment, tenant, atMs, feature, rule, draft].join(' ');

/** The feature or the change request, with a card about it. */
function Subject({ project, plan }: { project: string; plan: Plan }) {
  const { environment, tenant, feature, draft } = plan;
  if (draft !== undefined)
    return (
      <RequestPeek {...{ project, environment, tenant }} id={draft}>
        {plan.title ?? `Change ${draft.slice(0, 8)}`}
      </RequestPeek>
    );
  return <FeaturePeek {...{ project, environment, tenant }} feature={feature ?? ''} />;
}

const sayKind = ({ kind, rule }: Plan) =>
  rule === undefined ? kinds[kind][0] : `Rule “${rule}” ${kind === 'start' ? 'starts' : 'ends'}`;

/** Plans along a line, for a phone and for one feature. */
const entriesOf = (
  project: string,
  plans: readonly Plan[],
  about: { readonly feature?: boolean; readonly place?: boolean },
): TimelineEntry[] =>
  plans.map((plan) => ({
    key: keyOf(plan),
    atMs: plan.atMs,
    icon: kinds[plan.kind][1],
    tone: plan.kind === 'publish' ? 'strong' : undefined,
    children: (
      <>
        <p className="flex flex-wrap items-center gap-x-2">
          {sayKind(plan)}
          {(about.feature || plan.draft) && <Subject project={project} plan={plan} />}
        </p>
        {plan.endMs !== undefined && <Muted>Until {time(plan.endMs)}</Muted>}
        {about.place && (
          <Muted>
            <PlacePeek project={project} environment={plan.environment} tenant={plan.tenant} />
          </Muted>
        )}
      </>
    ),
  }));

const useCalendar = (project: string, since: number, until: number) => {
  const session = useInject(Session);
  const path = `/admin/projects/${encodeURIComponent(project)}/calendar?since=${since}&until=${until}`;
  return useLoad(path, () => session.send<Plans>('GET', path));
};

/** The first of a month, some months from now. */
function monthOf(offset: number) {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + offset, 1);
}

/** Days that a month shows, in whole weeks. Each is a date, because some days have no 24 hours. */
function daysOf(first: Date) {
  const before = (first.getDay() - firstWeekday() + 7) % 7;
  const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const count = Math.ceil((before + length) / 7) * 7;
  return Array.from(
    { length: count + 1 },
    (_, i) => new Date(first.getFullYear(), first.getMonth(), i + 1 - before),
  );
}

const shown = 4;

function Day({
  project,
  start,
  end,
  outside,
  plans,
  place,
}: {
  project: string;
  start: Date;
  end: Date;
  outside: boolean;
  plans: readonly Plan[];
  place: boolean;
}) {
  const [all, setAll] = useState(false);
  const now = Date.now();
  const today = +start <= now && now < +end;
  const list = all ? plans : plans.slice(0, shown);
  return (
    <td className="h-28 min-w-0 border-l p-1.5 align-top first:border-l-0" data-outside={outside}>
      <time
        dateTime={timeText(+start).slice(0, 10)}
        {...(today ? { 'aria-current': 'date' as const } : {})}
        className={`flex size-6 items-center justify-center rounded-full text-xs tabular-nums aria-[current=date]:bg-foreground aria-[current=date]:font-medium aria-[current=date]:text-background ${outside ? 'text-muted-foreground/60' : 'text-muted-foreground'}`}
      >
        <span aria-hidden>{start.getDate()}</span>
        <span className="sr-only">
          {start.toLocaleDateString(undefined, { dateStyle: 'full' })}
        </span>
      </time>
      <ul className="mt-1 flex flex-col gap-1 empty:hidden">
        {list.map((plan) => (
          <li
            key={keyOf(plan)}
            className="flex min-w-0 flex-col rounded-md border bg-muted/50 px-1.5 py-1 text-xs [overflow-wrap:anywhere]"
          >
            <span className="flex items-center gap-1 text-muted-foreground [&>svg]:size-3 [&>svg]:shrink-0">
              {kinds[plan.kind][1]}
              <span className="sr-only">{sayKind(plan)}</span>
              {plan.atMs < +start ? 'goes on' : clock(plan.atMs)}
              {plan.endMs !== undefined && plan.endMs <= +end && ` to ${clock(plan.endMs)}`}
            </span>
            <Subject project={project} plan={plan} />
            {place && <span className="text-muted-foreground">{plan.environment}</span>}
          </li>
        ))}
      </ul>
      {plans.length > shown && (
        <Button variant="ghost" size="sm" className="mt-1 h-6 px-1.5" onClick={() => setAll(!all)}>
          {all ? 'Show less' : `${plans.length - shown} more`}
        </Button>
      )}
    </td>
  );
}

/** A month of a project, or of one environment. */
function Month({ project, environment }: { project: string; environment?: string }) {
  const [offset, setOffset] = useState(0);
  const [filters, setFilters] = useFilters(['environment', 'kind', 'feature']);
  const first = monthOf(offset);
  const days = daysOf(first);
  const loaded = useCalendar(project, +(days[0] ?? 0), +(days.at(-1) ?? 0));
  const own = (loaded.value?.entries ?? []).filter(
    (plan) => environment === undefined || plan.environment === environment,
  );
  const plans = own.filter(
    (plan) =>
      fits(filters.environment, plan.environment) &&
      fits(filters.kind, plan.kind) &&
      fits(filters.feature, plan.feature),
  );
  const name = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const weeks = Array.from({ length: (days.length - 1) / 7 }, (_, i) => i * 7);
  const on = (start: Date, end: Date) =>
    plans.filter(({ atMs, endMs = atMs + 1 }) => atMs < +end && endMs > +start);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 aria-live="polite" className="text-base font-medium">
          {name}
        </h2>
        <Actions>
          <Button
            variant="outline"
            size="icon"
            aria-label="Month before"
            onClick={() => setOffset(offset - 1)}
          >
            <ChevronLeftIcon />
          </Button>
          <Button variant="outline" disabled={offset === 0} onClick={() => setOffset(0)}>
            This month
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Month after"
            onClick={() => setOffset(offset + 1)}
          >
            <ChevronRightIcon />
          </Button>
        </Actions>
      </div>
      <Filters
        fields={[
          ...(environment === undefined
            ? [
                {
                  key: 'environment',
                  label: 'Environment',
                  icon: <LayersIcon />,
                  options: choices(own.map((plan) => plan.environment)),
                },
              ]
            : []),
          {
            key: 'kind',
            label: 'Kind',
            icon: <ShapesIcon />,
            options: Object.entries(kinds).map(([kind, [name]]) => [kind, name] as const),
          },
          {
            key: 'feature',
            label: 'Feature',
            icon: <ToggleLeftIcon />,
            options: choices(own.map((plan) => plan.feature)),
          },
        ]}
        values={filters}
        onChange={setFilters}
      />
      <Show loaded={loaded}>
        {({ more }) => (
          <>
            {more && <Muted>There is more in this month than a calendar can show.</Muted>}
            <div className="overflow-hidden rounded-xl border bg-card max-md:hidden">
              <table aria-label={name} className="w-full table-fixed border-collapse">
                <thead>
                  <tr className="border-b">
                    {days.slice(0, 7).map((day) => (
                      <th
                        key={+day}
                        scope="col"
                        className="px-2 py-2 text-left text-xs font-medium text-muted-foreground"
                      >
                        {day.toLocaleDateString(undefined, { weekday: 'short' })}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {weeks.map((week) => (
                    <tr key={+(days[week] ?? 0)}>
                      {days.slice(week, week + 7).map((start, i) => {
                        const end = days[week + i + 1] ?? start;
                        return (
                          <Day
                            key={+start}
                            {...{ project, start, end }}
                            outside={start.getMonth() !== first.getMonth()}
                            plans={on(start, end)}
                            place={environment === undefined}
                          />
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="md:hidden">
              <Timeline
                label={name}
                entries={entriesOf(project, plans, {
                  feature: true,
                  place: environment === undefined,
                })}
              />
            </div>
            {plans.length === 0 && <Muted>Nothing is planned in this month.</Muted>}
          </>
        )}
      </Show>
    </>
  );
}

export function ProjectCalendar() {
  const project = useRoute().match.params.project ?? '';
  return (
    <>
      <PageHeader description="What changes by itself in every environment that you may see, in your time zone.">
        Calendar
      </PageHeader>
      <Month key={project} project={project} />
    </>
  );
}

export function EnvironmentCalendar() {
  const { project, environment, href } = useScope();
  return (
    <>
      <PageHeader
        description="What changes by itself, in your time zone. Plan it on the page of a feature or in a change request."
        actions={
          <RouterLink className="text-sm" href={href('scheduled')}>
            Scheduled change requests
          </RouterLink>
        }
      >
        Calendar of {environment}
      </PageHeader>
      <Month project={project} environment={environment} />
    </>
  );
}

const text = () => field<string>();
const timeNode = group({ days: field<readonly string[]>(), from: text(), to: text() });
interface TimeForm {
  days: readonly string[];
  from: string;
  to: string;
}
const evening = (): TimeForm => ({ days: ['5'], from: '18:00', to: '22:00' });

/** Puts a change of the published rules or times into a new change request. */
function usePropose() {
  const { at, content, newest, href } = useScope();
  const session = useInject(Session);
  return async (
    title: string,
    change: {
      readonly features?: typeof content;
      readonly repeats?: Repeats;
    },
  ) => {
    const saved = await session.send<ServerDraft>('POST', `${controlPath(at)}/drafts`, {
      features: content,
      ...change,
      base: newest?.contentRevision ?? 0,
      title,
    });
    await navigate(href(`change-requests/${encodeURIComponent(saved.id)}`));
  };
}

function WindowForm({ feature }: { feature: string }) {
  const { content } = useScope();
  const propose = usePropose();
  const policy = own(content, feature) ?? {};
  const old = 'window' in policy ? policy.window : undefined;
  const model = useForm(() =>
    form({
      structure: group({ start: text(), end: text() }),
      initialValue: () => ({ start: timeText(old?.startMs), end: timeText(old?.endMs) }),
      mode: 'submit',
      schema: reading(({ start, end }: { start: string; end: string }) => {
        const startMs = readTime(start, ['start']);
        const endMs = readTime(end, ['end']);
        if (startMs === undefined && endMs === undefined && !old)
          throw new InputError(['start'], 'Choose a time for one of both.');
        if (startMs !== undefined && endMs !== undefined && startMs >= endMs)
          throw new InputError(['end'], 'The end must be after the start.');
        return {
          ...(startMs === undefined ? {} : { startMs }),
          ...(endMs === undefined ? {} : { endMs }),
        };
      }),
    }),
  );
  return (
    <Form
      model={model}
      submit="Save as a change request"
      save={async (window) => {
        const { window: _, ...rest } = policy as ControlPolicy & { window?: object };
        const next = Object.keys(window).length ? { ...rest, window } : rest;
        const { [feature]: _old, ...others } = content;
        await propose(`Change when ${feature} is there`, {
          features: Object.keys(next).length
            ? { ...others, [feature]: next as ControlPolicy }
            : others,
        });
      }}
    >
      <DateTimeField node={model.fields.start} label="On from" hint="Empty means from now on." />
      <DateTimeField node={model.fields.end} label="Off from" hint="Empty means that it stays." />
      <Muted>
        In between, the rules of the feature decide who has it. Outside of it, everybody gets the
        value for when it is unavailable.
      </Muted>
    </Form>
  );
}

function TimeEditor({
  node,
  index,
  remove,
}: {
  node: NodeFor<typeof timeNode>;
  index: number;
  remove?: (() => void) | undefined;
}) {
  const { fields } = node;
  return (
    <fieldset className="flex flex-col gap-4 rounded-lg border p-4">
      <legend className="sr-only">Time {index + 1}</legend>
      <ChecksField inline node={fields.days} label="Days" options={shortDays} />
      <FieldGrid>
        <TimeField node={fields.from} label="From" />
        <TimeField node={fields.to} label="To" />
      </FieldGrid>
      {remove && (
        <Button
          variant="outline"
          className="self-end"
          aria-label={`Remove time ${index + 1}`}
          onClick={remove}
        >
          <Trash2Icon />
          Remove
        </Button>
      )}
    </fieldset>
  );
}

function RepeatForm({ feature }: { feature: string }) {
  const { newest } = useScope();
  const session = useInject(Session);
  const propose = usePropose();
  const repeats = newest?.repeats ?? {};
  const old = own(repeats, feature);
  const model = useForm(() =>
    form({
      structure: group({ zone: text(), times: array(timeNode) }),
      initialValue: (): { zone: string; times: TimeForm[] } => ({
        zone: old?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
        times: old?.times.map(({ days, from, to }) => ({ days: days.map(String), from, to })) ?? [
          evening(),
        ],
      }),
      mode: 'submit',
      schema: reading(({ zone, times }: { zone: string; times: TimeForm[] }): Repeat => {
        if (!zone.trim()) throw new InputError(['zone'], 'Choose a time zone.');
        return {
          zone: zone.trim(),
          times: times.map(({ days, from, to }, i) => {
            if (!days.length) throw new InputError(['times', i, 'days'], 'Choose a day.');
            if (!from) throw new InputError(['times', i, 'from'], 'Enter a time.');
            if (!to) throw new InputError(['times', i, 'to'], 'Enter a time.');
            return { days: days.map(Number).sort(), from, to };
          }),
        };
      }),
    }),
  );
  const { fields } = model;
  const times = useSignalValue(fields.times.controls);
  return (
    <Form
      model={model}
      submit="Save as a change request"
      save={async (repeat) => {
        // Says what is wrong in words, before there is a change request.
        await session.send('POST', '/admin/repeats', repeat);
        await propose(`Repeating times of ${feature}`, {
          repeats: { ...repeats, [feature]: repeat },
        });
      }}
    >
      {times.map((node, i) => (
        <TimeEditor
          key={node.id}
          node={node}
          index={i}
          remove={
            times.length > 1 ? () => fields.times.remove(node.id, { source: 'user' }) : undefined
          }
        />
      ))}
      <Button
        variant="outline"
        className="self-start"
        onClick={() => fields.times.add(evening(), { source: 'user' })}
      >
        Add time
      </Button>
      <SuggestField
        node={fields.zone}
        label="Time zone"
        known={Intl.supportedValuesOf('timeZone')}
        hint="The times are those of the clocks there, also in summer."
      />
      <Muted>
        An end that is not after the start is on the next day. 00:00 to 00:00 is the whole day.
        Times that touch are one.
      </Muted>
    </Form>
  );
}

const ahead = 35 * 86_400_000;

/** When one feature comes and goes, and how to change that. */
export function Schedule({ feature }: { feature: string }) {
  const { project, environment, content, newest, can, href } = useScope();
  const propose = usePropose();
  // The same address while the page is open.
  const [since] = useState(() => Date.now());
  const loaded = useCalendar(project, since, since + ahead);
  const repeats = newest?.repeats ?? {};
  const repeat = own(repeats, feature);
  const policy = own(content, feature) ?? {};
  const window = 'window' in policy ? policy.window : undefined;
  return (
    <Section
      title="Schedule"
      hint="When this feature comes and goes by itself."
      actions={
        <RouterLink
          className="text-sm"
          href={`${href('calendar')}?feature=${encodeURIComponent(feature)}`}
        >
          Calendar
        </RouterLink>
      }
    >
      {window && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="info">Limited</Badge>
          {[
            window.startMs !== undefined && `From ${time(window.startMs)}`,
            window.endMs !== undefined && `Until ${time(window.endMs)}`,
          ]
            .filter(Boolean)
            .join('. ')}
        </p>
      )}
      {repeat && (
        <div className="flex flex-wrap items-start gap-2 text-sm">
          <Badge variant="info">Repeats</Badge>
          <ul>
            {sayRepeat(repeat).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      <Show loaded={loaded}>
        {({ entries }) => {
          const own = entries.filter(
            (plan) => plan.environment === environment && plan.feature === feature,
          );
          return own.length ? (
            <Timeline label="Next times" entries={entriesOf(project, own.slice(0, 4), {})} />
          ) : (
            <Muted>
              {window || repeat
                ? 'Nothing changes in the next five weeks.'
                : 'Nothing is planned. The rules apply at all times.'}
            </Muted>
          );
        }}
      </Show>
      {can('draft') && (
        <Actions>
          <Create
            label="Set start and end"
            title={`When ${feature} is there`}
            plain="Set start and end"
            hint="It becomes a change request first. Nothing is published yet."
          >
            <WindowForm feature={feature} />
          </Create>
          <Create
            label="Set repeating times"
            title={`Repeating times of ${feature}`}
            plain="Set repeating times"
            hint="It becomes a change request first. Nothing is published yet."
          >
            <RepeatForm feature={feature} />
          </Create>
          {repeat && (
            <Ask
              label="Stop repeating"
              title={`Stop the repeating times of ${feature}`}
              reason={null}
              tone="outline"
              act={async () => {
                const { [feature]: _, ...rest } = repeats;
                await propose(`Stop the repeating times of ${feature}`, { repeats: rest });
              }}
            >
              <p>This makes a change request. After it, the rules apply at all times.</p>
            </Ask>
          )}
        </Actions>
      )}
    </Section>
  );
}
