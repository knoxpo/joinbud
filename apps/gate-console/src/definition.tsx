// The form that defines a feature.
import { array, field, form, group, type NodeFor } from '@joinbud/forms';
import { useField } from '@joinbud/forms/react';
import type { FeatureDefinition, FeatureManifest, VariantMetadata } from '@joinbud/gate';
import { useSignalValue } from '@joinbud/react';
import { useRoute } from '@joinbud/react/router';
import { Button } from '@joinbud/ui/button';
import { Card, CardContent } from '@joinbud/ui/card';
import { Checkbox } from '@joinbud/ui/checkbox';
import { DateTimeField } from '@joinbud/ui/date-time';
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@joinbud/ui/field';
import { AreaField, CheckField, Segments, SelectField, TextField } from '@joinbud/ui/form-fields';
import { Disclosure, FieldGrid, Muted, PageHeader, Section } from '@joinbud/ui/page';
import { SuggestField, TagsField } from '@joinbud/ui/suggest';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import { condition, When } from './condition.tsx';
import { stages } from './feature.tsx';
import { Ask, Create, Form, need, Problem, reading, Show, useForm } from './kit.tsx';
import { KnownValues, useKnown, useLoadKnown } from './known.ts';
import { navigate } from './navigate.ts';
import {
  type Attributes,
  type ConditionForm,
  conditionForm,
  InputError,
  own,
  readCondition,
  readJson,
  readNumber,
  readTime,
  readValue,
  timeText,
  valueText,
} from './policy.ts';
import { type Stored, useDefinitions, useProject, Warning } from './project.tsx';
import { projectHref } from './scope.tsx';
import { permanent, visibilities } from './words.ts';

const text = () => field<string>();

interface DefinitionForm {
  key: string;
  kind: string;
  description: string;
  owner: string;
  lifecycle: string;
  visibility: string;
  variants: readonly string[];
  schema: string;
  default: string;
  safeDefault: string;
  tenant: string;
  user: boolean;
  server: boolean;
  requires: { feature: string; equals: string }[];
  review: string;
  purpose: readonly string[];
  tags: readonly string[];
  permanent: boolean;
  links: string;
  capabilities: readonly string[];
  /** Capabilities of single variants. */
  needs: { variant: string; capabilities: readonly string[] }[];
  group: string;
  priority: string;
  active: readonly string[];
  bootstrap: string;
  onExpired: string;
  allowed: readonly string[];
  maxBytes: string;
  min: string;
  max: string;
  integer: boolean;
  labs: boolean;
  label: string;
  about: string;
  optIn: string;
  optOut: string;
  channels: readonly string[];
  who: ConditionForm;
  notes: string;
  feedback: string;
  graduated: boolean;
}
const texts = () => field<readonly string[]>();
const definitionStructure = group({
  key: text(),
  kind: text(),
  description: text(),
  owner: text(),
  lifecycle: text(),
  visibility: text(),
  variants: texts(),
  schema: text(),
  default: text(),
  safeDefault: text(),
  tenant: text(),
  user: field<boolean>(),
  server: field<boolean>(),
  requires: array(group({ feature: text(), equals: text() })),
  review: text(),
  purpose: field<readonly string[]>(),
  tags: texts(),
  permanent: field<boolean>(),
  links: text(),
  capabilities: texts(),
  needs: array(group({ variant: text(), capabilities: texts() })),
  group: text(),
  priority: text(),
  active: texts(),
  bootstrap: text(),
  onExpired: text(),
  allowed: texts(),
  maxBytes: text(),
  min: text(),
  max: text(),
  integer: field<boolean>(),
  labs: field<boolean>(),
  label: text(),
  about: text(),
  optIn: text(),
  optOut: text(),
  channels: texts(),
  who: condition,
  notes: text(),
  feedback: text(),
  graduated: field<boolean>(),
});

/** What other features of the project have, such as their owners. */
const used = (
  features: FeatureManifest['features'],
  read: (definition: FeatureDefinition) => string | readonly string[],
) => [...new Set(Object.values(features).flatMap(read))].sort();

const emptyDefinition: FeatureDefinition = {
  kind: 'boolean',
  default: false,
  safeDefault: false,
  visibility: 'client-resolved',
};

