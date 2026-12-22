// Settings screen of the sample shop: which features a customer tries.
import { configured, createFeatures, type FeatureScope } from '@joinbud/features';
import {
  choosePreference,
  type LabsFeature,
  listLabs,
  type Preferences,
} from '@joinbud/features/labs';
import { type Connection, connect, httpProvider } from '@joinbud/features/providers';
import { createFeatureBindings } from '@joinbud/features-react';
import { useEffect, useReducer, useState } from 'react';
import type { AdminClient } from '../src/index.ts';
import { definitions, scope as place } from './shop.ts';

type Send = (url: string, init: RequestInit) => Promise<Response>;
const { FeaturesProvider, useFeature } = createFeatureBindings(definitions);

/** Load the stored choices of a user and follow the published configuration. */
export async function openShop(client: AdminClient, send: Send, user: string, tenantId: string) {
  const engine = createFeatures({
    definitions,
    project: configured(place.project),
    environment: place.environment,
  });
  const connection = connect(
    engine,
    httpProvider({
      url: `/api/projects/${place.project}/environments/${place.environment}/client-config`,
      fetch: send,
    }),
    // Short, so that the test need not wait. Seconds are enough for a real page.
    { pollMs: 100, retryMs: 100, maxRetryMs: 100 },
  );
  let reported: number | undefined;
  connection.subscribe(({ state, revision }) => {
    if (state !== 'ready' || revision === reported) return;
    reported = revision;
    // Only a statistic. The shop works without it.
    client.report({ client: `${user}-browser`, state, revision }).catch(() => {});
  });
  const preferences: Preferences = await (await send('/preferences', { method: 'GET' })).json();
  const features = engine.scope(
    {
      environment: place.environment,
      nowMs: Date.now(),
      subjectId: user,
      tenantId,
      channel: 'beta',
      capabilities: [],
    },
    { preferences },
  );
  return { features, connection };
}

type ShopScope = FeatureScope<typeof definitions.features>;

const causes: { readonly [reason: string]: string } = {
  'not-ready': 'It has not been released yet.',
  'kill-switch': 'We switched it off for now.',
  'not-eligible': 'It is not offered to your organization.',
  'incompatible-client': 'This device does not support it.',
};

function Choice({ feature, onChoose }: { feature: LabsFeature; onChoose: (on: boolean) => void }) {
  const { label, description, optIn, preference, decision, active, editable } = feature;
  const wanted = preference === optIn;
  return (
    <fieldset>
      <legend>{label}</legend>
      <p>{description}</p>
      <label>
        <input
          type="checkbox"
          checked={wanted}
          // Leaving is always possible. Joining works only while the feature is available.
          disabled={!editable || (!wanted && !decision.available)}
          onChange={(event) => onChoose(event.target.checked)}
        />{' '}
        Try {label}
      </label>
      <p>
        Your choice: {preference === undefined ? 'none' : wanted ? 'on' : 'off'}. In effect:{' '}
        {active ? 'on' : 'off'}.
      </p>
      {!decision.available && (
        <p>
          Unavailable. {causes[decision.reason] ?? 'It cannot be used now.'}
          {preference !== undefined &&
            ' We keep your choice, and it applies again when the feature is available.'}
        </p>
      )}
    </fieldset>
  );
}

function Home() {
  const { available, value } = useFeature('app.home');
  return <h1>{available && value === 'modern' ? 'Modern home' : 'Classic home'}</h1>;
}

interface LabsPageProps {
  readonly features: ShopScope;
  readonly connection: Connection;
  readonly send: Send;
}

export function LabsPage({ features, connection, send }: LabsPageProps) {
  const [message, setMessage] = useState('');
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const keys = Object.keys(definitions.features) as (keyof typeof definitions.features)[];
    const stops = [
      ...keys.map((key) => features.subscribe(key, refresh)),
      // The reason can change without the decision, which features do not announce.
      connection.subscribe(refresh),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [features, connection]);

  const save = async (preferences: Preferences) => {
    const response = await send('/preferences', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(preferences),
    });
    if (!response.ok) throw new Error(`Preferences: ${response.status}`);
  };
  const choose = async ({ key, optIn, optOut, label }: LabsFeature, on: boolean) => {
    try {
      const choice = choosePreference(features, key, on ? optIn : optOut, save);
      // The choice is in effect already. A decision that stays the same is not announced.
      refresh();
      const result = await choice;
      setMessage(result.ok ? `Saved your choice for ${label}.` : `${label} cannot be used now.`);
    } catch {
      setMessage(`Your choice for ${label} could not be saved.`);
      refresh();
    }
  };
  return (
    <FeaturesProvider features={features}>
      <Home />
      <h2>Labs</h2>
      <p role="status">{message}</p>
      {listLabs(features).map((feature) => (
        <Choice key={feature.key} feature={feature} onChoose={(on) => choose(feature, on)} />
      ))}
    </FeaturesProvider>
  );
}
