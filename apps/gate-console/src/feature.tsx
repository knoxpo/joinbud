import { array, field, form, group, type NodeFor } from '@joinbud/forms';
import type { FeatureDefinition } from '@joinbud/gate';
import type { PolicyMap } from '@joinbud/gate/analysis';
import type { Draft } from '@joinbud/gate-server/control';
import { useSignalValue } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Button, buttonVariants } from '@joinbud/ui/button';
import { Card, CardContent } from '@joinbud/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@joinbud/ui/collapsible';
import { DateTime, DateTimeField } from '@joinbud/ui/date-time';
import { FieldGroup, FieldLegend, FieldSet } from '@joinbud/ui/field';
import { AreaField, Choice, SelectField, TextField } from '@joinbud/ui/form-fields';
import { Disclosure, Facts, FieldGrid, Muted, PageHeader, Section } from '@joinbud/ui/page';
import { Sortable, SortableHandle, SortableItem } from '@joinbud/ui/sortable';
import { SuggestField } from '@joinbud/ui/suggest';
import { ChevronDownIcon, PencilIcon, PlusIcon, TestTubeIcon, Trash2Icon } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { useLoad } from './api.ts';
import { Schedule } from './calendar.tsx';
import { condition, When } from './condition.tsx';
import { AboutFields, nameOf, readAbout } from './drafts.tsx';
import { kinds, Rollout, useStale } from './features.tsx';
import { FeatureHealth } from './health.tsx';
import { Ask, Form, Problem, reading, useForm } from './kit.tsx';
import { KnownValues, SegmentNames, useLoadKnown } from './known.ts';
import { navigate } from './navigate.ts';
import { ReleaseNote } from './pipelines.tsx';
import {
  type ControlPolicy,
  describe,
  hasList,
  newRule,
  own,
  type PolicyForm,
  policyForm,
  readJson,
  readPolicy,
  readTime,
  ruleInWords,
  type Segments,
  say,
  summarize,
  time,
} from './policy.ts';
import { inEffect } from './repeats.ts';
import { projectHref, useScope } from './scope.tsx';
import { visibilityOf } from './words.ts';

const text = () => field<string>();
const part = group({ value: text(), percent: text() });
const rule = group({
  id: text(),
  when: condition,
  how: text(),
  value: text(),
  percent: text(),
  parts: array(part),
  identity: text(),
  key: text(),
  salt: text(),
  holdoutKey: text(),
  holdoutPercent: text(),
  start: text(),
  end: text(),
});
const structure = group({
  everyone: text(),
  value: text(),
  rules: array(rule),
  eligibility: condition,
  entitlement: condition,
  start: text(),
  end: text(),
  lifecycle: text(),
});

export const stages = [
  'draft',
  'internal',
  'alpha',
  'beta',
  'preview',
  'ga',
  'deprecated',
  'retired',
  'archived',
];

export function Value({
  definition,
  node,
  label = 'Value',
}: {
  definition: FeatureDefinition;
  node: NodeFor<typeof part>['fields']['value'];
  label?: string;
}) {
  if (definition.kind === 'boolean')
    return (
      <SelectField
        node={node}
        label={label}
        options={[
          ['true', 'On'],
          ['false', 'Off'],
        ]}
      />
    );
  if (definition.kind === 'variant')
    return <SelectField node={node} label={label} options={definition.variants} />;
  if (definition.kind === 'json')
    return (
      <AreaField node={node} label={label} hint="JSON that fits the schema of this feature." />
    );
  return definition.kind === 'number' ? (
    <TextField node={node} label={label} inputMode="decimal" />
  ) : (
    <SuggestField node={node} label={label} known={definition.schema?.enum} />
  );
}

