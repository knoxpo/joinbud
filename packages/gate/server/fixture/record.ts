// Writes spec/gate/v1/control from the TypeScript control plane: bun packages/gate/server/fixture/record.ts
// Read the difference before you commit it. A changed answer is a changed contract.
import { mkdirSync, writeFileSync } from 'node:fs';
import type { FeatureManifest } from '@joinbud/gate';
import type { AuditEntry, ControlScope, ControlStore, Draft, Revision } from '../src/control.ts';
import { createControlPlane } from '../src/control.ts';
import { hashOf } from '../src/hash.ts';
import { memoryControlStore } from '../src/memory.ts';
import { canonicalOf, digestOf, type Grant, player, type Scenario, type Step } from './replay.ts';

const directory = `${import.meta.dir}/../../../../spec/gate/v1/control`;
mkdirSync(directory, { recursive: true });
/** One case or step on each line, so that a difference can be read. */
const write = (
  name: string,
  { cases, ...content }: { note: string; cases: readonly object[]; scope?: ControlScope },
) => {
  const lines = (list: readonly object[], indent: string): string =>
    list
      .map((item) => {
        const { steps, ...rest } = item as { steps?: readonly object[] };
        const text = JSON.stringify(steps ? rest : item);
        return steps
          ? `${indent}${text.slice(0, -1)},"steps":[\n${lines(steps, `${indent} `)}\n${indent}]}`
          : `${indent}${text}`;
      })
      .join(',\n');
  const head = { format: `joinbud-gate-control-${name}`, version: 1, ...content };
  const text = `${JSON.stringify(head).slice(0, -1)},"cases":[\n${lines(cases, ' ')}\n]}\n`;
  writeFileSync(`${directory}/${name}.json`, text);
};

const features = {
  payments: {
    kind: 'boolean',
    default: true,
    safeDefault: false,
    bootstrap: 'default',
    authority: { server: 'enforce' },
  },
  theme: {
    kind: 'variant',
    variants: ['old', 'new', 'bold'],
    default: 'old',
    safeDefault: 'old',
    visibility: 'client-resolved',
    authority: { tenant: 'assign' },
  },
  chat: { kind: 'boolean', default: false, safeDefault: false, authority: { tenant: 'restrict' } },
  limit: { kind: 'number', default: 10, safeDefault: 0, schema: { min: 0, max: 1e21 } },
  beta: {
    kind: 'boolean',
    default: false,
    safeDefault: false,
    requires: [{ feature: 'payments', equals: true }],
  },
};
const definitions = (list: object = features) => ({
  schemaVersion: 1,
  id: 'shop',
  attributes: { plan: 'string', seats: 'number' },
  features: list,
});
const without = (...names: string[]) =>
  definitions(Object.fromEntries(Object.entries(features).filter(([key]) => !names.includes(key))));

const roles: Grant[] = [
  { subject: 'ann', role: 'developer', tenant: '*' },
  { subject: 'dev', role: 'developer', environment: 'production' },
  { subject: 'bob', role: 'reviewer', tenant: '*' },
  { subject: 'rel', role: 'release-operator', tenant: '*' },
  { subject: 'eme', role: 'emergency-operator', tenant: '*' },
  { subject: 'vic', role: 'viewer' },
  { subject: 'org', role: 'organization-admin', tenant: '*' },
  { subject: 'ten', role: 'tenant-admin', tenant: 'acme' },
  { subject: 'two', role: 'tenant-admin', tenant: 'acme' },
  // Has no effect outside a tenant.
  { subject: 'odd', role: 'tenant-admin' },
];
const production = '/projects/shop/environments/production';
const staging = '/projects/shop/environments/staging';
const acme = `${production}/tenants/acme`;

// biome-ignore lint/suspicious/noExplicitAny: answers are read as a client would read them.
type Answer = any;

/** Records a scenario while a function decides each step from the answers before it. */
async function record(
  name: string,
  play: (
    ask: (by: string, call: string, body?: object, more?: Partial<Step>) => Promise<Answer>,
    run: (step: Partial<Step>) => Promise<Answer>,
    clock: { now: number },
  ) => Promise<void>,
  options: Partial<Scenario> & { readonly hashed?: boolean } = {},
): Promise<Scenario> {
  const { hashed, ...rest } = options;
  const scenario: Scenario = {
    name,
    approvals: 1,
    project: 'shop',
    environments: ['production', 'staging'],
    tenants: ['acme', 'a/b'],
    definitions: definitions(),
    roles,
    ...rest,
    steps: [],
  };
  const next = player(scenario);
  const clock = { now: 1_000 };
  const run = async (partial: Partial<Step>) => {
    const step: Step = { at: clock.now++, ...partial };
    const { answer, ...outcome } = await next(step);
    if (outcome.status === 500) throw new Error(`${name}: ${step.call} failed`);
    Object.assign(step, outcome);
    if (hashed) step.sha256 = await digestOf(answer);
    else if (answer !== undefined) step.answer = answer;
    scenario.steps.push(step);
    return answer;
  };
  await play(
    (by, call, body, more) => {
      const [method, path = ''] = call.split(' ');
      const full = path.startsWith('/') ? path : `${production}/${path}`;
      return run({ by, call: `${method} ${full}`, ...(body ? { body } : {}), ...more });
    },
    run,
    clock,
  );
  return scenario;
}

