import type { FeatureDefinition } from '@joinbud/gate';
import { staleFeatures } from '@joinbud/gate/analysis';
import { RouterLink } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Card } from '@joinbud/ui/card';
import { Filters } from '@joinbud/ui/filters';
import { SearchInput } from '@joinbud/ui/form-fields';
import { Muted, PageHeader, RowIcon } from '@joinbud/ui/page';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@joinbud/ui/table';
import { cn } from '@joinbud/ui/utils';
import {
  BracesIcon,
  CircleDotIcon,
  HashIcon,
  MilestoneIcon,
  ShapesIcon,
  SplitIcon,
  ToggleLeftIcon,
  TypeIcon,
  UserIcon,
} from 'lucide-react';
import { useState } from 'react';
import { NewFeature } from './definition.tsx';
import { choices, fits, useFilters } from './filter.ts';
import { Nothing, nameLink } from './kit.tsx';
import { own, type Summary, summarize } from './policy.ts';
import { inEffect } from './repeats.ts';
import { useScope } from './scope.tsx';
import { staleReasons } from './words.ts';

/** The switch of a feature: how far its knob is depends on how many people get it. */
export function Rollout({ summary }: { summary: Summary }) {
  const { share = 0, off } = summary;
  return (
    <span className={cn('inline-flex items-center gap-2', off && 'text-destructive')}>
      <svg viewBox="0 0 34 18" aria-hidden="true" className="w-8 shrink-0">
        <rect
          className={off ? 'fill-destructive' : 'fill-muted-foreground'}
          x="1"
          y="1"
          width="32"
          height="16"
          rx="8"
        />
        <rect
          className="fill-primary"
          x="1"
          y="1"
          width={share ? 16 + (16 * share) / 100 : 0}
          height="16"
          rx="8"
        />
        <circle className="fill-card" cx={9 + (16 * share) / 100} cy="9" r="5.5" />
      </svg>
      {summary.text}
    </span>
  );
}

export const kinds: Readonly<Record<FeatureDefinition['kind'], string>> = {
  boolean: 'on or off',
  variant: 'variants',
  string: 'text',
  number: 'number',
  json: 'structured',
};

/** A round icon for the kind of a feature. */
export function KindIcon({ kind }: Pick<FeatureDefinition, 'kind'>) {
  const Icon = {
    boolean: ToggleLeftIcon,
    variant: SplitIcon,
    string: TypeIcon,
    number: HashIcon,
    json: BracesIcon,
  }[kind];
  return (
    <RowIcon>
      <Icon />
    </RowIcon>
  );
}

const rollouts = [
  ['everyone', 'On for everyone'],
  ['some', 'On for some'],
  ['nobody', 'Off'],
  ['killed', 'Switched off'],
  ['stale', 'Needs attention'],
] as const;

/** What features can be narrowed by, wherever there is a list of them. */
export const featureFields = (features: readonly FeatureDefinition[]) => [
  { key: 'kind', label: 'Kind', icon: <ShapesIcon />, options: Object.entries(kinds) },
  {
    key: 'stage',
    label: 'Stage',
    icon: <MilestoneIcon />,
    options: choices(features.map(({ lifecycle }) => lifecycle)),
  },
  {
    key: 'owner',
    label: 'Owner',
    icon: <UserIcon />,
    options: choices(features.map(({ owner }) => owner)),
  },
];
export const fitsFeature = (
  { kind, stage, owner }: Readonly<Record<string, readonly string[]>>,
  definition: FeatureDefinition,
) =>
  fits(kind, definition.kind) && fits(stage, definition.lifecycle) && fits(owner, definition.owner);

/** Features that need attention, with the reasons. A tenant has no such list of its own. */
export function useStale() {
  const { manifest, newest, tenant } = useScope();
  if (tenant !== undefined) return new Map<string, string>();
  const config = newest?.config as Parameters<typeof staleFeatures>[2];
  return new Map(
    staleFeatures(manifest, Date.now(), config).map(({ feature, reasons }) => [
      feature,
      reasons.map((reason) => staleReasons[reason]).join(', '),
    ]),
  );
}

