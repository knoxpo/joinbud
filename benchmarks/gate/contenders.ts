/**
 * The same flag work in JoinBud Gate and in the server SDKs of GrowthBook, Unleash, Flagsmith
 * and LaunchDarkly. Every SDK evaluates locally, from data made here: no account, no server, no
 * network. A process that tries to open a connection fails.
 *
 *   bun run --cwd packages/gate/core build
 *   bun benchmarks/gate/contenders.ts [--record]     # starts itself under Node.js and Bun
 *
 * Before anything is timed, every SDK must give the expected answers. Each SDK runs in a process
 * of its own, three times per runtime, in an order that rotates. Reports, usage counts and
 * polling are off in all of them. `--record` writes results/contenders.json.
 *
 * "Same user" reads through whatever the SDK lets an application keep for one user. "New user"
 * includes what the SDK needs to start with a user it has not seen.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { cpus, loadavg } from 'node:os';

const PROCESSES = 3;
const ROUNDS = 20;
/** Shortest round. Longer than timer noise and one small garbage collection. */
const ROUND_MS = 4;
const WARMUP_MS = 150;
const MANY = 1_000;
const RULES = 10;

interface User {
  readonly id: string;
  readonly plan: string;
}
type Answer = boolean | Promise<boolean>;
interface Contender {
  /**
   * JSON text as the SDK would receive it: `flags` features of ten rules, or, for 0, the three
   * flags `on`, `ten` and `half`. The feature `f0` is on for nobody when `off` is set.
   */
  document(flags: number, revision: number, off: boolean): string;
  /** Take in a document, parsing included. Resolves when it is in effect. */
  apply(text: string): void | Promise<void>;
  /** One flag for a user the SDK has not seen. */
  read(user: User, key: string): Answer;
  /** Reads for one user, through what an application would keep for that user. */
  hold(user: User): ((key: string) => Answer) | Promise<(key: string) => Answer>;
  stop(): void | Promise<void>;
}

const plans = Array.from({ length: RULES }, (_, i) => (i === RULES - 1 ? 'pro' : `plan${i}`));
const manyKeys = Array.from({ length: MANY }, (_, i) => `f${i}`);
/** Every flag has the same kind of policy in every product, so one description serves all. */
const flagsOf = <T>(
  count: number,
  off: boolean,
  make: (key: string, kind: 'on' | 'off' | 'ten' | 'half') => T,
): T[] =>
  count
    ? manyKeys.slice(0, count).map((key, i) => make(key, off && i === 0 ? 'off' : 'ten'))
    : [make('on', 'on'), make('ten', 'ten'), make('half', 'half')];