function RuleEditor({
  definition,
  feature,
  rules,
  node,
  index,
  open,
}: {
  definition: FeatureDefinition;
  feature: string;
  rules: NodeFor<typeof structure>['fields']['rules'];
  node: NodeFor<typeof rule>;
  index: number;
  /** Whether it starts open, which is for a rule that was just added. */
  open: boolean;
}) {
  const { manifest } = useScope();
  const { fields } = node;
  const how = useSignalValue(fields.how.value);
  const name = useSignalValue(fields.id.value);
  const parts = useSignalValue(fields.parts.controls);
  const value = useSignalValue(node.value);
  return (
    <SortableItem index={index}>
      <Collapsible defaultOpen={open}>
        <div className="flex items-start gap-1 py-3 pr-4 pl-2">
          <SortableHandle label={`Move rule ${index + 1}`} />
          <h3 className="min-w-0 flex-1">
            <CollapsibleTrigger className="group flex w-full cursor-pointer items-start gap-2 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="flex min-h-7 flex-wrap items-center gap-2">
                  <Badge variant="secondary">Rule {index + 1}</Badge>
                  <span className="min-w-0 font-medium text-sm wrap-anywhere">{name}</span>
                </span>
                <span className="text-muted-foreground text-sm wrap-anywhere group-aria-expanded:hidden">
                  {ruleInWords(value, feature, definition, manifest.attributes)}
                </span>
              </span>
              <ChevronDownIcon className="mt-1.5 size-4 shrink-0 text-muted-foreground transition-transform group-aria-expanded:rotate-180" />
            </CollapsibleTrigger>
          </h3>
        </div>
        <CollapsibleContent hiddenUntilFound role="group" aria-label={`Rule ${index + 1}`}>
          <div className="flex flex-col gap-4 border-t p-4">
            <TextField node={fields.id} label="Name" />
            <When
              attributes={manifest.attributes}
              node={fields.when}
              legend="Who is meant. Without a condition, everyone"
            />
            <SelectField
              node={fields.how}
              label="What they get"
              options={[
                ['value', 'All of them get one value'],
                ['share', 'A share of them gets one value'],
                ['split', 'Several values, each for a share'],
              ]}
            />
            {how !== 'split' && (
              <FieldGrid>
                <Value definition={definition} node={fields.value} />
                {how === 'share' && (
                  <TextField node={fields.percent} label="Percent" inputMode="decimal" />
                )}
              </FieldGrid>
            )}
            {how === 'split' && (
              <>
                {parts.map((item, i) => (
                  <FieldGrid key={item.id} className="items-end">
                    <Value
                      definition={definition}
                      node={item.fields.value}
                      label={`Value ${i + 1}`}
                    />
                    <TextField
                      node={item.fields.percent}
                      label={`Percent ${i + 1}`}
                      inputMode="decimal"
                    />
                    <Button
                      variant="ghost"
                      className="justify-self-start"
                      onClick={() => fields.parts.remove(item.id, { source: 'user' })}
                    >
                      <Trash2Icon />
                      Remove value {i + 1}
                    </Button>
                  </FieldGrid>
                ))}
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start"
                  onClick={() =>
                    fields.parts.add(
                      { value: fields.value.value.peek(), percent: '0' },
                      { source: 'user' },
                    )
                  }
                >
                  <PlusIcon />
                  Add value
                </Button>
              </>
            )}
            <Disclosure title="Time and assignment">
              <FieldGroup>
                <FieldGrid>
                  <DateTimeField node={fields.start} label="From" />
                  <DateTimeField node={fields.end} label="Until" />
                </FieldGrid>
                {how !== 'value' && (
                  <>
                    <SelectField
                      node={fields.identity}
                      label="Keep the choice stable for"
                      options={[
                        ['subjectId', 'each user'],
                        ['anonymousId', 'each visitor'],
                        ['tenantId', 'each tenant'],
                      ]}
                    />
                    <TextField
                      node={fields.key}
                      label="Name of the assignment"
                      hint={`Decides who is chosen, so a change chooses other people. Without one it is ${feature}.${name}.`}
                    />
                    <FieldGrid>
                      <TextField
                        node={fields.holdoutKey}
                        label="Holdout"
                        hint="People in it get no rollout that names it."
                      />
                      <TextField
                        node={fields.holdoutPercent}
                        label="Percent held out"
                        inputMode="decimal"
                      />
                    </FieldGrid>
                  </>
                )}
              </FieldGroup>
            </Disclosure>
            <Button
              variant="outline"
              className="self-end"
              aria-label={`Remove rule ${index + 1}`}
              onClick={() => rules.remove(node.id, { source: 'user' })}
            >
              <Trash2Icon />
              Remove
            </Button>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </SortableItem>
  );
}

interface EditorProps {
  readonly feature: string;
  readonly definition: FeatureDefinition;
  readonly policy: ControlPolicy;
  /** Segments that are only in the change request. */
  readonly proposed?: Segments | undefined;
  readonly submit: string;
  readonly save: (policy: ControlPolicy) => Promise<unknown>;
  /** Inputs about the change itself. */
  readonly children: ReactNode;
}