export function definitionForm(
  key: string,
  definition: FeatureDefinition,
  attributes: Attributes,
): DefinitionForm {
  const { labs } = definition;
  const limits = definition.kind === 'number' ? definition.schema : undefined;
  const lengths = definition.kind === 'string' ? definition.schema : undefined;
  const metadata = (definition.kind === 'variant' && definition.variantMetadata) || {};
  return {
    key,
    kind: definition.kind,
    description: definition.description ?? '',
    owner: definition.owner ?? '',
    lifecycle: definition.lifecycle ?? '',
    visibility: definition.visibility ?? 'server-only',
    variants: definition.kind === 'variant' ? definition.variants : ['control', 'treatment'],
    schema:
      definition.kind === 'json'
        ? JSON.stringify(definition.schema, null, 2)
        : '{ "type": "object", "properties": {} }',
    default: valueText(definition, definition.default),
    safeDefault: valueText(definition, definition.safeDefault),
    tenant: definition.authority?.tenant ?? '',
    user: definition.authority?.user !== undefined,
    server: definition.authority?.server !== undefined,
    requires: (definition.requires ?? []).map(({ feature, equals }) => ({
      feature,
      equals: String(equals),
    })),
    review: timeText(definition.reviewAtMs),
    purpose: definition.purpose ?? [],
    tags: (definition.tags ?? []).filter((tag) => tag !== permanent),
    permanent: definition.tags?.includes(permanent) ?? false,
    links: (definition.links ?? []).join('\n'),
    capabilities: definition.requiredCapabilities ?? [],
    needs: Object.entries(metadata).flatMap(([variant, { requiredCapabilities = [] }]) =>
      requiredCapabilities.length ? [{ variant, capabilities: requiredCapabilities }] : [],
    ),
    group: definition.group?.name ?? '',
    priority: String(definition.group?.priority ?? 1),
    active: definition.group?.activeVariants ?? [],
    bootstrap: definition.bootstrap ?? '',
    onExpired: definition.onExpired ?? '',
    allowed: lengths?.enum ?? [],
    maxBytes: String(lengths?.maxBytes ?? ''),
    min: String(limits?.min ?? ''),
    max: String(limits?.max ?? ''),
    integer: limits?.integer ?? false,
    labs: labs !== undefined,
    label: labs?.label ?? '',
    about: labs?.description ?? '',
    optIn: labs?.optInVariant ?? 'treatment',
    optOut: labs?.optOutVariant ?? 'control',
    channels: labs?.channels ?? [],
    who: conditionForm(labs?.eligibility, attributes),
    notes: labs?.releaseNotesUrl ?? '',
    feedback: labs?.feedbackUrl ?? '',
    graduated: labs?.graduated ?? false,
  };
}

const starts: Readonly<Record<string, string>> = {
  boolean: 'false',
  number: '0',
  json: '{}',
  string: '',
  variant: 'control',
};

/** Only these can be chosen by users, and exclude each other. */
const isSwitch = (kind: string) => kind === 'boolean' || kind === 'variant';

function readLabs(input: DefinitionForm, variants: readonly string[], attributes: Attributes) {
  if (!input.labs || !isSwitch(input.kind)) return {};
  need(input, 'label');
  const variant = (name: 'optIn' | 'optOut') => {
    if (variants.includes(input[name])) return input[name];
    throw new InputError([name], 'Enter one of the variants.');
  };
  if (input.kind === 'variant' && variant('optIn') === variant('optOut'))
    throw new InputError(['optOut'], 'Enter another variant than for opting in.');
  const channels = input.channels;
  const eligibility = readCondition(input.who, attributes, ['who']);
  const optional = (name: string, text: string) => (text.trim() ? { [name]: text.trim() } : {});
  return {
    labs: {
      label: input.label.trim(),
      ...optional('description', input.about),
      ...(input.kind === 'variant'
        ? { optInVariant: input.optIn, optOutVariant: input.optOut }
        : {}),
      ...(channels.length ? { channels } : {}),
      ...(eligibility ? { eligibility } : {}),
      ...optional('releaseNotesUrl', input.notes),
      ...optional('feedbackUrl', input.feedback),
      ...(input.graduated ? { graduated: true } : {}),
    },
  };
}