const contenders: Record<string, () => Promise<Contender>> = {
  async gate() {
    const { configured, createFeatures, defineFeatures } = await import(
      '../../packages/gate/core/dist/index.js'
    );
    const definitions: Record<string, { kind: 'boolean'; default: false; safeDefault: false }> = {};
    for (const key of ['on', 'ten', 'half', ...manyKeys])
      definitions[key] = { kind: 'boolean', default: false, safeDefault: false };
    const engine = createFeatures({
      definitions: defineFeatures(definitions, { attributes: { plan: 'string' } }),
      project: configured('bench'),
      environment: 'production',
    });
    const open = ({ id, plan }: User) =>
      engine.scope({
        environment: 'production',
        nowMs: 0,
        subjectId: id,
        attributes: { plan },
      });
    const policies = {
      on: { assign: true },
      off: {},
      ten: {
        ruleAssignments: plans.map((value, i) => ({
          id: `r${i}`,
          if: { attribute: 'plan', op: 'eq', value },
          value: true,
        })),
      },
      half: {
        ruleAssignments: [
          {
            id: 'half',
            rollout: { key: 'half', identity: 'subjectId', percentageBps: 5_000, value: true },
          },
        ],
      },
    };
    return {
      document: (count, revision, off) =>
        JSON.stringify({
          schemaVersion: 1,
          revision,
          project: 'bench',
          environment: 'production',
          manifestId: 'default',
          features: Object.fromEntries(
            flagsOf(count, off, (key, kind) => [key, policies[kind]] as const),
          ),
        }),
      apply(text) {
        const result = engine.apply(JSON.parse(text));
        if (!result.ok) throw new Error(result.code);
      },
      read(user, key) {
        const scope = open(user);
        const value = scope.isEnabled(key);
        scope.dispose();
        return value;
      },
      hold(user) {
        const scope = open(user);
        return (key) => scope.isEnabled(key);
      },
      stop: () => engine.dispose(),
    };
  },

  async growthbook() {
    const { GrowthBookClient } = await import('@growthbook/growthbook');
    const client = new GrowthBookClient();
    const rules = {
      on: [{ force: true }],
      off: [],
      ten: plans.map((plan, i) => ({ id: `r${i}`, condition: { plan }, force: true })),
      half: [{ id: 'half', force: true, coverage: 0.5, hashAttribute: 'id', hashVersion: 2 }],
    };
    return {
      document: (count, _, off) =>
        JSON.stringify({
          features: Object.fromEntries(
            flagsOf(count, off, (key, kind) => [key, { defaultValue: false, rules: rules[kind] }]),
          ),
        }),
      apply: (text) => client.setPayload(JSON.parse(text)),
      read: ({ id, plan }, key) => client.isOn(key, { attributes: { id, plan } }),
      hold({ id, plan }) {
        const user = client.createScopedInstance({ attributes: { id, plan } });
        return (key) => user.isOn(key);
      },
      stop: () => client.destroy(),
    };
  },

  async unleash() {
    const { InMemStorageProvider, Unleash } = await import('unleash-client');
    const strategies = {
      on: [{ name: 'default', parameters: {}, constraints: [] }],
      off: [],
      ten: plans.map((plan) => ({
        name: 'default',
        parameters: {},
        constraints: [{ contextName: 'plan', operator: 'IN', values: [plan], inverted: false }],
      })),
      half: [
        {
          name: 'flexibleRollout',
          parameters: { rollout: '50', stickiness: 'userId', groupId: 'half' },
          constraints: [],
        },
      ],
    };
    let client: InstanceType<typeof Unleash> | undefined;
    const context = ({ id, plan }: User) => ({ userId: id, properties: { plan } });
    return {
      document: (count, _, off) =>
        JSON.stringify({
          version: 2,
          features: flagsOf(count, off, (name, kind) => ({
            name,
            type: 'release',
            enabled: kind !== 'off',
            strategies: strategies[kind],
          })),
        }),
      // A running client takes new data only from its server, so an update is a new client.
      async apply(text) {
        const next = new Unleash({
          appName: 'bench',
          url: 'http://localhost:1/api',
          refreshInterval: 0,
          disableMetrics: true,
          disableAutoStart: true,
          skipInstanceCountWarning: true,
          storageProvider: new InMemStorageProvider(),
          bootstrap: { data: JSON.parse(text).features },
        });
        const ready = once(next, 'ready');
        await next.start();
        await ready;
        client?.destroy();
        client = next;
      },
      read: (user, key) => (client as InstanceType<typeof Unleash>).isEnabled(key, context(user)),
      hold(user) {
        const kept = context(user);
        return (key) => (client as InstanceType<typeof Unleash>).isEnabled(key, kept);
      },
      stop: () => client?.destroy(),
    };
  },

  async flagsmith() {
    const { Flagsmith } = await import('@flagsmith/nodejs');
    let text = '';
    const client = new Flagsmith({
      environmentKey: 'ser.bench',
      enableLocalEvaluation: true,
      // Its own way to take in an environment document, answered from memory.
      fetch: (async () => new Response(text)) as unknown as typeof fetch,
    });
    const state = (id: number, name: string, enabled: boolean, priority?: number) => ({
      feature: { id, name, type: 'STANDARD' },
      enabled,
      django_id: id,
      feature_state_value: null,
      featurestate_uuid: `${id}-${priority ?? 'default'}`,
      feature_segment: priority === undefined ? null : { priority },
      multivariate_feature_state_values: [],
    });
    // Features share segments here, so ten rules on a plan are ten segments with overrides.
    const segment = (id: number, name: string, condition: object, feature_states: object[]) => ({
      id,
      name,
      rules: [
        {
          type: 'ALL',
          rules: [{ type: 'ANY', rules: [], conditions: [condition] }],
          conditions: [],
        },
      ],
      feature_states,
    });
    return {
      document(count, _, off) {
        const flags = flagsOf(count, off, (name, kind) => ({ name, kind })).map((flag, i) => ({
          ...flag,
          id: i + 1,
        }));
        const overrides = (kind: string, priority: number) =>
          flags
            .filter((flag) => flag.kind === kind)
            .map(({ id, name }) => state(id, name, true, priority));
        return JSON.stringify({
          id: 1,
          api_key: 'bench',
          name: 'production',
          project: {
            id: 1,
            name: 'bench',
            hide_disabled_flags: false,
            organisation: {
              id: 1,
              name: 'bench',
              feature_analytics: false,
              stop_serving_flags: false,
              persist_trait_data: false,
            },
            segments: [
              ...plans.map((value, i) =>
                segment(
                  i + 1,
                  value,
                  { operator: 'EQUAL', property_: 'plan', value },
                  overrides('ten', i),
                ),
              ),
              ...(count
                ? []
                : [
                    segment(
                      RULES + 1,
                      'half',
                      {
                        operator: 'PERCENTAGE_SPLIT',
                        property_: '$.identity.identifier',
                        value: 50,
                      },
                      overrides('half', 0),
                    ),
                  ]),
            ],
          },
          feature_states: flags.map(({ id, name, kind }) => state(id, name, kind === 'on')),
        });
      },
      async apply(next) {
        text = next;
        await client.updateEnvironment();
      },
      read: async ({ id, plan }, key) =>
        (await client.getIdentityFlags(id, { plan })).isFeatureEnabled(key),
      async hold({ id, plan }) {
        const flags = await client.getIdentityFlags(id, { plan });
        return (key) => flags.isFeatureEnabled(key);
      },
      stop: () => client.close(),
    };
  },

  async launchdarkly() {
    const { init, reviveFullPayload } = await import('@launchdarkly/node-server-sdk');
    let updates: { init(data: object, done: () => void): void } | undefined;
    const client = init('sdk-bench', {
      sendEvents: false,
      diagnosticOptOut: true,
      logger: { error: console.error, warn() {}, info() {}, debug() {} },
      // The option for an own data source. It hands data to the client as its stream would.
      updateProcessor: (_: unknown, sink: typeof updates, ready: () => void) => {
        updates = sink;
        return { start: ready, stop() {}, close() {} };
      },
    });
    await client.waitForInitialization({ timeout: 5 });
    const clause = (plan: string) => ({
      contextKind: 'user',
      attribute: 'plan',
      op: 'in',
      values: [plan],
      negate: false,
    });
    const parts = {
      on: { on: true, fallthrough: { variation: 0 }, rules: [] },
      off: { on: false, fallthrough: { variation: 1 }, rules: [] },
      ten: {
        on: true,
        fallthrough: { variation: 1 },
        rules: plans.map((plan, i) => ({ id: `r${i}`, variation: 0, clauses: [clause(plan)] })),
      },
      half: {
        on: true,
        fallthrough: {
          rollout: {
            contextKind: 'user',
            variations: [
              { variation: 0, weight: 50_000 },
              { variation: 1, weight: 50_000 },
            ],
          },
        },
        rules: [],
      },
    };
    const context = ({ id, plan }: User) => ({ kind: 'user' as const, key: id, plan });
    return {
      document: (count, revision, off) =>
        JSON.stringify({
          flags: Object.fromEntries(
            flagsOf(count, off, (key, kind) => [
              key,
              {
                key,
                version: revision,
                variations: [true, false],
                offVariation: 1,
                salt: key,
                prerequisites: [],
                targets: [],
                contextTargets: [],
                ...parts[kind],
              },
            ]),
          ),
          segments: {},
        }),
      apply: (text) =>
        new Promise((done) => {
          const { flags, segments } = reviveFullPayload(JSON.parse(text));
          (updates as NonNullable<typeof updates>).init({ features: flags, segments }, done);
        }),
      read: (user, key) => client.boolVariation(key, context(user), false),
      hold(user) {
        const kept = context(user);
        return (key) => client.boolVariation(key, kept, false);
      },
      stop: () => client.close(),
    };
  },
};

