import { array, field, form, group, type NodeFor } from '@joinbud/forms';
import type { FeatureDefinition } from '@joinbud/gate';
import type { PolicyMap } from '@joinbud/gate/analysis';
import type { Draft } from '@joinbud/gate-server/control';
import { useSignalValue } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Button, buttonVariants } from '@joinbud/ui/button';
import { Card, CardContent } from '@joinbud/ui/card';
import { FieldGroup, FieldLegend, FieldSet } from '@joinbud/ui/field';
import { AreaField, Choice, LabelledField, SelectField, TextField } from '@joinbud/ui/form-fields';
import { Input } from '@joinbud/ui/input';
import {
  Actions,
  Disclosure,
  Facts,
  FieldGrid,
  Muted,
  PageHeader,
  Section,
} from '@joinbud/ui/page';
import { ArrowDownIcon, ArrowUpIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useLoad } from './api.ts';
import { kinds, Rollout, useStale } from './features.tsx';
import { Ask, Form, Problem, reading, useForm } from './kit.tsx';
import { navigate } from './navigate.ts';
import {
  attributeNames,
  attributesOf,
  type ControlPolicy,
  describe,
  newRule,
  operators,
  operatorsFor,
  type PolicyForm,
  policyForm,
  readJson,
  readPolicy,
  readTime,
  say,
  summarize,
  time,
} from './policy.ts';
import { useScope } from './scope.tsx';

const text = () => field<string>();
const comparison = group({ attribute: text(), op: text(), value: text(), negate: text() });
const condition = group({ mode: text(), items: array(comparison), json: text() });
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

function Value({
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
    <TextField node={node} label={label} />
  );
}

function Comparison({ node, remove }: { node: NodeFor<typeof comparison>; remove: () => void }) {
  const { manifest } = useScope();
  const { attribute, op, value, negate } = node.fields;
  const name = useSignalValue(attribute.value);
  const operator = useSignalValue(op.value);
  const type = manifest.attributes[name];
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(8.5rem,100%),1fr))] items-end gap-3 rounded-lg bg-muted/50 p-3">
      <SelectField
        node={negate}
        label="Match"
        options={[
          ['', 'if'],
          ['not', 'if not'],
        ]}
      />
      <SelectField
        node={attribute}
        label="Attribute"
        options={attributesOf(manifest.attributes).map(
          (key) => [key, attributeNames[key] ?? key] as const,
        )}
      />
      <SelectField
        node={op}
        label="Comparison"
        options={[...new Set([...operatorsFor(manifest.attributes, name), operator])].map(
          (key) => [key, operators[key] ?? key] as const,
        )}
      />
      {operator !== 'exists' &&
        (type === 'boolean' ? (
          <SelectField
            node={value}
            label="Value"
            options={[
              ['', 'Choose'],
              ['true', 'yes'],
              ['false', 'no'],
            ]}
          />
        ) : (
          <TextField
            node={value}
            label={operator === 'in' ? 'Values, separated by commas' : 'Value'}
          />
        ))}
      <Button variant="ghost" className="justify-self-start" onClick={remove}>
        <Trash2Icon />
        Remove condition
      </Button>
    </div>
  );
}

function When({ node, legend }: { node: NodeFor<typeof condition>; legend: string }) {
  const mode = useSignalValue(node.fields.mode.value);
  const items = useSignalValue(node.fields.items.controls);
  const add = () =>
    node.fields.items.add(
      { attribute: 'subjectId', op: 'eq', value: '', negate: '' },
      { source: 'user' },
    );
  return (
    <FieldSet>
      <FieldLegend variant="label">{legend}</FieldLegend>
      {mode === 'json' ? (
        <AreaField
          node={node.fields.json}
          label="Condition as JSON"
          hint="This condition is nested, which the inputs cannot show."
        />
      ) : (
        <>
          {items.length > 1 && (
            <SelectField
              node={node.fields.mode}
              label="Combine"
              options={[
                ['all', 'All conditions must hold'],
                ['any', 'One condition is enough'],
              ]}
            />
          )}
          {items.map((item) => (
            <Comparison
              key={item.id}
              node={item}
              remove={() => node.fields.items.remove(item.id, { source: 'user' })}
            />
          ))}
          <Button variant="outline" size="sm" className="self-start" onClick={add}>
            <PlusIcon />
            Add condition
          </Button>
        </>
      )}
    </FieldSet>
  );
}