function readGroup(input: DefinitionForm, variants: readonly string[]) {
  const name = input.group.trim();
  if (!name || !isSwitch(input.kind)) return {};
  const priority = readNumber(input.priority, ['priority']);
  if (!Number.isInteger(priority)) throw new InputError(['priority'], 'Enter a whole number.');
  if (input.kind === 'boolean') return { group: { name, priority } };
  const activeVariants = input.active;
  if (!activeVariants.length || activeVariants.some((one) => !variants.includes(one)))
    throw new InputError(['active'], 'Enter one or more of the variants.');
  return { group: { name, priority, activeVariants } };
}

/** Limits of a text or a number. */
function readLimits(input: DefinitionForm) {
  const number = (name: 'min' | 'max' | 'maxBytes') =>
    input[name].trim() ? { [name]: readNumber(input[name], [name]) } : {};
  const allowed = input.allowed;
  const schema =
    input.kind === 'number'
      ? { ...number('min'), ...number('max'), ...(input.integer ? { integer: true } : {}) }
      : input.kind === 'string'
        ? { ...(allowed.length ? { enum: allowed } : {}), ...number('maxBytes') }
        : {};
  return Object.keys(schema).length ? { schema } : {};
}

function readMetadata(
  input: DefinitionForm,
  old: FeatureDefinition,
  variants: readonly string[],
): object {
  const metadata: Record<string, VariantMetadata> = {};
  // The form does not show which variants are deprecated.
  for (const [name, { deprecated }] of Object.entries(
    (old.kind === 'variant' && old.variantMetadata) || {},
  ))
    if (deprecated && variants.includes(name)) metadata[name] = { deprecated };
  input.needs.forEach(({ variant, capabilities }, i) => {
    if (!variants.includes(variant))
      throw new InputError(['needs', i, 'variant'], 'Enter one of the variants.');
    metadata[variant] = { ...metadata[variant], requiredCapabilities: capabilities };
  });
  return Object.keys(metadata).length ? { variantMetadata: metadata } : {};
}

export function readDefinition(
  input: DefinitionForm,
  old: FeatureDefinition,
  { features, attributes }: FeatureManifest,
): FeatureDefinition {
  const variants = input.variants;
  const labs = readLabs(input, variants, attributes);
  const shape = {
    kind: input.kind,
    ...(input.kind === 'variant' ? { variants, ...readMetadata(input, old, variants) } : {}),
    ...readLimits(input),
    ...(input.kind === 'json' ? { schema: readJson(input.schema, ['schema']) } : {}),
  } as FeatureDefinition;
  const value = (name: 'default' | 'safeDefault') => {
    if (input.kind === 'variant' && !variants.includes(input[name]))
      throw new InputError([name], 'Enter one of the variants.');
    return readValue(shape, input[name], [name]);
  };
  const authority = {
    ...(input.tenant ? { tenant: input.tenant } : {}),
    // The engine refuses Labs without it.
    ...((input.user && isSwitch(input.kind)) || 'labs' in labs
      ? { user: 'eligible-preference' }
      : {}),
    ...(input.server ? { server: 'enforce' } : {}),
  };
  const reviewAtMs = readTime(input.review, ['review']);
  const requires = input.requires.map(({ feature, equals }, i) => {
    const needed = own(features, feature);
    if (!needed) throw new InputError(['requires', i, 'feature'], 'Choose a feature.');
    return { feature, equals: readValue(needed, equals, ['requires', i, 'equals']) };
  });
  const tags = [...new Set([...input.tags, ...(input.permanent ? [permanent] : [])])];
  const { capabilities } = input;
  const links = input.links.split(/\s+/).filter(Boolean);
  // Fields that the form does not show stay as they are.
  const {
    description: _d,
    owner: _o,
    lifecycle: _l,
    visibility: _v,
    authority: _a,
    requires: _r,
    reviewAtMs: _t,
    labs: _labs,
    group: _group,
    requiredCapabilities: _capabilities,
    bootstrap: _bootstrap,
    onExpired: _expired,
    purpose: _purpose,
    tags: _tags,
    links: _links,
    schema: _schema,
    variantMetadata: _metadata,
    ...rest
  } = old as FeatureDefinition & { schema?: unknown; variantMetadata?: unknown };
  return {
    ...rest,
    ...shape,
    default: value('default'),
    safeDefault: input.kind === 'boolean' ? false : value('safeDefault'),
    ...(input.description.trim() ? { description: input.description.trim() } : {}),
    ...(input.owner.trim() ? { owner: input.owner.trim() } : {}),
    ...(input.lifecycle ? { lifecycle: input.lifecycle } : {}),
    ...(input.visibility === 'server-only' && !old.visibility
      ? {}
      : { visibility: input.visibility }),
    ...(Object.keys(authority).length ? { authority } : {}),
    ...(requires.length ? { requires } : {}),
    ...(reviewAtMs === undefined ? {} : { reviewAtMs }),
    ...labs,
    ...readGroup(input, variants),
    ...(capabilities.length ? { requiredCapabilities: capabilities } : {}),
    ...(input.bootstrap ? { bootstrap: input.bootstrap } : {}),
    ...(input.onExpired ? { onExpired: input.onExpired } : {}),
    ...(input.purpose.length ? { purpose: input.purpose } : {}),
    ...(tags.length ? { tags } : {}),
    ...(links.length ? { links } : {}),
  } as FeatureDefinition;
}