const user = (i: number): User => ({ id: `user-${i}`, plan: 'pro' });
/** Mean time of `work` in microseconds, in each round. `work` runs `operations` operations. */
async function measure(operations: number, work: () => void | Promise<void>) {
  const elapsed = async (times: number) => {
    const start = performance.now();
    // Awaiting costs time, so synchronous work is not awaited.
    for (let i = 0; i < times; i++) {
      const pending = work();
      if (pending) await pending;
    }
    return performance.now() - start;
  };
  let times = 1;
  for (let spent = 0; spent < WARMUP_MS; ) {
    const ms = await elapsed(times);
    spent += ms;
    if (ms < ROUND_MS) times *= 2;
  }
  const rounds: number[] = [];
  for (let i = 0; i < ROUNDS; i++)
    rounds.push(((await elapsed(times)) * 1_000) / (times * operations));
  return rounds;
}

/** One SDK: check the answers, then time the work. */
async function runOne(name: string) {
  const attempts: string[] = [];
  const refuse = () => {
    attempts.push(new Error('connection').stack ?? '');
    throw new Error('This benchmark must not use the network');
  };
  globalThis.fetch = refuse as unknown as typeof fetch;
  net.Socket.prototype.connect = refuse as typeof net.Socket.prototype.connect;

  const make = contenders[name];
  if (!make) throw new Error(`Unknown contender ${name}`);
  const sdk = await make();
  const samples: Record<string, number[]> = {};
  let revision = 0;

  await sdk.apply(sdk.document(0, ++revision, false));
  for (const plan of ['free', ...plans]) {
    const kept = await sdk.hold({ id: 'user-1', plan });
    for (const [key, expected] of [
      ['on', true],
      ['ten', plan !== 'free'],
    ] as const) {
      assert.equal(await sdk.read({ id: 'user-1', plan }, key), expected, `${key} for ${plan}`);
      assert.equal(await kept(key), expected, `${key} for a kept ${plan}`);
    }
  }
  const people = 10_000;
  let selected = 0;
  for (let i = 0; i < people; i++) {
    const first = await sdk.read(user(i), 'half');
    assert.equal(await sdk.read(user(i), 'half'), first, 'a rollout must be stable');
    if (first) selected++;
  }
  assert(Math.abs(selected / people - 0.5) < 0.02, `rollout selected ${selected} of ${people}`);

  const batch = 100;
  const probe = await sdk.hold(user(0));
  let hits = 0;
  /** `batch` reads, without awaiting an SDK that answers at once. */
  const reads = (read: (i: number) => Answer) =>
    read(0) instanceof Promise
      ? async () => {
          for (let i = 0; i < batch; i++) if (await read(i)) hits++;
        }
      : () => {
          for (let i = 0; i < batch; i++) if (read(i)) hits++;
        };
  let next = 0;
  samples['boolean, same user'] = await measure(
    batch,
    reads(() => probe('on')),
  );
  samples['ten rules, same user'] = await measure(
    batch,
    reads(() => probe('ten')),
  );
  samples['boolean, new user'] = await measure(
    batch,
    reads(() => sdk.read(user(next++), 'on')),
  );
  samples['ten rules, new user'] = await measure(
    batch,
    reads(() => sdk.read(user(next++), 'ten')),
  );
  samples['50% rollout, new user'] = await measure(
    batch,
    reads(() => sdk.read(user(next++), 'half')),
  );
  assert(hits > 0);

  await sdk.apply(sdk.document(MANY, ++revision, false));
  const synchronous = !((await sdk.hold(user(0)))('f0') instanceof Promise);
  const all = async () => {
    const read = await sdk.hold(user(next++));
    let on = 0;
    if (synchronous) for (const key of manyKeys) on += read(key) ? 1 : 0;
    else for (const key of manyKeys) on += (await read(key)) ? 1 : 0;
    if (on !== MANY) throw new Error(`${on} of ${MANY} flags are on`);
  };
  samples['1,000 flags, new user'] = await measure(1, all);

  // Documents are made ahead, so that only taking them in is timed.
  const updates: number[] = [];
  for (let i = 0; i < ROUNDS * 2; i++) {
    const off = i % 2 === 0;
    const text = sdk.document(MANY, ++revision, off);
    const start = performance.now();
    await sdk.apply(text);
    const ms = performance.now() - start;
    assert.equal(await sdk.read(user(1), 'f0'), !off, 'the update must be in effect');
    assert.equal(await sdk.read(user(1), 'f1'), true);
    if (i >= ROUNDS) updates.push(ms * 1_000);
  }
  samples['apply 1,000 flags'] = updates;
  await sdk.stop();
  assert.deepEqual(attempts, [], 'no connection may be tried');
  return samples;
}

