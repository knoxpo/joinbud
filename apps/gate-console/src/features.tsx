import type { FeatureDefinition } from '@joinbud/gate';
import { staleFeatures } from '@joinbud/gate/analysis';
import { RouterLink } from '@joinbud/react/router';
import { useState } from 'react';
import { Title } from './kit.tsx';
import { type Summary, summarize } from './policy.ts';
import { useScope } from './scope.tsx';
import { staleReasons } from './words.ts';

/** The switch of a feature: how far its knob is depends on how many people get it. */
export function Switch({ summary }: { summary: Summary }) {
  const { share = 0, off } = summary;
  return (
    <span className={`switch${off ? ' off' : ''}`}>
      <svg viewBox="0 0 34 18" aria-hidden="true">
        <rect className="track" x="1" y="1" width="32" height="16" rx="8" />
        <rect
          className="level"
          x="1"
          y="1"
          width={share ? 16 + (16 * share) / 100 : 0}
          height="16"
          rx="8"
        />
        <circle cx={9 + (16 * share) / 100} cy="9" r="5.5" />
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
      <Title
        side={
          defines && (
            <RouterLink className="button primary" href={add}>
              New feature
            </RouterLink>
          )
        }
      >
        Features in {tenant ?? environment}
      </Title>
      {all.length === 0 ? (
        <div className="empty">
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
        </div>
      ) : (
        <>
          <search className="filters">
            <div className="field">
              <label htmlFor="find">Find</label>
              <input
                id="find"
                type="search"
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="only">Show</label>
              <select id="only" value={only} onChange={(event) => setOnly(event.target.value)}>
                <option value="all">All features</option>
                <option value="stale">Need attention ({stale.size})</option>
                <option value="killed">Switched off ({Object.keys(kills).length})</option>
              </select>
            </div>
          </search>
          <ul className="rows" aria-label="Features">
            {shown.map(([key, definition]) => (
              <li key={key}>
                <div>
                  <RouterLink href={href(`features/${encodeURIComponent(key)}`)}>{key}</RouterLink>
                  <p>{definition.description}</p>
                </div>
                <p className="facts">
                  <span>{kinds[definition.kind]}</span>
                  {definition.lifecycle && <span>{definition.lifecycle}</span>}
                  {definition.owner && <span>{definition.owner}</span>}
                  {stale.has(key) && <span className="attention">{stale.get(key)}</span>}
                </p>
                <Switch
                  summary={summarize(
                    definition,
                    Object.hasOwn(content, key) ? content[key] : undefined,
                    Object.hasOwn(kills, key) ? kills[key] : undefined,
                    now,
                  )}
                />
              </li>
            ))}
          </ul>
          {shown.length === 0 && <p className="quiet">No feature matches.</p>}
        </>
      )}
    </>
  );
}