type Fields = NodeFor<typeof definitionStructure>['fields'];

function VisibilityField({ node }: { node: Fields['visibility'] }) {
  const value = useSignalValue(node.value) as keyof typeof visibilities;
  return (
    <SelectField
      node={node}
      label="Who decides it"
      hint={`What a client receives: ${visibilities[value].client}`}
      options={Object.entries(visibilities).map(([key, { name }]) => [key, name] as const)}
    />
  );
}

const purposes = [
  'release',
  'experiment',
  'operational',
  'entitlement',
  'labs',
  'product',
  'developer',
  'infrastructure',
  'migration',
];
function PurposeField({ node }: { node: Fields['purpose'] }) {
  const { control, value, write } = useField(node);
  return (
    <FieldSet>
      <FieldLegend variant="label">Purpose</FieldLegend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2">
        {purposes.map((name) => (
          <Field key={name} orientation="horizontal">
            <Checkbox
              id={`${control.id}-${name}`}
              checked={value.includes(name)}
              disabled={control.disabled}
              onCheckedChange={(on) =>
                write(on ? [...value, name] : value.filter((one) => one !== name))
              }
            />
            <FieldLabel htmlFor={`${control.id}-${name}`} className="font-normal">
              {name}
            </FieldLabel>
          </Field>
        ))}
      </div>
    </FieldSet>
  );
}

/** One of the variants, as they stand in the form. */
function VariantField({
  fields,
  node,
  ...rest
}: {
  fields: Fields;
  node: Fields['optIn'];
  label: string;
  hint?: string;
}) {
  const variants = useSignalValue(fields.variants.value);
  const now = useSignalValue(node.value);
  return (
    <SelectField
      node={node}
      {...rest}
      options={[...new Set([...variants, now])].map((name) => [name, name || 'Choose'] as const)}
    />
  );
}

/** The value that another feature must have. */
function EqualsField({
  node,
  label,
  needed,
}: {
  node: Fields['optIn'];
  label: string;
  needed: FeatureDefinition | undefined;
}) {
  if (needed?.kind === 'boolean')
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
  return (
    <SuggestField
      node={node}
      label={label}
      known={needed?.kind === 'variant' ? needed.variants : []}
    />
  );
}

function LabsFields({
  fields,
  attributes,
  variant,
  on,
}: {
  fields: Fields;
  attributes: Attributes;
  variant: boolean;
  on: boolean;
}) {
  const known = useKnown();
  const visibility = useSignalValue(fields.visibility.value);
  return (
    <FieldSet className="rounded-lg border p-4">
      <FieldLegend variant="label" className="float-left mb-0">
        Labs
      </FieldLegend>
      <CheckField
        node={fields.labs}
        label="Offer it in Labs, where users switch it on or off for themselves"
      />
      {on && (
        <>
          {visibility === 'server-only' && (
            <p className="text-sm text-destructive">
              It is never listed while it stays on the server. Change who decides it.
            </p>
          )}
          <TextField node={fields.label} label="Name for users" />
          <TextField node={fields.about} label="Explanation for users" />
          {variant && (
            <FieldGrid>
              <VariantField fields={fields} node={fields.optIn} label="Variant when they opt in" />
              <VariantField
                fields={fields}
                node={fields.optOut}
                label="Variant when they opt out"
              />
            </FieldGrid>
          )}
          <TagsField
            node={fields.channels}
            label="Only in these channels"
            hint="For example beta. Without any, in all of them."
            known={known.channel}
          />
          <When node={fields.who} legend="Who may choose" attributes={attributes} />
          <FieldGrid>
            <TextField node={fields.notes} label="Link to release notes" />
            <TextField node={fields.feedback} label="Link for feedback" />
          </FieldGrid>
          <CheckField
            node={fields.graduated}
            label="It is finished: leave the list and ignore stored choices"
          />
        </>
      )}
    </FieldSet>
  );
}

