// Sample shop, rendered by fixture/run.ts on the server and by fixture/main.tsx in the browser.
import { configured, createFeatures, defineFeatures, type FeatureReader } from '@joinbud/features';
import { Suspense, use, useEffect } from 'react';
import { createFeatureBindings } from '../src/index.ts';

const visibility = 'client-resolved';
export const definitions = defineFeatures(
  {
    checkout: {
      kind: 'variant',
      variants: ['classic', 'modern'],
      default: 'classic',
      safeDefault: 'classic',
      visibility,
    },
    region: {
      kind: 'variant',
      variants: ['us', 'eu'],
      default: 'us',
      safeDefault: 'us',
      visibility,
    },
    currency: {
      kind: 'variant',
      variants: ['usd', 'eur'],
      default: 'usd',
      safeDefault: 'usd',
      visibility,
    },
    chat: { kind: 'boolean', default: true, safeDefault: false, visibility },
  },
  { id: 'shop' },
);
export type Reader = FeatureReader<typeof definitions.features>;

const { FeaturesProvider, useFeature } = createFeatureBindings(definitions);

export const environment = 'production';

/** An engine, one scope of it, and a way to publish the next configuration. */
export function createShop() {
  const engine = createFeatures({ definitions, project: configured('shop'), environment });
  let revision = 0;
  return {
    scope: engine.scope({ environment, nowMs: 0 }),
    publish(features: object) {
      const result = engine.apply({
        schemaVersion: 1,
        project: 'shop',
        environment,
        manifestId: definitions.id,
        revision: ++revision,
        features,
      });
      if (!result.ok) throw new Error(result.code);
    },
  };
}

export const commits: { [component: string]: number } = {};
const useCommitCount = (component: string) =>
  useEffect(() => {
    commits[component] = (commits[component] ?? 0) + 1;
  });

function Checkout() {
  const { value } = useFeature('checkout');
  useCommitCount('checkout');
  return <button type="button">{value === 'modern' ? 'Buy now' : 'Go to cart'}</button>;
}

/** Every pair of region and currency that was rendered. */
export const prices: string[] = [];

function Price() {
  useCommitCount('price');
  return <Amount region={useFeature('region').value} />;
}

function Amount({ region }: { region: string }) {
  const price = `${region} ${useFeature('currency').value}`;
  prices.push(price);
  return <output>{price}</output>;
}

function Support() {
  const { available, value } = useFeature('chat');
  useCommitCount('support');
  return available && value ? <Chat /> : <a href="/contact">Contact us</a>;
}

function Chat() {
  useEffect(() => {
    document.title = 'Chat open';
    return () => {
      document.title = 'Chat closed';
    };
  }, []);
  return <aside>Chat</aside>;
}

/** Shows whichever feature it is asked for. */
export const Status = ({ features, name }: { features: Reader; name: 'chat' | 'region' }) => (
  <FeaturesProvider features={features}>
    <StatusText name={name} />
  </FeaturesProvider>
);

function StatusText({ name }: { name: 'chat' | 'region' }) {
  return `${name}: ${useFeature(name).value}`;
}

/** A page whose button hydrates only after `ready`. The server does not wait. */
export const LatePage = ({ features, ready }: { features: Reader; ready?: Promise<void> }) => (
  <FeaturesProvider features={features}>
    <Suspense>
      <ChatButton ready={ready} />
    </Suspense>
  </FeaturesProvider>
);

function ChatButton({ ready }: { ready?: Promise<void> }) {
  if (ready) use(ready);
  return (
    <button type="button" disabled={!useFeature('chat').available}>
      Chat
    </button>
  );
}

export const App = ({ features }: { features: Reader }) => (
  <FeaturesProvider features={features}>
    <Checkout />
    <Price />
    <Support />
  </FeaturesProvider>
);
