// What a project counts: an event, how to count it, and which direction is good.
import { field, form, group } from '@joinbud/forms';
import { useInject } from '@joinbud/react';
import { Badge } from '@joinbud/ui/badge';
import { Card } from '@joinbud/ui/card';
import { SelectField, TextField } from '@joinbud/ui/form-fields';
import { Actions, List, ListItem, Muted, PageHeader } from '@joinbud/ui/page';
import { RulerIcon } from 'lucide-react';
import { Session, useLoad } from './api.ts';
import { Ask, Create, Form, Nothing, need, reading, Show, useForm } from './kit.tsx';
import { kinds, type Metric, measureName } from './measure.ts';
import { InputError } from './policy.ts';
import { useScope } from './scope.tsx';

export const goals = { up: 'More is better', down: 'Less is better' } as const;

const usePath = () => `/admin/projects/${encodeURIComponent(useScope().project)}/metrics`;

/** The metrics of the project, which all of its environments share. */
export function useMetrics() {
  const session = useInject(Session);
  const path = usePath();
  return { ...useLoad(path, () => session.send<readonly Metric[]>('GET', path)), path, session };
}

const text = () => field<string>();

interface About {
  /** Names that exist. */
  readonly taken: readonly string[];
  readonly saved: () => Promise<unknown>;
}

function MetricForm({ metric, taken, saved }: About & { readonly metric?: Metric }) {
  const path = usePath();
  const session = useInject(Session);
  const model = useForm(() =>
    form({
      structure: group({
        name: text(),
        event: text(),
        kind: text(),
        goal: text(),
        description: text(),
      }),
      initialValue: () => ({
        name: metric?.name ?? '',
        event: metric?.event ?? '',
        kind: metric?.kind ?? ('happened' as string),
        goal: metric?.goal ?? ('up' as string),
        description: metric?.description ?? '',
      }),
      mode: 'submit',
      schema: reading((input: Record<keyof Metric, string>) => {
        need(input, 'name', 'event');
        const name = input.name.trim();
        if (!measureName.test(name))
          throw new InputError(['name'], 'Use letters, digits, - and _, without spaces.');
        if (!metric && taken.includes(name))
          throw new InputError(['name'], 'A metric with this name exists.');
        const description = input.description.trim();
        const { kind, goal } = input;
        const body = { event: input.event.trim(), kind, goal };
        return { name, body: description ? { ...body, description } : body };
      }),
    }),
  );
  const { fields } = model;
  return (
    <Form
      model={model}
      submit="Save metric"
      save={async ({ name, body }) => {
        await session.send('PUT', `${path}/${encodeURIComponent(metric?.name ?? name)}`, body);
        await saved();
      }}
    >
      {!metric && <TextField node={fields.name} label="Name" hint="Such as purchases." />}
      <TextField
        node={fields.event}
        label="Event"
        hint="The name your application sends, exactly as it is written there."
      />
      <SelectField
        node={fields.kind}
        label="What to compare"
        options={Object.entries(kinds)}
        hint="Totals and averages need events with a value."
      />
      <SelectField node={fields.goal} label="Direction" options={Object.entries(goals)} />
      <TextField node={fields.description} label="Description (optional)" />
    </Form>
  );
}

/** Opens the form for a metric. Experiments offer it as well, where they need one. */
export const NewMetric = (about: About) => (
  <Create label="New metric" hint="All environments of the project share it." tone="default">
    <MetricForm {...about} />
  </Create>
);

export function Metrics() {
  const { defines } = useScope();
  const { path, session, ...loaded } = useMetrics();
  const { reload } = loaded;
  const taken = (loaded.value ?? []).map(({ name }) => name);
  const about = { taken, saved: reload };
  return (
    <>
      <PageHeader
        description="What experiments compare. All environments of the project share them."
        actions={defines && taken.length > 0 && <NewMetric {...about} />}
      >
        Metrics
      </PageHeader>
      <Show loaded={loaded}>
        {(metrics) =>
          metrics.length === 0 ? (
            <Nothing icon={<RulerIcon />} title="No metrics">
              <p>
                A metric counts an event that your application sends, such as a purchase. An
                experiment then says which variant has more of it.
              </p>
              {defines && <NewMetric {...about} />}
            </Nothing>
          ) : (
            <Card data-flush className="py-0">
              <List aria-label="Metrics">
                {metrics.map((metric) => (
                  <ListItem
                    key={metric.name}
                    className="flex-row flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {metric.name}
                        <Badge variant="outline">{goals[metric.goal]}</Badge>
                      </p>
                      <Muted>
                        {kinds[metric.kind]}, from the event “{metric.event}”
                      </Muted>
                      {metric.description && <Muted>{metric.description}</Muted>}
                    </div>
                    {defines && (
                      <Actions>
                        <Create label={`Edit ${metric.name}`} title={metric.name} plain="Edit">
                          <MetricForm metric={metric} {...about} />
                        </Create>
                        <Ask
                          label="Remove"
                          title={`Remove ${metric.name}`}
                          reason={null}
                          tone="destructive"
                          act={async () => {
                            await session.send(
                              'DELETE',
                              `${path}/${encodeURIComponent(metric.name)}`,
                            );
                            await reload();
                          }}
                        >
                          <p>Experiments that already use it keep a copy and go on.</p>
                        </Ask>
                      </Actions>
                    )}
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
