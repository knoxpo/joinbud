import type { FeatureDefinition } from '@joinbud/gate';
import { staleFeatures } from '@joinbud/gate/analysis';
import { RouterLink } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { buttonVariants } from '@joinbud/ui/button';
import { Card } from '@joinbud/ui/card';
import { Choice, LabelledField } from '@joinbud/ui/form-fields';
import { Input } from '@joinbud/ui/input';
import { Muted, PageHeader } from '@joinbud/ui/page';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@joinbud/ui/table';
import { cn } from '@joinbud/ui/utils';
import { PlusIcon, ToggleLeftIcon } from 'lucide-react';
import { useState } from 'react';
import { Nothing, nameLink } from './kit.tsx';
import { type Summary, summarize } from './policy.ts';
import { useScope } from './scope.tsx';
import { staleReasons } from './words.ts';

/** The switch of a feature: how far its knob is depends on how many people get it. */
export function Rollout({ summary }: { summary: Summary }) {
  const { share = 0, off } = summary;
  return (
    <span className={cn('inline-flex items-center gap-2', off && 'text-destructive')}>
      <svg viewBox="0 0 34 18" aria-hidden="true" className="w-8 shrink-0">
        <rect
          className={off ? 'fill-destructive' : 'fill-input'}
          x="1"
          y="1"
          width="32"
          height="16"
          rx="8"
        />
        <rect
          className="fill-amber-700 dark:fill-amber-500"
          x="1"
          y="1"
          width={share ? 16 + (16 * share) / 100 : 0}
          height="16"
          rx="8"
        />
        <circle className="fill-white" cx={9 + (16 * share) / 100} cy="9" r="5.5" />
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
  const { manifest, content, kills, tenant, project, environment, defines, href } = useScope();
  const [text, setText] = useState('');
  const [only, setOnly] = useState('all');
  const stale = useStale();
  const now = Date.now();
  const all = Object.entries(manifest.features).filter(
    ([, definition]) => tenant === undefined || definition.authority?.tenant,
  );
  const shown = all.filter(
    ([key, { description = '', owner = '' }]) =>
      `${key} ${description} ${owner}`.toLowerCase().includes(text.trim().toLowerCase()) &&
      (only !== 'stale' || stale.has(key)) &&
      (only !== 'killed' || Object.hasOwn(kills, key)),
  );
  const add = `/p/${encodeURIComponent(project)}/new-feature`;
  return (
    <>
      <PageHeader
        actions={
          defines && (
            <RouterLink className={buttonVariants()} href={add}>
              <PlusIcon />
              New feature
            </RouterLink>
          )
        }
      >
        Features in {tenant ?? environment}
      </PageHeader>
      {all.length === 0 ? (
        <Nothing icon={<ToggleLeftIcon />} title="No features">
          <p>
            {tenant === undefined
              ? 'There are no features yet. Define one here, or import the definitions from your code.'
              : 'No feature gives tenants a choice. Allow it in the definition of a feature.'}
          </p>
          {defines && (
            <RouterLink href={`/p/${encodeURIComponent(project)}/definitions`}>
              Definitions
            </RouterLink>
          )}
        </Nothing>
      ) : (
        <>
          <search className="flex flex-wrap gap-3">
            <LabelledField id="find" label="Find" hideLabel className="min-w-48 flex-1">
              <Input
                id="find"
                type="search"
                placeholder="Find a feature"
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </LabelledField>
            <Choice
              label="Show"
              hideLabel
              className="w-52"
              value={only}
              onChange={setOnly}
              options={[
                ['all', 'All features'],
                ['stale', `Need attention (${stale.size})`],
                ['killed', `Switched off (${Object.keys(kills).length})`],
              ]}
            />
          </search>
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
                      <RouterLink
                        className={nameLink}
                        href={href(`features/${encodeURIComponent(key)}`)}
                      >
                        {key}
                      </RouterLink>
                      <Muted>{definition.description}</Muted>
                      {stale.has(key) && (
                        <Badge variant="destructive" className="mt-1">
                          {stale.get(key)}
                        </Badge>
                      )}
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
                          Object.hasOwn(content, key) ? content[key] : undefined,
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