function Editor({ initial, ...props }: EditorProps & { initial: PolicyForm }) {
  const { feature, definition, proposed, submit, save, children } = props;
  const { manifest, tenant, segments } = useScope();
  const known = useLoadKnown();
  // Everybody could read who is in a list, so a public feature cannot use one.
  const all = { ...segments, ...proposed };
  const usable = Object.keys(all).filter(
    (name) => definition.visibility !== 'client-resolved' || !hasList(all, name),
  );
  const model = useForm(() =>
    form({
      structure,
      initialValue: () => structuredClone(initial),
      mode: 'submit',
      schema: reading((input: PolicyForm) =>
        readPolicy(feature, input, definition, manifest.attributes),
      ),
    }),
  );
  const { fields } = model;
  const everyone = useSignalValue(fields.everyone.value);
  const rules = useSignalValue(fields.rules.controls);
  const [saved] = useState(() => new Set(rules.map(({ id }) => id)));
  const same = everyone === 'assign' || everyone === 'enforce';
  const choices =
    tenant === undefined
      ? [
          ['rules', `Rules decide, otherwise the default (${say(definition.default)})`] as const,
          ['assign', 'Everyone gets the same value'] as const,
          ...(definition.authority?.server || initial.everyone === 'enforce'
            ? [['enforce', 'Everyone gets the same value, whatever tenants choose'] as const]
            : []),
        ]
      : [
          ['rules', 'As the project decides'] as const,
          ['deny', 'Nobody in this tenant has it'] as const,
          ...(definition.authority?.tenant === 'assign'
            ? [['assign', 'Everyone in this tenant gets the same value'] as const]
            : []),
        ];
  return (
    <KnownValues value={known}>
      <SegmentNames value={usable}>
        <Form model={model} submit={submit} save={save}>
          <SelectField node={fields.everyone} label="Who gets what" options={choices} />
          {same && <Value definition={definition} node={fields.value} />}
          {tenant === undefined && (
            <>
              {same && rules.length > 0 && (
                <Muted>
                  The rules below are kept, but have no effect while everyone gets one value.
                </Muted>
              )}
              <Sortable
                aria-label="Rules"
                onMove={(from, to) => fields.rules.move(from, to, { source: 'user' })}
              >
                {rules.map((node, index) => (
                  <RuleEditor
                    key={node.id}
                    {...{ definition, feature, node, index }}
                    open={!saved.has(node.id)}
                    rules={fields.rules}
                  />
                ))}
              </Sortable>
              <Button
                variant="outline"
                className="self-start"
                onClick={() =>
                  fields.rules.add(
                    newRule(
                      definition,
                      fields.rules.value.peek().map(({ id }) => id),
                    ),
                    { source: 'user' },
                  )
                }
              >
                <PlusIcon />
                Add rule
              </Button>
              <Muted>
                The first rule that gives somebody a value wins.
                {usable.length < Object.keys(all).length &&
                  ' Segments with a list of people are not offered, because applications decide this feature by themselves and everybody can read its rules.'}
              </Muted>
              <Disclosure title="Limits for the whole feature">
                <FieldGroup>
                  <When
                    attributes={manifest.attributes}
                    node={fields.eligibility}
                    legend="Only available if"
                  />
                  <When
                    attributes={manifest.attributes}
                    node={fields.entitlement}
                    legend="Needs an entitlement, so an application can offer an upgrade"
                  />
                  <FieldGrid>
                    <DateTimeField node={fields.start} label="Available from" />
                    <DateTimeField node={fields.end} label="Available until" />
                  </FieldGrid>
                  <SelectField
                    node={fields.lifecycle}
                    label="Stage"
                    options={[['', 'As stated for the feature'], ...stages]}
                    hint="Only a description. It changes no decision."
                  />
                </FieldGroup>
              </Disclosure>
            </>
          )}
          {children}
        </Form>
      </SegmentNames>
    </KnownValues>
  );
}

function JsonEditor({ policy, submit, save, children }: EditorProps) {
  const model = useForm(() =>
    form({
      structure: group({ policy: text() }),
      initialValue: () => ({ policy: JSON.stringify(policy, null, 2) }),
      mode: 'submit',
      schema: reading(
        ({ policy }: { policy: string }) => readJson(policy, ['policy']) as ControlPolicy,
      ),
    }),
  );
  return (
    <Form model={model} submit={submit} save={save}>
      <AreaField
        node={model.fields.policy}
        label="Policy as JSON"
        rows={12}
        hint="This policy has parts that the inputs cannot show."
      />
      {children}
    </Form>
  );
}

