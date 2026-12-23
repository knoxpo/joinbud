// Values that a project already uses, to suggest them where somebody types one.
import type { FeatureManifest } from '@joinbud/gate';
import type { PolicyMap } from '@joinbud/gate/analysis';
import { useInject, useSignalValue } from '@joinbud/react';
import { useRoute } from '@joinbud/react/router';
import { createContext, useContext } from 'react';
import { Projects, Session, useLoad } from './api.ts';
import { orNothing } from './scope.tsx';
import type { SavedTest } from './trial.ts';
import { unlessDenied } from './usage.tsx';

/** Values by the attribute they belong to, such as `plan` or `channel`. */
export type Known = Readonly<Record<string, readonly string[]>>;

/** Collects them from conditions, from what features need, and from people in saved tests. */
export function knownValues(
  start: Known,
  manifests: readonly FeatureManifest[],
  policies: readonly PolicyMap[],
  people: readonly Pick<SavedTest, 'context'>[],
): Known {
  const known = new Map(Object.entries(start).map(([name, values]) => [name, new Set(values)]));
  const add = (name: string, value: unknown) => {
    for (const one of Array.isArray(value) ? value : [value]) {
      if (typeof one !== 'string' && typeof one !== 'number') continue;
      const values = known.get(name) ?? new Set();
      known.set(name, values.add(String(one)));
    }
  };
  const walk = (part: unknown): void => {
    if (typeof part !== 'object' || part === null) return;
    const { attribute, value } = part as { attribute?: unknown; value?: unknown };
    if (typeof attribute === 'string') add(attribute, value);
    else Object.values(part).forEach(walk);
  };
  policies.forEach(walk);
  for (const { features } of manifests)
    for (const { labs, requiredCapabilities, ...definition } of Object.values(features)) {
      walk(labs?.eligibility);
      add('channel', labs?.channels);
      add('capabilities', requiredCapabilities);
      if (definition.kind === 'variant')
        for (const variant of Object.values(definition.variantMetadata ?? {}))
          add('capabilities', variant.requiredCapabilities);
    }
  for (const { attributes = {}, nowMs: _, ...rest } of people.map(({ context }) => context))
    for (const [name, value] of Object.entries({ ...rest, ...attributes })) add(name, value);
  return Object.fromEntries(
    [...known].map(([name, values]) => [
      name,
      [...values].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    ]),
  );
}

export const KnownValues = createContext<Known>({});
export const useKnown = () => useContext(KnownValues);

/** Loads them for the project of the address. Until then, and on failure, there are none. */
// ponytail: leaves out rules of tenants; read them too if their values are missed.
export function useLoadKnown(): Known {
  const session = useInject(Session);
  const overview = useSignalValue(useInject(Projects).value);
  const name = useRoute().match.params.project ?? '';
  const project = overview?.projects.find((one) => one.name === name);
  const environments = project?.environments.map((one) => one.name) ?? [];
  const tenants = project?.tenants ?? [];
  const { value } = useLoad(JSON.stringify(['known', name, environments, tenants]), async () => {
    const parts = await Promise.all(
      environments.map(async (environment) => {
        const client = session.client({ project: name, environment });
        const path = ['projects', name, 'environments', environment, 'tests'];
        const load = async () => {
          const [manifest, config, tests] = await Promise.all([
            client.manifest(),
            client.config().catch(orNothing),
            session.send<SavedTest[]>('GET', `/admin/${path.map(encodeURIComponent).join('/')}`),
          ]);
          const newest = config && (await client.revision(config.revision));
          return { manifest, content: newest?.content ?? {}, tests };
        };
        return load().catch(unlessDenied);
      }),
    );
    const read = parts.flatMap((part) => part ?? []);
    return knownValues(
      { environment: environments, tenantId: tenants },
      read.map(({ manifest }) => manifest),
      read.map(({ content }) => content),
      read.flatMap(({ tests }) => tests),
    );
  });
  return value ?? {};
}