function RuleEditor({
  definition,
  feature,
  rules,
  node,
  index,
}: {
  definition: FeatureDefinition;
  feature: string;
  rules: NodeFor<typeof structure>['fields']['rules'];
  node: NodeFor<typeof rule>;
  index: number;
}) {
  const { fields } = node;
  const how = useSignalValue(fields.how.value);
  const name = useSignalValue(fields.id.value);
  const parts = useSignalValue(fields.parts.controls);
  const count = useSignalValue(rules.controls).length;
  const move = (to: number) => rules.move(index, to, { source: 'user' });
  return (
    <li>
      <FieldSet className="rounded-lg border p-4">
        <FieldLegend className="float-left mb-0 flex w-full items-center gap-2">
          <Badge variant="secondary">Rule {index + 1}</Badge>
          <span className="min-w-0 flex-1">{name}</span>
        </FieldLegend>
        <Actions className="-mt-1 gap-1">
          <Button
            variant="outline"
            size="sm"
            aria-label={`Move rule ${index + 1} up`}
            disabled={index === 0}
            onClick={() => move(index - 1)}
          >
            <ArrowUpIcon />
            Up
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-label={`Move rule ${index + 1} down`}
            disabled={index === count - 1}
            onClick={() => move(index + 1)}
          >
            <ArrowDownIcon />
            Down
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Remove rule ${index + 1}`}
            onClick={() => rules.remove(node.id, { source: 'user' })}
          >
            <Trash2Icon />
            Remove
          </Button>
        </Actions>
        <TextField node={fields.id} label="Name" />
        <When node={fields.when} legend="Who is meant. Without a condition, everyone" />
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
                <Value definition={definition} node={item.fields.value} label={`Value ${i + 1}`} />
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
              <TextField node={fields.start} label="From" type="datetime-local" />
              <TextField node={fields.end} label="Until" type="datetime-local" />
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
      </FieldSet>
    </li>
  );
}

interface EditorProps {
  readonly feature: string;
  readonly definition: FeatureDefinition;
  readonly policy: ControlPolicy;
  readonly submit: string;
  readonly save: (policy: ControlPolicy) => Promise<unknown>;
}

function Editor({ initial, ...props }: EditorProps & { initial: PolicyForm }) {
  const { feature, definition, submit, save } = props;
  const { manifest, tenant } = useScope();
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
          <ol className="flex flex-col gap-4 empty:hidden" aria-label="Rules">
            {rules.map((node, index) => (
              <RuleEditor
                key={node.id}
                {...{ definition, feature, node, index }}
                rules={fields.rules}
              />
            ))}
          </ol>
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
          <Muted>The first rule that gives somebody a value wins.</Muted>
          <Disclosure title="Limits for the whole feature">
            <FieldGroup>
              <When node={fields.eligibility} legend="Only available if" />
              <When
                node={fields.entitlement}
                legend="Needs an entitlement, so an application can offer an upgrade"
              />
              <FieldGrid>
                <TextField node={fields.start} label="Available from" type="datetime-local" />
                <TextField node={fields.end} label="Available until" type="datetime-local" />
              </FieldGrid>
              <SelectField
                node={fields.lifecycle}
                label="Stage"
                options={[['', 'As in the definition'], ...stages]}
                hint="Only a description. It changes no decision."
              />
            </FieldGroup>
          </Disclosure>
        </>
      )}
    </Form>
  );
}

function JsonEditor({ policy, submit, save }: EditorProps) {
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
    </Form>
  );
}

export const own = <T,>(map: { readonly [key: string]: T }, key: string) =>
  Object.hasOwn(map, key) ? map[key] : undefined;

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
            extra={
              tenant === undefined && (
                <LabelledField id="until" label="Until (optional)">
                  <Input id="until" name="until" type="datetime-local" />
                </LabelledField>
              )
            }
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
  const { client, content, newest, can, href, manifest } = useScope();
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
    const saved: Draft = draft
      ? await client.updateDraft(draft.id, draft.digest, rest, draft.base)
      : await client.createDraft(rest, base);
    await navigate(href(`drafts/${encodeURIComponent(saved.id)}`));
  };
  const props = {
    feature,
    definition,
    policy,
    save,
    submit: draft ? 'Save in the draft' : 'Save as a draft',
  };
  return (
    <Section title="Rules" hint="A change becomes a draft first. Nothing is published yet.">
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
            ['', 'What is published, as a new draft'],
            ...drafts.value.map(
              (one) =>
                [one.id, `Draft ${one.id.slice(0, 8)} by ${one.authors.join(', ')}`] as const,
            ),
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
  const { manifest, content, kills, href, project, defines, tenant } = useScope();
  const { match } = useRoute();
  const feature = match.params.feature ?? '';
  const stale = useStale().get(feature);
  const definition = own(manifest.features, feature);
  if (!definition)
    return (
      <>
        <PageHeader description="This feature has no definition.">{feature}</PageHeader>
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
  const { group: exclusion } = definition;
  return (
    <>
      <PageHeader
        description={definition.description}
        actions={
          defines && (
            <RouterLink
              className={buttonVariants({ variant: 'outline' })}
              href={`/p/${encodeURIComponent(project)}/definitions/${encodeURIComponent(feature)}`}
            >
              <PencilIcon />
              Edit definition
            </RouterLink>
          )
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
                    own(content, feature),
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
                'Seen by',
                definition.visibility === 'client-resolved'
                  ? 'servers and applications of users'
                  : 'servers only',
              ],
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
      <KillSwitch feature={feature} />
      {(needs.length > 0 || neededBy.length > 0 || exclusion) && (
        <Section title="Dependencies">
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