function KillSwitch({ feature }: { feature: string }) {
  const { client, kills, can, reload, tenant, environment } = useScope();
  const kill = own(kills, feature);
  const act = async (killed: boolean, reason: string, until?: number) => {
    await client.emergency({
      feature,
      killed,
      reason,
      ...(until === undefined ? {} : { untilMs: until }),
    });
    await reload();
  };
  return (
    <Section title="Kill switch">
      <p>
        {kill
          ? `Switched off${kill.untilMs === undefined ? '' : ` until ${time(kill.untilMs)}`}. Publishing and rolling back do not change that.`
          : 'Not used. It makes the feature unavailable at once, without a review.'}
      </p>
      {can('emergency') &&
        (kill ? (
          <Ask
            label="Lift the kill switch"
            title={`Let ${feature} work again`}
            act={(reason) => act(false, reason)}
          >
            <p>The published rules for {tenant ?? environment} apply again at once.</p>
          </Ask>
        ) : (
          <Ask
            label="Switch off now"
            title={`Switch off ${feature}`}
            tone="destructive"
            extra={tenant === undefined && <DateTime name="until" label="Until (optional)" />}
            act={(reason, data) => act(true, reason, readTime(String(data.get('until') ?? ''), []))}
          >
            <p>
              Everyone in {tenant ?? environment} gets the safe value as soon as their application
              has the new revision.
            </p>
          </Ask>
        ))}
    </Section>
  );
}