function GroupFields({
  fields,
  features,
  feature,
  variant,
}: {
  fields: Fields;
  features: FeatureManifest['features'];
  feature: string | undefined;
  variant: boolean;
}) {
  const name = useSignalValue(fields.group.value).trim();
  const variants = useSignalValue(fields.variants.value);
  const others = Object.entries(features).flatMap(([key, { group }]) =>
    key !== feature && name && group?.name === name ? [`${key} (${group.priority})`] : [],
  );
  return (
    <FieldSet className="rounded-lg border p-4">
      <FieldLegend variant="label" className="float-left mb-0">
        Excludes other features
      </FieldLegend>
      <FieldGrid>
        <SuggestField
          node={fields.group}
          label="Exclusion group"
          known={used(features, ({ group }) => group?.name ?? [])}
          hint="Of the features in one group, only one is active at a time."
        />
        {name && (
          <TextField
            node={fields.priority}
            label="Priority"
            hint="The largest one wins."
            inputMode="decimal"
          />
        )}
      </FieldGrid>
      {name && variant && (
        <TagsField
          node={fields.active}
          label="Variants that count as active"
          hint="Without the safe one."
          known={variants}
        />
      )}
      {name && (
        <Muted>
          {others.length ? `Also in it: ${others.join(', ')}` : 'No other feature is in it.'}
        </Muted>
      )}
    </FieldSet>
  );
}