const only = process.argv[process.argv.indexOf('--only') + 1];
if (process.argv.includes('--only')) {
  const samples = await runOne(only as string);
  // Synchronous, so that the exit does not cut the text off.
  writeFileSync(1, `\n${JSON.stringify(samples)}`);
  process.exit(0);
}

const root = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const names = Object.keys(contenders);
const runtimes: Record<string, string> = { node: 'node', bun: process.execPath };
const samples: Record<string, Record<string, Record<string, number[][]>>> = {};
for (const [runtime, command] of Object.entries(runtimes))
  for (let repeat = 0; repeat < PROCESSES; repeat++)
    for (let i = 0; i < names.length; i++) {
      const name = names[(i + repeat) % names.length] as string;
      const out = execFileSync(command, [import.meta.filename, '--only', name], {
        encoding: 'utf8',
        env: { ...process.env, NODE_ENV: 'production' },
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      const result = JSON.parse(out.slice(out.lastIndexOf('\n'))) as Record<string, number[]>;
      for (const [work, rounds] of Object.entries(result)) {
        samples[runtime] ??= {};
        samples[runtime][work] ??= {};
        samples[runtime][work][name] ??= [];
        samples[runtime][work][name].push(rounds);
      }
    }

const quantile = (values: number[], q: number) =>
  values.toSorted((a, b) => a - b)[Math.floor(q * (values.length - 1))] as number;
const summary = Object.fromEntries(
  Object.entries(samples).map(([runtime, works]) => [
    runtime,
    Object.fromEntries(
      Object.entries(works).map(([work, byName]) => [
        work,
        Object.fromEntries(
          Object.entries(byName).map(([name, processes]) => {
            const rounds = processes.flat();
            return [
              name,
              {
                p5: quantile(rounds, 0.05),
                median: quantile(rounds, 0.5),
                p95: quantile(rounds, 0.95),
              },
            ];
          }),
        ),
      ]),
    ),
  ]),
);
const sources = readdirSync(new URL('packages/gate/core/src/', root))
  .filter((file) => !file.endsWith('.test.ts'))
  .map((file) => `packages/gate/core/src/${file}`);
const report = {
  format: 'joinbud-gate-contenders',
  version: 1,
  unit: 'us/op',
  scenario: { processes: PROCESSES, rounds: ROUNDS, roundMs: ROUND_MS, flags: MANY, rules: RULES },
  versions: {
    gate: JSON.parse(read('packages/gate/core/package.json')).version,
    ...Object.fromEntries(
      Object.entries({
        growthbook: '@growthbook/growthbook',
        unleash: 'unleash-client',
        flagsmith: '@flagsmith/nodejs',
        launchdarkly: '@launchdarkly/node-server-sdk',
      }).map(([name, path]) => [
        name,
        `${path}@${JSON.parse(read(`node_modules/${path}/package.json`)).version}`,
      ]),
    ),
  },
  environment: {
    node: execFileSync('node', ['--version'], { encoding: 'utf8' }).trim(),
    bun: process.versions.bun,
    cpu: cpus()[0]?.model,
    platform: `${process.platform} ${process.arch}`,
    loadAverage: loadavg(),
  },
  source: {
    gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    sourceSha256: Object.fromEntries(
      ['benchmarks/gate/contenders.ts', ...sources].map((path) => [
        path,
        createHash('sha256').update(read(path)).digest('hex'),
      ]),
    ),
  },
  summary,
  samples,
};
for (const [runtime, works] of Object.entries(summary)) {
  console.log(`\n${runtime}: microseconds per operation, median (5th to 95th percentile)`);
  console.table(
    Object.fromEntries(
      Object.entries(works).map(([work, byName]) => [
        work,
        Object.fromEntries(
          Object.entries(byName).map(([name, { p5, median, p95 }]) => [
            name,
            `${median.toPrecision(3)} (${p5.toPrecision(3)}-${p95.toPrecision(3)})`,
          ]),
        ),
      ]),
    ),
  );
}
if (process.argv.includes('--record'))
  writeFileSync(
    new URL('./results/contenders.json', import.meta.url),
    `${JSON.stringify(report, null, 2)}\n`,
  );
