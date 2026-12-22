/** Keep an engine supplied with configuration over HTTP or a push channel, with a cache, retries and a status. */
import assert from 'node:assert/strict';
import { configured, createFeatures, defineFeatures, type FeatureConfig } from '@joinbud/features';
import {
  type ConfigPatch,
  type ConfigurationCache,
  type ConfigurationProvider,
  connect,
  httpProvider,
} from '@joinbud/features/providers';

// #region engine
// Ships with the application and is in effect until something newer arrives.
const bundled: FeatureConfig = {
  schemaVersion: 1,
  revision: 4,
  project: 'shop',
  environment: 'production',
  manifestId: 'default',
  features: { 'app.search': { assign: true } },
};

const createShopFeatures = () =>
  createFeatures({
    definitions: defineFeatures({
      'app.search': { kind: 'boolean', default: false, safeDefault: false },
      'app.export': { kind: 'boolean', default: false, safeDefault: false },
    }),
    project: configured('shop'),
    environment: 'production',
    config: bundled,
  });
// #endregion

// #region http
const features = createShopFeatures();

const connectTo = (url: string) =>
  connect(
    features,
    httpProvider({
      url,
      // Add a timeout: nothing is retried while a load is under way.
      fetch: (address, init) => fetch(address, { ...init, signal: AbortSignal.timeout(10_000) }),
    }),
    { pollMs: 60_000, staleAfterMs: 15 * 60_000 },
  );
// #endregion

const published: FeatureConfig = {
  ...bundled,
  revision: 5,
  features: { 'app.search': { assign: true }, 'app.export': { assign: true } },
};
const answers: number[] = [];
let broken = false;
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const known = request.headers.get('if-none-match') === '"5"';
    const status = broken ? 503 : known ? 304 : 200;
    answers.push(status);
    return new Response(status === 200 ? JSON.stringify(published) : null, {
      status,
      headers: { etag: '"5"' },
    });
  },
});

// #region status
async function start(url: string) {
  const connection = connectTo(url);
  connection.subscribe(({ state, revision, problem }) => {
    console.log(state, revision, problem?.code);
  });
  await connection.settled; // never rejects, also when the first load failed
  return connection;
}
// #endregion

const connection = await start(server.url.href);
assert.equal(connection.status.state, 'ready');
assert.equal(connection.status.revision, 5);
assert.equal((await connection.refresh()).state, 'ready');
broken = true;
const failed = await connection.refresh();
assert.equal(failed.state, 'degraded');
assert.equal(failed.problem?.code, 'transport');
assert.deepEqual(answers, [200, 304, 503]);
// The last good configuration stays in effect.
const scope = features.scope({ environment: 'production', nowMs: Date.now() });
assert.equal(scope.isEnabled('app.export'), true);
await connection.close();
await server.stop(true);

// #region cache
/** Keep the last confirmed configuration in `localStorage` or anything shaped like it. */
const storageCache = (
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  key: string,
): ConfigurationCache => ({
  read: async () => JSON.parse(storage.getItem(key) ?? 'null'),
  write: async (entry) => storage.setItem(key, JSON.stringify(entry)),
});
// #endregion

// #region own
/** What your message system offers. */
interface Channel {
  latest(): Promise<unknown>;
  listen(onMessage: (message: unknown) => void, onLost: (error: unknown) => void): () => void;
}

const channelProvider = (channel: Channel): ConfigurationProvider => ({
  // The complete configuration. Called at the start, after a gap and for every poll or retry.
  // `latest` needs a timeout: nothing is retried while a load is under way.
  load: () => channel.latest(),
  // Whole configurations or patches, as they are published.
  subscribe: (receive, onError) => channel.listen(receive, onError),
});
// #endregion

const saved = new Map<string, string>();
const storage = {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => void saved.set(key, value),
};
let send: (message: unknown) => void = () => {};
let loads = 0;
const channel: Channel = {
  latest: async () => {
    loads++;
    return published;
  },
  listen(onMessage) {
    send = onMessage;
    return () => {
      send = () => {};
    };
  },
};

// #region push
const pushed = createShopFeatures();

const connectToChannel = (channel: Channel, storage: Storage) =>
  connect(pushed, channelProvider(channel), {
    pollMs: 10 * 60_000, // a slow poll finds what the channel lost without saying so
    cache: storageCache(storage, 'features:shop:production'),
    maxCacheAgeMs: 7 * 24 * 60 * 60_000,
  });
// #endregion

const live = connectToChannel(channel, storage as Storage);
await live.settled;
assert.equal(pushed.config?.revision, 5);

// #region patch
const message: ConfigPatch = {
  patch: true,
  baseRevision: 5,
  revision: 6,
  set: { 'app.export': { killSwitch: true } },
  remove: ['app.search'],
};
// #endregion
send(message);
assert.equal(live.status.revision, 6);
assert.deepEqual(pushed.config?.features, { 'app.export': { killSwitch: true } });
assert.equal(loads, 1);
// A patch for another base is not applied. The complete configuration is loaded instead.
send({ patch: true, baseRevision: 8, revision: 9 });
await live.refresh();
assert.equal(loads > 1, true);
assert.equal(pushed.config?.revision, 6);
assert.equal(live.status.problem?.code, 'behind');
await live.close();
assert.equal(live.status.state, 'closed');

// The next start uses the stored configuration while the channel is down.
const restarted = createShopFeatures();
const down: Channel = {
  latest: async () => {
    throw new Error('offline');
  },
  listen: () => () => {},
};
const cold = connect(restarted, channelProvider(down), {
  cache: storageCache(storage as Storage, 'features:shop:production'),
});
await cold.settled;
assert.equal(cold.status.state, 'stale');
assert.equal(restarted.config?.revision, 6);
await cold.close();