function CapabilityFields({ fields, variant }: { fields: Fields; variant: boolean }) {
  const needs = useSignalValue(fields.needs.controls);
  const known = useKnown().capabilities;
  return (
    <FieldSet className="rounded-lg border p-4">
      <FieldLegend variant="label" className="float-left mb-0">
        Capabilities
      </FieldLegend>
      <TagsField
        node={fields.capabilities}
        label="Needed for the feature"
        hint="What the application must be able to do, for example webgpu. Without it, the feature is unavailable."
        known={known}
      />
      {variant && (
        <>
          {needs.map((item, i) => (
            <FieldGrid key={item.id} className="items-end">
              <VariantField fields={fields} node={item.fields.variant} label={`Variant ${i + 1}`} />
              <TagsField node={item.fields.capabilities} label={`Needs ${i + 1}`} known={known} />
              <Button
                variant="ghost"
                className="justify-self-start"
                onClick={() => fields.needs.remove(item.id, { source: 'user' })}
              >
                <Trash2Icon />
                Remove variant {i + 1}
              </Button>
            </FieldGrid>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => fields.needs.add({ variant: '', capabilities: [] }, { source: 'user' })}
          >
            <PlusIcon />
            Add for a variant
          </Button>
          <Muted>Who lacks a capability of a variant gets the safe value instead.</Muted>
        </>
      )}
    </FieldSet>
  );
}

function DefinitionEditor({
  feature,
  stored: { definitions, digest },
  save,
  done,
}: {
  feature?: string | undefined;
  stored: Stored;
  save: (definitions: FeatureManifest, digest: string) => Promise<void>;
  done: () => Promise<unknown>;
}) {
  const { features, attributes } = definitions;
  const old = feature === undefined ? undefined : own(features, feature);
  const model = useForm(() =>
    form({
      structure: definitionStructure,
      initialValue: () => definitionForm(feature ?? '', old ?? emptyDefinition, attributes),
      mode: 'submit',
      schema: reading((input: DefinitionForm) => {
        const key = input.key.trim();
        if (!/^[a-z][a-zA-Z0-9_]*(\.[a-z][a-zA-Z0-9_]*)*$/.test(key))
          throw new InputError(
            ['key'],
            'Start with a small letter. Use letters, digits, _ and dots.',
          );
        if (feature === undefined && Object.hasOwn(features, key))
          throw new InputError(['key'], 'This feature exists.');
        return { key, definition: readDefinition(input, old ?? emptyDefinition, definitions) };
      }),
    }),
  );
  const { fields } = model;
  const kind = useSignalValue(fields.kind.value);
  const requires = useSignalValue(fields.requires.controls);
  const needed = useSignalValue(fields.requires.value);
  const labs = useSignalValue(fields.labs.value);
  const known = useLoadKnown();
  const variant = kind === 'variant';
  const others = Object.keys(features).filter((key) => key !== feature);
  const value = (name: 'default' | 'safeDefault', label: string, hint: string) =>
    kind === 'boolean' ? (
      <SelectField
        node={fields[name]}
        label={label}
        hint={hint}
        options={[
          ['false', 'Off'],
          ['true', 'On'],
        ]}
      />
    ) : kind === 'json' ? (
      <AreaField node={fields[name]} label={label} hint={hint} />
    ) : variant ? (
      <VariantField fields={fields} node={fields[name]} label={label} hint={hint} />
    ) : (
      <TextField node={fields[name]} label={label} hint={hint} />
    );
  return (
    <KnownValues value={known}>
      <Form
        model={model}
        submit={feature === undefined ? 'Create feature' : 'Save feature'}
        save={async ({ key, definition }) => {
          await save({ ...definitions, features: { ...features, [key]: definition } }, digest);
          await done();
        }}
      >
        {feature === undefined && (
          <>
            <TextField
              node={fields.key}
              label="Key"
              hint="The name in your code, for example checkout.express."
            />
            <Segments
              label="Kind"
              value={kind}
              onChange={(next) => {
                fields.kind.setValue(next, { source: 'user' });
                fields.default.setValue(starts[next] ?? '', { source: 'user' });
                fields.safeDefault.setValue(starts[next] ?? '', { source: 'user' });
              }}
              options={[
                ['boolean', 'On or off'],
                ['variant', 'Variants'],
                ['string', 'Text'],
                ['number', 'Number'],
                ['json', 'JSON'],
              ]}
            />
          </>
        )}
        <TextField node={fields.description} label="Description" />
        {variant && <TagsField node={fields.variants} label="Variants" />}
        {kind === 'json' && <AreaField node={fields.schema} label="Schema" rows={6} />}
        <FieldGrid>
          {value('default', 'Default', 'What people get when no rule applies.')}
          {kind !== 'boolean' &&
            value('safeDefault', 'Safe value', 'What people get when the feature is unavailable.')}
        </FieldGrid>
        {kind === 'number' && (
          <>
            <FieldGrid>
              <TextField node={fields.min} label="Smallest" inputMode="decimal" />
              <TextField node={fields.max} label="Largest" inputMode="decimal" />
            </FieldGrid>
            <CheckField node={fields.integer} label="Whole numbers only" />
          </>
        )}
        {kind === 'string' && (
          <FieldGrid>
            <TagsField
              node={fields.allowed}
              label="Allowed texts"
              hint="Without any, every text is allowed."
            />
            <TextField node={fields.maxBytes} label="Longest, in bytes" inputMode="decimal" />
          </FieldGrid>
        )}
        <VisibilityField node={fields.visibility} />
        <FieldGrid>
          <SuggestField
            node={fields.owner}
            label="Owner"
            known={used(features, ({ owner }) => owner ?? [])}
          />
          <SelectField
            node={fields.lifecycle}
            label="Stage"
            options={[['', 'Not stated'], ...stages]}
          />
          <DateTimeField node={fields.review} label="Review on" />
        </FieldGrid>
        <FieldSet className="rounded-lg border p-4">
          <FieldLegend variant="label" className="float-left mb-0">
            Who else may decide
          </FieldLegend>
          <SelectField
            node={fields.tenant}
            label="Tenants"
            options={[
              ['', 'may not change it'],
              ['restrict', 'may deny it to their users'],
              ['assign', 'may deny it or choose a value'],
            ]}
          />
          {isSwitch(kind) && !labs && (
            <CheckField node={fields.user} label="Users may choose it for themselves" />
          )}
          <CheckField
            node={fields.server}
            label="Rules may force a value on everyone, whatever tenants choose"
          />
        </FieldSet>
        {isSwitch(kind) && (
          <LabsFields fields={fields} attributes={attributes} variant={variant} on={labs} />
        )}
        <FieldSet className="rounded-lg border p-4">
          <FieldLegend variant="label" className="float-left mb-0">
            Needs other features
          </FieldLegend>
          {requires.map((item, i) => (
            <FieldGrid key={item.id} className="items-end">
              <SelectField
                node={item.fields.feature}
                label={`Feature ${i + 1}`}
                options={[['', 'Choose'], ...others]}
              />
              <EqualsField
                node={item.fields.equals}
                label={`Value ${i + 1}`}
                needed={own(features, needed[i]?.feature ?? '')}
              />
              <Button
                variant="ghost"
                className="justify-self-start"
                onClick={() => fields.requires.remove(item.id, { source: 'user' })}
              >
                <Trash2Icon />
                Remove feature {i + 1}
              </Button>
            </FieldGrid>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            disabled={!others.length}
            onClick={() => fields.requires.add({ feature: '', equals: 'true' }, { source: 'user' })}
          >
            <PlusIcon />
            Add feature
          </Button>
        </FieldSet>
        {isSwitch(kind) && (
          <GroupFields fields={fields} features={features} feature={feature} variant={variant} />
        )}
        <CapabilityFields fields={fields} variant={variant} />
        <Disclosure title="Without a configuration">
          <FieldGrid>
            <SelectField
              node={fields.bootstrap}
              label="Before the first one arrives"
              options={[
                ['', 'As the engine decides'],
                ['default', 'Use the default'],
                ['unavailable', 'Wait, and be unavailable'],
              ]}
            />
            <SelectField
              node={fields.onExpired}
              label="When it has expired"
              options={[
                ['', 'Not stated, so unavailable'],
                ['unavailable', 'Be unavailable'],
                ['last-known-good', 'Keep working as before'],
              ]}
            />
          </FieldGrid>
        </Disclosure>
        <CheckField
          node={fields.permanent}
          label="It stays for good"
          hint="Lifecycle never asks to remove it. For example a kill switch, or something people pay for."
        />
        <Disclosure title="Purpose, tags and links">
          <FieldGroup>
            <PurposeField node={fields.purpose} />
            <TagsField
              node={fields.tags}
              label="Tags"
              known={used(features, ({ tags = [] }) => tags.filter((tag) => tag !== permanent))}
            />
            <AreaField node={fields.links} label="Links, one on each line" rows={2} />
          </FieldGroup>
        </Disclosure>
        <Warning />
      </Form>
    </KnownValues>
  );
}

/** Defines a feature, beside the page that lists them. */
export function NewFeature({ project, done }: { project: string; done: () => Promise<unknown> }) {
  return (
    <Create
      label="New feature"
      tone="default"
      compact
      hint="What your code asks for. It changes nothing until you publish rules for it."
    >
      <NewDefinition project={project} done={done} />
    </Create>
  );
}

function NewDefinition({ project, done }: { project: string; done: () => Promise<unknown> }) {
  const { loaded, save } = useDefinitions(project);
  const { value: stored, error } = loaded;
  if (stored)
    return <DefinitionEditor key={stored.digest} stored={stored} save={save} done={done} />;
  return <div className="p-6">{error ? <Problem error={error} /> : <Muted>Loading…</Muted>}</div>;
}

export function DefinitionPage() {
  const { project = '', feature = '' } = useRoute().match.params;
  const defines = useProject().project?.defines;
  const { loaded, save } = useDefinitions(project);
  return (
    <>
      <PageHeader>{feature}</PageHeader>
      <Show loaded={loaded}>
        {(stored) =>
          !own(stored.definitions.features, feature) ? (
            <p>This feature does not exist.</p>
          ) : (
            <>
              {!defines && (
                <Muted>You can read this. Organization admins of the project can change it.</Muted>
              )}
              <Card>
                <CardContent>
                  <fieldset disabled={!defines} className="min-w-0">
                    <DefinitionEditor
                      key={stored.digest}
                      feature={feature}
                      stored={stored}
                      save={save}
                      done={() => navigate(projectHref(project, '/features'))}
                    />
                  </fieldset>
                </CardContent>
              </Card>
              {defines && (
                <Section title="Remove">
                  <Ask
                    label="Remove feature"
                    title={`Remove ${feature}`}
                    reason={null}
                    tone="destructive"
                    act={async () => {
                      const { [feature]: _, ...features } = stored.definitions.features;
                      await save({ ...stored.definitions, features }, stored.digest);
                      await navigate(projectHref(project, '/features'));
                    }}
                  >
                    <p>
                      This is refused while published rules or kill switches use it. Remove the code
                      that asks for the feature first.
                    </p>
                  </Ask>
                </Section>
              )}
            </>
          )
        }
      </Show>
    </>
  );
}