const publishAll = async (
  ask: Parameters<Parameters<typeof record>[1]>[0],
  content: object,
  revision: number,
  at = production,
) => {
  const draft = await ask('ann', `POST ${at}/drafts`, { features: content });
  await ask('bob', `POST ${at}/drafts/${draft.id}/approve`, { digest: draft.digest });
  await ask('rel', `POST ${at}/drafts/${draft.id}/publish`, {
    expectedRevision: revision,
    reason: 'release',
    digest: draft.digest,
  });
  return draft;
};
const rollout = (percentageBps: number, key = 'r') => ({
  theme: {
    ruleAssignments: [
      { id: 'half', rollout: { key, identity: 'subjectId', value: 'new', percentageBps } },
    ],
  },
});
const context = (subjectId: string, more: object = {}) => ({
  environment: 'x',
  nowMs: 5_000,
  subjectId,
  ...more,
});

const scenarios = [
  await record('review and publication', async (ask) => {
    await ask('ann', 'GET manifest');
    await ask('ann', 'GET config');
    await ask('ann', 'GET client-config');
    const draft = await ask('ann', 'POST drafts', {
      features: { theme: { assign: 'new' }, limit: { assign: 2.5e-7 } },
      actor: 'bob',
      base: 0,
    });
    const at = `drafts/${draft.id}`;
    await ask('ann', `GET ${at}`);
    await ask('ann', 'GET drafts');
    await ask('org', `POST ${at}/publish`, { expectedRevision: 0, reason: 'r' });
    await ask('ann', `POST ${at}/approve`, { digest: draft.digest });
    await ask('bob', `POST ${at}/approve`, { digest: 'other' });
    await ask('bob', `POST ${at}/approve`, { digest: draft.digest, note: ' ' });
    await ask('bob', `POST ${at}/approve`, { digest: draft.digest, note: 'gut 👍' });
    await ask('bob', `POST ${at}/approve`, { digest: draft.digest });
    await ask('ann', `POST ${at}/publish`, { expectedRevision: 0, reason: 'r' });
    await ask('rel', `POST ${at}/publish`, { expectedRevision: 1, reason: 'r' });
    await ask('rel', `POST ${at}/publish`, { expectedRevision: 0, reason: '' });
    await ask('rel', `POST ${at}/publish`, { expectedRevision: 0, reason: 'r', digest: 'x' });
    await ask('rel', `POST ${at}/publish`, { expectedRevision: 0, reason: 'release' });
    await ask('rel', `POST ${at}/publish`, { expectedRevision: 1, reason: 'release' });
    await ask('ann', 'GET drafts');
    await ask('ann', 'GET config');
    await ask('ann', 'GET config', undefined, { ifNoneMatch: 'W/"0", W/"1"' });
    const shown = await ask('vic', 'GET client-config');
    await ask('vic', 'GET client-config', undefined, {
      ifNoneMatch: `"${await hashOf(shown)}"`,
    });
    await ask('vic', 'GET revisions');
    await ask('vic', 'GET revisions/1');
    await ask('vic', 'GET revisions?before=1');
    await ask('vic', 'GET audit');
    await ask('bob', 'GET audit');
    await ask('bob', 'GET audit?after=2');
    await ask('bob', 'GET audit/verification');
  }),
  await record(
    'approval is for exact content and needs two people',
    async (ask) => {
      const draft = await ask('ann', 'POST drafts', { features: { theme: { assign: 'new' } } });
      const at = `drafts/${draft.id}`;
      await ask('bob', `POST ${at}/approve`, { digest: draft.digest });
      await ask('rel', `POST ${at}/publish`, { expectedRevision: 0, reason: 'r' });
      const edited = await ask('dev', `PUT ${at}`, { digest: draft.digest, features: {} });
      await ask('bob', `POST ${at}/approve`, { digest: draft.digest });
      await ask('ann', `PUT ${at}`, { digest: draft.digest, features: {} });
      await ask('bob', `POST ${at}/approve`, { digest: edited.digest });
      await ask('org', `POST ${at}/approve`, { digest: edited.digest });
      await ask('rel', `POST ${at}/publish`, {
        expectedRevision: 0,
        reason: 'r',
        digest: draft.digest,
      });
      await ask('rel', `POST ${at}/publish`, {
        expectedRevision: 0,
        reason: 'r',
        digest: edited.digest,
      });
      await ask('org', 'GET audit/verification');
    },
    { approvals: 2 },
  ),
  await record('content that does not fit is refused', async (ask) => {
    for (const content of [
      { nope: {} },
      { theme: { assign: 'blue' } },
      { theme: { assign: 'blue', wrong: 1 }, chat: { enforce: true } },
      { payments: { killSwitch: true, killSwitchUntilMs: 5 } },
      { theme: rollout(10_001).theme },
      [],
      null,
      'text',
    ])
      await ask('ann', 'POST drafts', { features: content });
    await ask('ann', 'POST drafts', {});
    for (const text of ['{', '[]', '1', '{"features":{},"features":{}}', ''])
      await ask('ann', 'POST drafts', undefined, { text });
    await ask('ann', 'POST drafts', {}, { contentType: 'text/plain' });
    await ask('ann', 'POST drafts', { features: {} }, { contentType: 'Application/JSON; a=b' });
    await ask('ann', 'POST drafts', { features: {}, base: 1 });
    await ask('ann', 'POST drafts', { features: {}, base: -1 });
    await ask('ann', 'POST drafts', { features: {}, base: null });
    await ask('bob', 'GET audit');
  }),
  await record('a draft has a title and a description', async (ask) => {
    const about = { title: 'Neu 👍', description: 'Two\nlines' };
    const draft = await ask('ann', 'POST drafts', { features: {}, ...about });
    const at = `drafts/${draft.id}`;
    await ask('bob', `POST ${at}/approve`, { digest: draft.digest });
    const change = { digest: draft.digest, features: {} };
    await ask('ann', `PUT ${at}`, { ...change, description: '' });
    await ask('ann', `PUT ${at}`, { ...change, title: 'New', description: 'x'.repeat(4_096) });
    await ask('ann', `GET ${at}`);
    for (const wrong of [
      { title: ' ' },
      { title: null },
      { title: 'x'.repeat(257) },
      { description: 1 },
      { description: 'x'.repeat(4_097) },
    ]) {
      await ask('ann', 'POST drafts', { features: {}, ...wrong });
      await ask('ann', `PUT ${at}`, { ...change, ...wrong });
    }
    await ask('bob', 'GET audit/verification');
  }),
  await record('segments are part of what is reviewed', async (ask) => {
    const paying = { description: 'Pays', if: { attribute: 'plan', op: 'eq', value: 'pro' } };
    const testers = { identity: 'subjectId', members: ['u1', 'u2'] };
    const big = { attribute: 'seats', op: 'gt', value: 10 };
    const large = { if: { all: [big, { segment: 'paying' }] } };
    const rule = (segment: string, value: unknown) => ({
      ruleAssignments: [{ id: 'r', if: { segment }, value }],
    });
    const both = { theme: rule('large', 'new'), beta: rule('testers', true) };
    for (const [content, segments] of [
      [both, { paying, large }],
      [{ theme: rule('testers', 'new') }, { testers }],
      [{}, { paying: { if: { segment: 'paying' } } }],
      [{}, { 'a b': paying }],
      [{}, []],
      [{}, null],
      [{}, 'text'],
    ])
      await ask('ann', 'POST drafts', { features: content, segments });
    await ask('ann', `POST ${acme}/drafts`, { features: {}, segments: { paying } });
    const draft = await ask('ann', 'POST drafts', {
      features: both,
      segments: { paying, testers, large },
    });
    const at = `drafts/${draft.id}`;
    await ask('ann', `POST ${at}/validate`);
    await ask('ann', `POST ${at}/simulate`, {
      contexts: [
        { subjectId: 'u1', nowMs: 1 },
        { subjectId: 'u3', nowMs: 1, attributes: { plan: 'pro', seats: 11 } },
      ],
    });
    await ask('bob', `POST ${at}/approve`, { digest: draft.digest });
    const publish = (id: string, expectedRevision: number) =>
      ask('rel', `POST drafts/${id}/publish`, { expectedRevision, reason: 'release' });
    // The approval was for other segments.
    const changed = await ask('ann', `PUT ${at}`, {
      digest: draft.digest,
      features: both,
      segments: { paying, testers: { ...testers, members: ['u2', 'u3', 'u4'] }, large },
    });
    await publish(draft.id, 0);
    await ask('bob', `POST ${at}/approve`, { digest: changed.digest });
    await publish(draft.id, 0);
    await ask('vic', 'GET config');
    await ask('vic', 'GET client-config');
    await ask('eme', 'POST emergency', { feature: 'beta', killed: true, reason: 'broken' });
    // Somebody who does not know segments keeps them.
    const old = await ask('ann', 'POST drafts', { features: { beta: both.beta } });
    await ask('ann', `PUT drafts/${old.id}`, { digest: old.digest, features: both });
    await ask('ann', `PUT drafts/${old.id}`, {
      digest: old.digest,
      features: both,
      segments: {},
    });
    const gone = await ask('ann', 'POST drafts', { features: {}, segments: {} });
    await ask('ann', `POST drafts/${gone.id}/validate`);
    await ask('bob', `POST drafts/${gone.id}/approve`, { digest: gone.digest });
    await publish(gone.id, 2);
    await ask('vic', 'GET client-config');
    await ask('rel', 'POST rollback', { to: 1, expectedRevision: 3, reason: 'back' });
    await ask('bob', 'GET audit?after=6');
    await ask('bob', 'GET audit/verification');
  }),
  await record('a draft cannot undo what it has not seen', async (ask) => {
    const old = await ask('ann', 'POST drafts', { features: {} });
    await ask('bob', `POST drafts/${old.id}/approve`, { digest: old.digest });
    await publishAll(ask, rollout(1_000), 0);
    await ask('rel', `POST drafts/${old.id}/publish`, { expectedRevision: 1, reason: 'r' });
    await ask('ann', `PUT drafts/${old.id}`, { digest: old.digest, features: {}, base: 0 });
    const next = await ask('ann', `PUT drafts/${old.id}`, {
      digest: old.digest,
      features: { ...rollout(500), limit: { assign: 1e20 } },
      base: 1,
    });
    await ask('ann', `POST drafts/${old.id}/validate`);
    await ask('ann', `POST drafts/${old.id}/simulate`, {
      contexts: ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8', 'u9'].map((id) => context(id)),
    });
    await ask('ann', `POST drafts/${old.id}/archive`);
    await ask('ann', `POST drafts/${old.id}/archive`);
    await ask('bob', `POST drafts/${old.id}/approve`, { digest: next.digest });
    await ask('rel', `POST drafts/${old.id}/schedule`, { atMs: 1, reason: 'r' });
    await ask('ann', 'GET drafts/nope');
    // Each is compared with the published rollout of 10 percent.
    for (const after of [
      rollout(1_000, 'other'),
      { theme: { ruleAssignments: [{ id: 'half', value: 'bold' }] } },
      {},
      {
        theme: {
          ruleAssignments: [
            {
              id: 'half',
              rollout: {
                key: 'r',
                identity: 'subjectId',
                allocations: [
                  { value: 'bold', weightBps: 200 },
                  { value: 'new', weightBps: 5_000 },
                ],
                holdout: { key: 'h', percentageBps: 100 },
              },
            },
          ],
        },
      },
      {
        theme: {
          ruleAssignments: [
            {
              id: 'renamed',
              rollout: {
                key: 'r',
                identity: 'subjectId',
                value: 'new',
                percentageBps: 2_000,
                holdout: { key: 'h', percentageBps: 100 },
              },
            },
          ],
        },
      },
    ]) {
      const draft = await ask('ann', 'POST drafts', { features: after });
      await ask('ann', `POST drafts/${draft.id}/validate`);
    }
  }),
  await record('kill switches outlive publications and rollbacks', async (ask, run) => {
    const kill = (feature: unknown, more: object = {}) => ({
      feature,
      killed: true,
      reason: 'fraud',
      ...more,
    });
    await ask('ann', 'POST emergency', kill('payments'));
    await ask('eme', 'POST emergency', kill('payments', { untilMs: 50_000 }));
    await publishAll(ask, { payments: { enforce: true } }, 1);
    await ask('eme', 'POST emergency', kill('chat'));
    await publishAll(ask, {}, 3);
    await ask('rel', 'POST rollback', { to: 2, expectedRevision: 3, reason: 'worse' });
    await ask('rel', 'POST rollback', { to: 9, expectedRevision: 4, reason: 'worse' });
    await ask('rel', 'POST rollback', { to: 0, expectedRevision: 4, reason: 'worse' });
    await ask('rel', 'POST rollback', { to: 2, expectedRevision: 4, reason: 'worse' });
    await ask('eme', 'POST emergency', { feature: 'chat', killed: false, reason: 'fixed' });
    await ask('eme', 'POST emergency', { feature: 'chat', killed: false, reason: 'again' });
    for (const body of [
      kill('nope'),
      kill('toString'),
      kill('__proto__', { killed: false }),
      kill('payments', { reason: ' \u00a0\ufeff' }),
      kill('payments', { reason: 'x'.repeat(2_001) }),
      kill('payments', { reason: '\u0085' }),
      kill('payments', { untilMs: 1 }),
      kill('payments', { untilMs: 8_640_000_000_000_001 }),
      kill('payments', { killed: 'false' }),
      kill('payments', { killed: false, untilMs: 90_000 }),
      kill(5),
      {},
    ])
      await ask('eme', 'POST emergency', body);
    // A definition that leaves while its switch is on blocks publication, not emergencies.
    await run({ definitions: without('payments', 'beta') });
    const draft = await ask('ann', 'POST drafts', { features: {} });
    await ask('ann', `POST drafts/${draft.id}/validate`);
    await ask('bob', `POST drafts/${draft.id}/approve`, { digest: draft.digest });
    const body = { expectedRevision: 7, reason: 'r' };
    await ask('rel', `POST drafts/${draft.id}/publish`, body);
    await ask('rel', 'POST rollback', { to: 4, ...body });
    await ask('eme', 'POST emergency', kill('chat'));
    await ask('eme', 'POST emergency', { feature: 'payments', killed: false, reason: 'gone' });
    await ask('rel', `POST drafts/${draft.id}/publish`, { ...body, expectedRevision: 9 });
    await ask('bob', 'GET audit/verification');
    await ask('bob', 'GET audit');
  }),
  await record('a lapsed kill switch blocks nothing', async (ask, run, clock) => {
    await ask('eme', 'POST emergency', {
      feature: 'payments',
      killed: true,
      reason: 'r',
      untilMs: 2_000,
    });
    await run({ definitions: without('payments', 'beta') });
    clock.now = 2_000;
    await publishAll(ask, { theme: { assign: 'new' } }, 1);
  }),
  await record('schedules are checked again when they are due', async (ask, run, clock) => {
    const plan = async (content: object, atMs: number) => {
      const draft = await ask('ann', 'POST drafts', { features: content });
      await ask('bob', `POST drafts/${draft.id}/approve`, { digest: draft.digest });
      await ask('rel', `POST drafts/${draft.id}/schedule`, { atMs, reason: 'launch' });
      return draft;
    };
    const first = await plan({ theme: { assign: 'new' } }, 5_000);
    const second = await plan({ theme: { assign: 'bold' } }, 6_000);
    await ask('ann', `POST drafts/${first.id}/schedule`, { atMs: 1, reason: 'r' });
    await ask('rel', `POST drafts/${first.id}/schedule`, { atMs: null, reason: 'r' });
    await ask('rel', `POST drafts/${first.id}/schedule`, { atMs: 8.64e15 + 1, reason: 'r' });
    await ask('rel', `POST drafts/${first.id}/schedule`, { atMs: 1, reason: 'r', digest: 'x' });
    await run({ runDue: production });
    await ask('eme', 'POST emergency', { feature: 'chat', killed: true, reason: 'r' });
    clock.now = 7_000;
    await run({ runDue: production });
    await run({ runDue: production });
    await ask('ann', `GET drafts/${first.id}`);
    await ask('ann', `GET drafts/${second.id}`);
    const third = await plan({}, 8_000);
    await ask('rel', `POST drafts/${third.id}/schedule`, { reason: 'not yet' });
    await ask('rel', `POST drafts/${third.id}/schedule`, { atMs: 8_000, reason: 'again' });
    await run({ revoke: 'rel' });
    clock.now = 9_000;
    await run({ runDue: production });
    await ask('ann', `GET drafts/${third.id}`);
    await ask('org', 'GET audit');
    await ask('org', 'GET audit/verification');
  }),
  await record('tenants are separate and limited', async (ask, run) => {
    await publishAll(ask, { theme: { assign: 'bold' }, chat: { assign: true } }, 0);
    await ask('ten', `POST ${acme}/drafts`, { features: { chat: { assign: true } } });
    const draft = await ask('ten', `POST ${acme}/drafts`, {
      features: { theme: { assign: 'new' } },
    });
    await ask('ten', `POST ${acme}/drafts/${draft.id}/approve`, { digest: draft.digest });
    await ask('two', `POST ${acme}/drafts/${draft.id}/approve`, { digest: draft.digest });
    await ask('ten', `POST ${acme}/drafts/${draft.id}/simulate`, { contexts: [context('u')] });
    await ask('ann', `POST ${acme}/drafts/${draft.id}/simulate`, { contexts: [context('u')] });
    await ask('ten', `POST ${acme}/drafts/${draft.id}/publish`, {
      expectedRevision: 0,
      reason: 'r',
    });
    await ask('ten', `POST ${acme}/emergency`, { feature: 'chat', killed: true, reason: 'r' });
    await ask('ten', `POST ${acme}/emergency`, { feature: 'payments', killed: true, reason: 'r' });
    await ask('ten', `POST ${acme}/emergency`, {
      feature: 'chat',
      killed: true,
      reason: 'r',
      untilMs: 90_000,
    });
    await ask('ten', `GET ${acme}/config`);
    await ask('ten', `GET ${acme}/client-config`);
    await ask('ten', `GET ${acme}/audit/verification`);
    await ask('ten', 'GET config');
    await ask('odd', 'GET config');
    await ask('ten', `GET ${production}/tenants/a%2Fb/config`);
    await ask('ann', `GET ${production}/tenants/a%2Fb/manifest`);
    await ask('ann', `GET ${production}/tenants/unknown/manifest`);
    await ask('ann', `GET ${production}/tenants/`);
    await ask('ann', `GET ${production}/tenants//manifest`);
    const project = await ask('ann', 'POST drafts', { features: { chat: { assign: false } } });
    const simulate = `POST drafts/${project.id}/simulate`;
    for (const contexts of [
      [context('u'), context('u', { tenantId: 'acme' }), context('v', { tenantId: 'a/b' })],
      [],
      [{}],
      [null],
      [context('x'.repeat(257))],
      [context('u', { nowMs: -1 })],
      [context('u', { attributes: [], capabilities: [1], extra: 1 })],
      [context('u', { tenantId: '' })],
      'no',
    ])
      await ask('ann', simulate, { contexts });
    await ask('dev', simulate, { contexts: [context('u', { tenantId: 'acme' })] });
    await run({ definitions: without('chat') });
    const left = await ask('ann', 'POST drafts', { features: {} });
    await ask('ann', `POST drafts/${left.id}/simulate`, { contexts: [context('u')] });
    await ask('ann', `POST drafts/${project.id}/simulate`, { contexts: [context('u')] });
    await ask('ten', `POST ${acme}/emergency`, { feature: 'theme', killed: true, reason: 'r' });
  }),
  await record('strangers, unknown places and odd paths', async (ask) => {
    for (const call of [
      'GET manifest',
      'GET nothing',
      'GET toString',
      'DELETE drafts/d1',
      'GET drafts/:id/publish',
      'GET revisions/x',
      'GET revisions/',
      'GET revisions/1.5',
      'GET revisions?before=x',
      'GET revisions?before=',
      'GET audit?after=-1',
      'GET propagation?periodMs=0',
      'GET %ff',
      'GET manifest/more',
      `GET ${staging}/manifest`,
      'GET /projects/shop/environments/none/manifest',
      'GET /projects/other/environments/production/manifest',
      `GET /projects/${'x'.repeat(257)}/environments/production/manifest`,
      'GET /projects/%20/environments/production/manifest',
      'GET /elsewhere',
    ]) {
      await ask('org', call);
      await ask('', call);
      await ask('nobody', call);
    }
    await ask('dev', `GET ${staging}/manifest`);
  }),
  await record('reports show how far a revision has spread', async (ask, _run, clock) => {
    await ask('vic', 'GET propagation');
    await publishAll(ask, {}, 0);
    await ask('ann', 'POST reports', { client: 'old', state: 'ready', revision: 1 });
    clock.now = 401_000;
    await ask('ann', 'POST reports', { client: 'one', state: 'ready', revision: 1 });
    await ask('ann', 'POST reports', { client: 'one', state: 'degraded', revision: 1 });
    await ask('ann', 'POST reports', { client: 'two', state: 'stale' });
    for (const body of [
      { client: 'x', state: 'fine' },
      { client: '', state: 'ready' },
      { client: 'x', state: 'ready', revision: 0 },
      { client: 'x', state: 'ready', revision: null },
    ])
      await ask('ann', 'POST reports', body);
    await ask('vic', 'POST reports', { client: 'x', state: 'ready' });
    await ask('vic', 'GET propagation');
    await ask('vic', 'GET propagation?periodMs=1000000');
  }),
];

