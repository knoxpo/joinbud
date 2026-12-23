// Describes somebody to decide features for, in a native form.
import type { FeatureManifest } from '@joinbud/gate';
import { DateTime } from '@joinbud/ui/date-time';
import { Choice } from '@joinbud/ui/form-fields';
import { Disclosure, FieldGrid } from '@joinbud/ui/page';
import { Suggest, Tags } from '@joinbud/ui/suggest';
import { useState } from 'react';
import { useLoadKnown } from './known.ts';
import { attributeNames, InputError, readTime, say, time, timeText } from './policy.ts';
import type { Miss, Person } from './trial.ts';

const texts = ['subjectId', 'anonymousId', 'tenantId', 'channel'] as const;

/** @throws {@link InputError} */
export function readPerson(data: FormData, manifest: FeatureManifest): Person {
  const read = (name: string) => String(data.get(name) ?? '').trim();
  const list = (name: string) => data.getAll(name).map(String);
  const attributes = Object.entries(manifest.attributes).flatMap(
    ([name, type]): (readonly [string, string | number | boolean | readonly string[]])[] => {
      if (type === 'string[]') {
        const values = list(`attribute.${name}`);
        return values.length ? [[name, values] as const] : [];
      }
      const text = read(`attribute.${name}`);
      if (!text) return [];
      if (type === 'number' && !Number.isFinite(Number(text)))
        throw new InputError([], `Enter a number for ${name}.`);
      const value = type === 'number' ? Number(text) : type === 'boolean' ? text === 'true' : text;
      return [[name, value] as const];
    },
  );
  const preferences = Object.keys(manifest.features).flatMap((key) => {
    const text = read(`choice.${key}`);
    return text ? [[key, JSON.parse(text)] as const] : [];
  });
  const nowMs = readTime(read('time'), []);
  const capabilities = list('capabilities');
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
  const all = useLoadKnown();
  const [when, setWhen] = useState(timeText(context.nowMs));
  const choices = Object.entries(manifest.features).filter(
    ([, { authority, labs }]) => authority?.user && !labs?.graduated,
  );
  /** One value, or several for a list. */
  const input = (name: string, value: unknown, label = name, field = name, many = false) => {
    const known = Object.hasOwn(all, name) ? all[name] : undefined;
    return many ? (
      <Tags
        key={field}
        name={field}
        {...{ label, known }}
        defaultValue={Array.isArray(value) ? value.map(String) : []}
      />
    ) : (
      <Suggest key={field} name={field} {...{ label, known }} defaultValue={String(value ?? '')} />
    );
  };
  return (
    <>
      <FieldGrid className="w-full">
        {input('subjectId', context.subjectId, 'User')}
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
            input(name, value, name, `attribute.${name}`, type === 'string[]')
          );
        })}
      </FieldGrid>
      <Disclosure title="More about them" defaultOpen={everything ?? false}>
        <FieldGrid className="w-full">
          {input('anonymousId', context.anonymousId, 'Visitor')}
          {input('channel', context.channel, 'Channel')}
          {input('capabilities', context.capabilities, 'Capabilities', 'capabilities', true)}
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
