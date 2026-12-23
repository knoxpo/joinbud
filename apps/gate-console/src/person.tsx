// Describes somebody to decide features for, in a native form.
import type { FeatureManifest } from '@joinbud/gate';
import { DateTime } from '@joinbud/ui/date-time';
import { Choice, LabelledField } from '@joinbud/ui/form-fields';
import { Input } from '@joinbud/ui/input';
import { Disclosure, FieldGrid } from '@joinbud/ui/page';
import { useId, useState } from 'react';
import { attributeNames, InputError, readTime, say, time, timeText } from './policy.ts';
import type { Miss, Person } from './trial.ts';

const list = (text: string) => text.split(',').flatMap((part) => part.trim() || []);
const texts = ['subjectId', 'anonymousId', 'tenantId', 'channel'] as const;

/** @throws {@link InputError} */
export function readPerson(data: FormData, manifest: FeatureManifest): Person {
  const read = (name: string) => String(data.get(name) ?? '').trim();
  const attributes = Object.entries(manifest.attributes).flatMap(([name, type]) => {
    const text = read(`attribute.${name}`);
    if (!text) return [];
    if (type === 'number' && !Number.isFinite(Number(text)))
      throw new InputError([], `Enter a number for ${name}.`);
    const value =
      type === 'number'
        ? Number(text)
        : type === 'boolean'
          ? text === 'true'
          : type === 'string[]'
            ? list(text)
            : text;
    return [[name, value] as const];
  });
  const preferences = Object.keys(manifest.features).flatMap((key) => {
    const text = read(`choice.${key}`);
    return text ? [[key, JSON.parse(text)] as const] : [];
  });
  const nowMs = readTime(read('time'), []);
  const capabilities = list(read('capabilities'));
  return {
    context: {
      ...Object.fromEntries(texts.flatMap((name) => (read(name) ? [[name, read(name)]] : []))),
      ...(capabilities.length ? { capabilities } : {}),
      ...(attributes.length ? { attributes: Object.fromEntries(attributes) } : {}),
      ...(nowMs === undefined ? {} : { nowMs }),
    },
    ...(preferences.length ? { preferences: Object.fromEntries(preferences) } : {}),
  };
}

/** A person in a few words. */
export function sayPerson({ context, preferences = {} }: Person): string {
  const { capabilities, attributes = {}, nowMs } = context;
  const parts = [
    ...texts.flatMap((name) =>
      context[name] === undefined ? [] : [`${attributeNames[name]} ${context[name]}`],
    ),
    ...Object.entries(attributes).map(([name, value]) => `${name} ${say(value)}`),
    ...(capabilities ? [`able to do ${capabilities.join(', ')}`] : []),
    ...Object.entries(preferences).map(([key, value]) => `chose ${key} ${say(value)}`),
    ...(nowMs === undefined ? [] : [`on ${time(nowMs)}`]),
  ];
  return parts.join(', ') || 'Somebody unknown';
}

/** What a test expects, and what it gets. */
export const Misses = ({ misses }: { misses: readonly Miss[] }) =>
  misses.map(({ feature, expected, actual }) => (
    <p key={feature} className="text-sm text-destructive">
      {feature} is {actual === null ? 'unknown' : say(actual)}, and should be {say(expected)}
    </p>
  ));

export function PersonFields({
  manifest,
  tenants,
  person: { context, preferences = {} } = { context: {} },
  everything,
}: {
  manifest: FeatureManifest;
  /** The tenants to choose from, or null for none. */
  tenants: readonly string[] | null;
  person?: Person | undefined;
  /** Also the time, and what they chose in Labs. */
  everything?: boolean;
}) {
  const id = useId();
  const [when, setWhen] = useState(timeText(context.nowMs));
  const choices = Object.entries(manifest.features).filter(
    ([, { authority, labs }]) => authority?.user && !labs?.graduated,
  );
  const input = (name: string, label: string, value: unknown, hint?: string) => (
    <LabelledField key={name} id={`${id}-${name}`} label={label} hint={hint}>
      <Input
        id={`${id}-${name}`}
        name={name}
        defaultValue={Array.isArray(value) ? value.join(', ') : String(value ?? '')}
      />
    </LabelledField>
  );
  return (
    <>
      <FieldGrid className="w-full">
        {input('subjectId', 'User', context.subjectId)}
        {tenants && (
          <Choice
            label="Tenant"
            name="tenantId"
            defaultValue={context.tenantId ?? ''}
            options={[
              ['', 'None'],
              ...new Set([...tenants, ...(context.tenantId ? [context.tenantId] : [])]),
            ]}
          />
        )}
        {Object.entries(manifest.attributes).map(([name, type]) => {
          const value = context.attributes?.[name];
          return type === 'boolean' ? (
            <Choice
              key={name}
              label={name}
              name={`attribute.${name}`}
              defaultValue={String(value ?? '')}
              options={[
                ['', 'unknown'],
                ['true', 'yes'],
                ['false', 'no'],
              ]}
            />
          ) : (
            input(
              `attribute.${name}`,
              name,
              value,
              type === 'string[]' ? 'Values, separated by commas' : undefined,
            )
          );
        })}
      </FieldGrid>
      <Disclosure title="More about them" defaultOpen={everything ?? false}>
        <FieldGrid className="w-full">
          {input('anonymousId', 'Visitor', context.anonymousId)}
          {input('channel', 'Channel', context.channel)}
          {input(
            'capabilities',
            'Capabilities',
            context.capabilities,
            'Values, separated by commas',
          )}
          {everything && (
            <DateTime name="time" label="Time, if not now" value={when} onChange={setWhen} />
          )}
          {everything &&
            choices.map(([key, definition]) => (
              <Choice
                key={key}
                label={`Their choice for ${key}`}
                name={`choice.${key}`}
                defaultValue={
                  Object.hasOwn(preferences, key) ? JSON.stringify(preferences[key]) : ''
                }
                options={[
                  ['', 'None'],
                  ...(definition.kind === 'variant' ? definition.variants : [true, false]).map(
                    (value) => [JSON.stringify(value), say(value)] as const,
                  ),
                ]}
              />
            ))}
        </FieldGrid>
      </Disclosure>
    </>
  );
}