/** Mulberry32. The same seed gives the same scenario. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const long = await Promise.all(
  [1, 2, 3].map((seed) =>
    record(
      `random actions, seed ${seed}`,
      async (ask, run, clock) => {
        const dice = random(seed);
        const pick = <T>(list: readonly T[]) => list[Math.floor(dice() * list.length)] as T;
        const number = (max: number) => Math.floor(dice() * max);
        const rule = (id: string, value: unknown) => ({
          id,
          ...(dice() < 0.3
            ? { if: { attribute: 'plan', op: 'eq', value: pick(['pro', 'é']) } }
            : {}),
          ...(dice() < 0.2 ? { window: { startMs: number(9_000) } } : {}),
          ...(dice() < 0.6
            ? {
                rollout: {
                  key: pick(['r', 's']),
                  identity: pick(['subjectId', 'tenantId']),
                  value,
                  percentageBps: number(10_050),
                  ...(dice() < 0.2 ? { holdout: { key: 'h', percentageBps: number(900) } } : {}),
                },
              }
            : { value }),
        });
        const content = (tenant: boolean): object =>
          tenant
            ? {
                ...(dice() < 0.6 ? { theme: { assign: pick(['old', 'new', 'bold']) } } : {}),
                ...(dice() < 0.4 ? { chat: { deny: dice() < 0.5 } } : {}),
              }
            : {
                ...(dice() < 0.7
                  ? {
                      theme: {
                        ruleAssignments: ['a', 'b', '10', '9']
                          .slice(number(3))
                          .map((id) => rule(id, pick(['old', 'new', 'bold']))),
                      },
                    }
                  : {}),
                ...(dice() < 0.4 ? { payments: { assign: dice() < 0.5 } } : {}),
                ...(dice() < 0.4
                  ? { limit: { assign: pick([0, 0.1, 1e-7, 12.25, 1e20, 3e20]) } }
                  : {}),
                ...(dice() < 0.3 ? { beta: { assign: true } } : {}),
                ...(dice() < 0.1 ? { chat: { assign: 'wrong' } } : {}),
              };
        const known = new Map<string, Draft[]>();
        const newest = new Map<string, number>();
        for (let i = 0; i < 350; i++) {
          clock.now += number(40);
          const at = pick([production, production, acme, staging]);
          const drafts = known.get(at) ?? [];
          known.set(at, drafts);
          const draft = pick(drafts);
          const revision = (newest.get(at) ?? 0) - (dice() < 0.1 ? 1 : 0);
          const by = (...able: string[]) =>
            dice() < 0.1 ? pick(['ann', 'vic', 'odd', 'ten', 'rel']) : pick([...able, 'org']);
          const reason = pick(['why', 'grün 👍', '"quoted"\n']);
          const kind = number(14);
          if (kind < 3 || !draft) {
            const made = await ask(by('ann'), `POST ${at}/drafts`, {
              features: content(at === acme),
            });
            if (made.id) drafts.push(made);
          } else if (kind === 3) {
            const made = await ask(by('ann'), `PUT ${at}/drafts/${draft.id}`, {
              digest: draft.digest,
              features: content(at === acme),
            });
            if (made.id) drafts[drafts.indexOf(draft)] = made;
          } else if (kind < 6)
            await ask(by('bob'), `POST ${at}/drafts/${draft.id}/approve`, { digest: draft.digest });
          else if (kind < 9) {
            const newestDraft = drafts.at(-1) as Draft;
            const made = await ask(by('rel'), `POST ${at}/drafts/${newestDraft.id}/publish`, {
              expectedRevision: revision,
              reason,
            });
            if (made.revision) newest.set(at, made.revision.revision);
          } else if (kind === 9) {
            await ask(by('rel'), `POST ${at}/drafts/${draft.id}/schedule`, {
              atMs: clock.now + number(400),
              reason,
            });
            const done = await run({ runDue: at });
            for (const { revision } of done) newest.set(at, revision.revision);
          } else if (kind === 10) {
            const made = await ask(by('rel'), `POST ${at}/rollback`, {
              to: 1 + number(revision + 1),
              expectedRevision: revision,
              reason,
            });
            if (made.revision) newest.set(at, made.revision.revision);
          } else if (kind === 11) {
            const made = await ask(by('eme'), `POST ${at}/emergency`, {
              feature: pick(['chat', 'theme', 'payments']),
              killed: dice() < 0.6,
              reason,
              ...(dice() < 0.2 ? { untilMs: clock.now + number(2_000) } : {}),
            });
            if (made.revision) newest.set(at, made.revision.revision);
          } else if (kind === 12)
            await ask(by('ann'), `POST ${at}/drafts/${draft.id}/simulate`, {
              contexts: Array.from({ length: 5 }, () => ({
                nowMs: number(20_000),
                subjectId: `u${number(1_000)}`,
                ...(dice() < 0.5 ? { tenantId: pick(['acme', 'a/b']) } : {}),
                attributes: { plan: pick(['pro', 'free', 'é']) },
              })),
            });
          else {
            await ask(by('ann'), `POST ${at}/drafts/${draft.id}/validate`);
            await ask(
              by('vic'),
              `GET ${at}/${pick(['config', 'client-config', 'revisions', 'drafts'])}`,
            );
          }
          if (dice() < 0.01)
            await run({ definitions: pick([definitions(), without('chat'), without('beta')]) });
        }
        for (const at of [production, acme, staging]) {
          await ask('org', `GET ${at}/audit`);
          await ask('org', `GET ${at}/audit/verification`);
        }
      },
      { hashed: true },
    ),
  ),
);
write('scenarios', {
  note: 'Requests and their answers, recorded by packages/gate/server/fixture/record.ts. Problems in `issues` and simulated decisions have no order. A draft created by step n (from 1) is called d<n>.',
  cases: scenarios,
});
write('random', {
  note: 'Like scenarios.json, with a hash of each answer. `issues` and simulated decisions are sorted by their canonical JSON (in UTF-16 order) before the answer is hashed; no answer is hashed as null.',
  cases: long,
});

const texts = [
  '{"b":1,"a":[true,null,"x"]}',
  '{"10":1,"9":2,"a":3,"01":4,"4294967294":5,"4294967295":6,"-1":7}',
  '{"\\ud83d\\ude00":1,"\\uffee":2,"z":3,"é":4}',
  '["\\u0000\\b\\t\\n\\f\\r\\u001f\\u007f\\u2028\\"\\\\/<"]',
  '[0,-0,1.0,1e3,0.1,1e-6,1e-7,1.5e-9,123456789012345680000,1e21,1.7976931348623157e308,5e-324]',
  '[9007199254740993,-9007199254740991,0.30000000000000004,-2.5e-8,-1e22,100000000000000000000]',
  '{}',
  '[]',
  '""',
];
write('canonical', {
  note: 'JSON text, its canonical form and the SHA-256 of that in UTF-8.',
  cases: await Promise.all(texts.map(async (text) => ({ text, ...(await canonicalOf(text)) }))),
});

/** Audit logs with one change each, as somebody with access to the database could make it. */
async function audits() {
  const scope: ControlScope = { project: 'shop', environment: 'production' };
  const store = memoryControlStore();
  let count = 0;
  let now = 1_000;
  const plane = (on: ControlStore) =>
    createControlPlane({
      store: on,
      authorize: () => true,
      manifest: () => definitions() as unknown as FeatureManifest,
      now: () => now++,
      newId: () => `d${++count}`,
    });
  const control = plane(store);
  const publish = async (content: object, revision: number) => {
    const { id, digest } = await control.createDraft({ id: 'ann' }, scope, content);
    await control.approve({ id: 'bob' }, scope, id, digest);
    await control.publish({ id: 'ann' }, scope, id, revision, 'r');
  };
  await publish({ theme: { assign: 'new' } }, 0);
  await control.emergency({ id: 'eme' }, scope, { feature: 'chat', killed: true, reason: 'r' });
  await publish({}, 2);
  await control.rollback({ id: 'ann' }, scope, 1, 3, 'r');
  const entries = await store.audit(scope, 0, 100);
  const revisions = (await store.revisions(scope, 100, 100)).toReversed();
  /** Computes the chain again after a change, as a careful forger would. */
  const chained = async (list: readonly AuditEntry[], known: readonly Revision[]) => {
    let previousHash = '';
    const result: AuditEntry[] = [];
    for (const { hash: _hash, ...entry } of list) {
      const revision = known.find((one) => one.revision === entry.revision);
      const next = {
        ...entry,
        seq: result.length + 1,
        previousHash,
        ...(revision ? { revisionHash: await hashOf(revision) } : {}),
      };
      previousHash = await hashOf(next);
      result.push({ ...next, hash: previousHash });
    }
    return result;
  };
  const alter = (n: number, change: (one: Revision) => object) =>
    revisions.map((one) => (one.revision === n ? { ...one, ...change(one) } : one)) as Revision[];
  const entry = (n: number, change: object) =>
    entries.map((one) => (one.seq === n ? { ...one, ...change } : one)) as AuditEntry[];
  const more = (one: Revision) => ({ content: { ...one.content, payments: { assign: false } } });
  const cases: [string, readonly AuditEntry[], readonly Revision[]][] = [
    ['untouched', entries, revisions],
    ['empty', [], []],
    ...entries.map(({ seq }): (typeof cases)[number] => [
      `entry ${seq} names another actor`,
      entry(seq, { actor: 'eve' }),
      revisions,
    ]),
    ['an entry is missing', entries.toSpliced(1, 1), revisions],
    [
      'two entries are swapped',
      entries.toSpliced(1, 2, ...entries.slice(1, 3).toReversed()),
      revisions,
    ],
    ['the newest entry is missing, its revision is not', entries.slice(0, -1), revisions],
    ['a revision is missing', entries, revisions.toSpliced(1, 1)],
    ['the content of a revision changed', entries, alter(1, more)],
    [
      'content differs from the review, in a new chain',
      await chained(entries, alter(3, more)),
      alter(3, more),
    ],
    [
      'a publication lifts a kill switch, in a new chain',
      await chained(
        entries,
        alter(3, () => ({ kills: {} })),
      ),
      alter(3, () => ({ kills: {} })),
    ],
    [
      'an emergency changes content, in a new chain',
      await chained(entries, alter(2, more)),
      alter(2, more),
    ],
    [
      'a rollback differs from its target, in a new chain',
      await chained(entries, alter(4, more)),
      alter(4, more),
    ],
    [
      'an author approved, in a new chain',
      await chained(
        entry(2, { actor: 'ann' }).map((one) =>
          one.seq === 3 ? { ...one, approvals: [{ by: 'ann', atMs: 1 }] } : one,
        ),
        revisions,
      ),
      revisions,
    ],
    [
      'the log was rewritten completely',
      await chained(entry(1, { actor: 'eve' }), revisions),
      revisions,
    ],
  ];
  return Promise.all(
    cases.map(async ([name, list, known]) => ({
      name,
      audit: list,
      revisions: known,
      expected: await plane({
        ...store,
        audit: async (_, seq, limit) => list.slice(seq, seq + limit),
        revision: async (_, n) =>
          n === undefined ? known.at(-1) : known.find(({ revision }) => revision === n),
      }).verifyAudit({ id: 'x' }, scope),
    })),
  );
}
write('audit', {
  note: 'Audit logs as they are stored, and what verification says about them. `scope` holds for all.',
  scope: { project: 'shop', environment: 'production' },
  cases: await audits(),
});