export function Features() {
  const { manifest, newest, kills, tenant, project, environment, defines, href, reload } =
    useScope();
  const [text, setText] = useState('');
  const [chosen, setChosen] = useFilters(['rollout', 'kind', 'stage', 'owner']);
  const stale = useStale();
  const live = inEffect(newest);
  const now = Date.now();
  const all = Object.entries(manifest.features).filter(
    ([, definition]) => tenant === undefined || definition.authority?.tenant,
  );
  const rolloutOf = (key: string, definition: FeatureDefinition) => {
    const { share = 0, off } = summarize(definition, own(live, key), own(kills, key), now);
    return off ? 'killed' : share >= 100 ? 'everyone' : share > 0 ? 'some' : 'nobody';
  };
  const shown = all.filter(
    ([key, definition]) =>
      `${key} ${definition.description ?? ''} ${definition.owner ?? ''}`
        .toLowerCase()
        .includes(text.trim().toLowerCase()) &&
      fitsFeature(chosen, definition) &&
      fits(chosen.rollout, rolloutOf(key, definition), stale.has(key) ? 'stale' : undefined),
  );
  return (
    <>
      <PageHeader actions={defines && <NewFeature project={project} done={reload} />}>
        Features in {tenant ?? environment}
      </PageHeader>
      {all.length === 0 ? (
        <Nothing icon={<ToggleLeftIcon />} title="No features">
          <p>
            {tenant === undefined
              ? 'There are no features yet. Create one here, or import the ones of your code in the settings of the project.'
              : 'No feature gives tenants a choice. Allow it where the feature is described.'}
          </p>
          {defines && (
            <RouterLink href={`/p/${encodeURIComponent(project)}/features`}>
              Features of {project}
            </RouterLink>
          )}
        </Nothing>
      ) : (
        <>
          <Filters
            fields={[
              {
                key: 'rollout',
                label: 'Who gets it',
                icon: <CircleDotIcon />,
                options: rollouts,
              },
              ...featureFields(all.map(([, definition]) => definition)),
            ]}
            values={chosen}
            onChange={setChosen}
          >
            <SearchInput
              label="Find a feature"
              className="min-w-48 flex-1"
              value={text}
              onChange={setText}
            />
          </Filters>
          <Card className="py-0">
            <Table aria-label="Features">
              <TableHeader>
                <TableRow>
                  <TableHead>Feature</TableHead>
                  <TableHead className="max-md:hidden">Kind</TableHead>
                  <TableHead className="max-md:hidden">Stage</TableHead>
                  <TableHead className="max-md:hidden">Owner</TableHead>
                  <TableHead>Who gets it</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map(([key, definition]) => (
                  <TableRow key={key}>
                    <TableCell className="min-w-40 whitespace-normal">
                      <div className="flex items-center gap-3">
                        <KindIcon kind={definition.kind} />
                        <div className="min-w-0">
                          <RouterLink
                            className={nameLink}
                            href={href(`features/${encodeURIComponent(key)}`)}
                          >
                            {key}
                          </RouterLink>
                          <Muted>{definition.description}</Muted>
                          {stale.has(key) && (
                            <Badge variant="warning" className="mt-1">
                              {stale.get(key)}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground max-md:hidden">
                      {kinds[definition.kind]}
                    </TableCell>
                    <TableCell className="max-md:hidden">
                      {definition.lifecycle && (
                        <Badge variant="secondary">{definition.lifecycle}</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground max-md:hidden">
                      {definition.owner}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <Rollout
                        summary={summarize(
                          definition,
                          own(live, key),
                          Object.hasOwn(kills, key) ? kills[key] : undefined,
                          now,
                        )}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          {shown.length === 0 && <Muted>No feature matches.</Muted>}
        </>
      )}
    </>
  );
}