function PolicySection({
  feature,
  definition,
}: {
  feature: string;
  definition: FeatureDefinition;
}) {
  const { client, content, newest, can, href, manifest, approvals } = useScope();
  const about = useRef<HTMLFieldSetElement>(null);
  const [plan, setPlan] = useState('');
  const { match } = useRoute();
  const draftId = match.queryParamMap.get('draft') ?? undefined;
  const drafts = useLoad(href('drafts'), () => client.drafts());
  if (!can('draft'))
    return (
      <Section title="Rules">
        <ul className="flex flex-col gap-1 text-sm">
          {describe(own(content, feature)).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <Muted>You can read these rules, but not change them.</Muted>
      </Section>
    );
  if (!drafts.value) return <Problem error={drafts.error} />;
  const draft = drafts.value.find((one) => one.id === draftId);
  const features = draft?.content ?? content;
  const policy = own(features, feature) ?? {};
  const known = policyForm(feature, policy, definition, manifest.attributes);
  const save = async (next: ControlPolicy) => {
    const all: PolicyMap = { ...features, [feature]: next };
    const rest = Object.fromEntries(
      Object.entries(all).filter(([key, one]) => key !== feature || Object.keys(one).length > 0),
    );
    const base = newest?.contentRevision ?? 0;
    const at = readTime(plan, []);
    const form = about.current?.form;
    const text = readAbout(form ? new FormData(form) : new FormData());
    const saved: Draft = draft
      ? await client.updateDraft(draft.id, draft.digest, rest, draft.base, text)
      : await client.createDraft(rest, base, text);
    if (at !== undefined)
      await client.schedule(saved.id, at, text.title || `Change ${feature}`, saved.digest);
    await navigate(href(`change-requests/${encodeURIComponent(saved.id)}`));
  };
  const props = {
    feature,
    definition,
    policy,
    proposed: draft?.segments,
    save,
    submit: draft
      ? 'Save in the change request'
      : plan
        ? 'Save and plan'
        : 'Save as a change request',
    children: (
      <div className="border-t pt-6">
        <FieldSet ref={about}>
          <FieldLegend>About this change</FieldLegend>
          <AboutFields draft={draft} />
          {!draft && approvals === 0 && can('publish') && (
            <DateTime
              label="Publish it by itself (optional)"
              hint="Nobody has to approve changes here, so it can be planned at once."
              value={plan}
              onChange={setPlan}
            />
          )}
        </FieldSet>
      </div>
    ),
  };
  return (
    <Section
      title="Rules"
      hint="A change becomes a change request first. Nothing is published yet."
    >
      {drafts.value.length > 0 && (
        <Choice
          label="Edit"
          value={draft?.id ?? ''}
          onChange={(next) =>
            void navigate(
              href(`features/${encodeURIComponent(feature)}`, next ? { draft: next } : {}),
            )
          }
          options={[
            ['', 'What is published, as a new change request'],
            ...drafts.value.map((one) => [one.id, nameOf(one)] as const),
          ]}
        />
      )}
      {known ? (
        <Editor key={draft?.digest ?? 'new'} {...props} initial={known} />
      ) : (
        <JsonEditor key={draft?.digest ?? 'new'} {...props} />
      )}
    </Section>
  );
}

export function Feature() {
  const { manifest, newest, kills, href, project, environment, defines, tenant } = useScope();
  const { match } = useRoute();
  const feature = match.params.feature ?? '';
  const stale = useStale().get(feature);
  const definition = own(manifest.features, feature);
  if (!definition)
    return (
      <>
        <PageHeader description="This feature does not exist.">{feature}</PageHeader>
        {Object.hasOwn(kills, feature) && <KillSwitch feature={feature} />}
      </>
    );
  const link = (key: string) => (
    <RouterLink href={href(`features/${encodeURIComponent(key)}`)}>{key}</RouterLink>
  );
  const needs = definition.requires ?? [];
  const neededBy = Object.entries(manifest.features).flatMap(([key, { requires = [] }]) =>
    requires
      .filter((one) => one.feature === feature)
      .map(({ equals }) => ({ feature: key, equals })),
  );
  const { group: exclusion, requiredCapabilities: capabilities = [] } = definition;
  return (
    <>
      <PageHeader
        description={definition.description}
        actions={
          <>
            <RouterLink
              className={buttonVariants({ variant: 'outline' })}
              href={projectHref(project, `/test?environment=${encodeURIComponent(environment)}`)}
            >
              <TestTubeIcon />
              Test
            </RouterLink>
            {defines && (
              <RouterLink
                className={buttonVariants({ variant: 'outline' })}
                href={projectHref(project, `/features/${encodeURIComponent(feature)}`)}
              >
                <PencilIcon />
                Edit feature
              </RouterLink>
            )}
          </>
        }
      >
        {feature}
      </PageHeader>
      <Card>
        <CardContent>
          <Facts
            facts={[
              [
                'Now',
                <Rollout
                  key="now"
                  summary={summarize(
                    definition,
                    own(inEffect(newest), feature),
                    own(kills, feature),
                    Date.now(),
                  )}
                />,
              ],
              [
                'Kind',
                definition.kind === 'variant'
                  ? definition.variants.join(', ')
                  : kinds[definition.kind],
              ],
              ['Default', say(definition.default)],
              ['When unavailable', say(definition.safeDefault)],
              [
                'Decided by',
                <RouterLink key="visibility" href={projectHref(project, '/visibility')}>
                  {visibilityOf(definition).name}
                </RouterLink>,
              ],
              ...(definition.labs
                ? [
                    [
                      'In Labs as',
                      <RouterLink key="labs" href={projectHref(project, '/labs')}>
                        {definition.labs.label}
                      </RouterLink>,
                    ] as const,
                  ]
                : []),
              ...(capabilities.length ? [['Needs', capabilities.join(', ')] as const] : []),
              ...(definition.lifecycle ? [['Stage', definition.lifecycle] as const] : []),
              ...(definition.owner ? [['Owner', definition.owner] as const] : []),
              ...(stale
                ? [
                    [
                      'Needs attention',
                      <span key="stale" className="text-destructive">
                        {stale}
                      </span>,
                    ] as const,
                  ]
                : []),
            ]}
          />
        </CardContent>
      </Card>
      {tenant === undefined && <ReleaseNote {...{ project, feature }} />}
      {tenant === undefined && <Schedule feature={feature} />}
      <KillSwitch feature={feature} />
      {tenant === undefined && <FeatureHealth feature={feature} />}
      {(needs.length > 0 || neededBy.length > 0 || exclusion) && (
        <Section
          title="Dependencies"
          actions={
            <RouterLink className="text-sm" href={projectHref(project, '/relations')}>
              All relations
            </RouterLink>
          }
        >
          <ul className="flex flex-col gap-1 text-sm">
            {needs.map((one) => (
              <li key={one.feature}>
                Needs {link(one.feature)} to be {say(one.equals)}
              </li>
            ))}
            {neededBy.map((one) => (
              <li key={one.feature}>
                {link(one.feature)} needs this feature to be {say(one.equals)}
              </li>
            ))}
            {exclusion && (
              <li>
                Only one feature of the group “{exclusion.name}” is active. This one has priority{' '}
                {exclusion.priority}.
              </li>
            )}
          </ul>
        </Section>
      )}
      <PolicySection key={`${feature} ${tenant}`} feature={feature} definition={definition} />
    </>
  );
}
