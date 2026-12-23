import { describe, expect, test } from 'bun:test';
import {
  configured,
  createFeatures,
  defineFeatures,
  type EvaluationContext,
  type FeatureManifest,
} from '@joinbud/gate';
import {
  type Authorize,
  type ControlPlaneOptions,
  type ControlScope,
  type ControlStore,
  createControlPlane,
  permissions,
  type Revision,
} from './control.ts';
import { createFeaturesHandler, routes } from './handler.ts';
import { memoryControlStore } from './memory.ts';
import { authorizeByRole, type Role } from './roles.ts';
import { checkControlStore } from './testing.ts';

const manifest = defineFeatures({
  payments: { kind: 'boolean', default: true, safeDefault: false, bootstrap: 'default' },
  theme: {
    kind: 'variant',
    variants: ['old', 'new'],
    default: 'old',
    safeDefault: 'old',
    visibility: 'client-resolved',
    authority: { tenant: 'assign' },
  },
});
const scope = { project: 'shop', environment: 'production' };
const tenant = { ...scope, tenantId: 'acme' };
const [ann, bob, eve] = [{ id: 'ann' }, { id: 'bob' }, { id: 'eve' }];
const on = { theme: { assign: 'new' } };

function setup(options: Partial<ControlPlaneOptions> = {}) {
  let now = 1_000;
  let id = 0;
  const store = options.store ?? memoryControlStore();
  const control = createControlPlane({
    store,
    authorize: () => true,
    manifest: ({ project }) => (project === 'shop' ? manifest : undefined),
    now: () => now,
    newId: () => `d${++id}`,
    ...options,
  });
  const approved = async (content: object = on, at: ControlScope = scope) => {
    const draft = await control.createDraft(ann, at, content);
    return control.approve(bob, at, draft.id, draft.digest);
  };
  const publish = async (content: object = on, at: ControlScope = scope) => {
    const { id } = await approved(content, at);
    const revision = (await store.revision(at))?.revision ?? 0;
    return (await control.publish(ann, at, id, revision, 'release')).revision;
  };
  return {
    store,
    control,
    approved,
    publish,
    advance: (ms: number) => {
      now += ms;
    },
  };
}
const code = (action: Promise<unknown>) =>
  action.then(
    () => 'ok',
    (error: { code?: string }) => error.code ?? String(error),
  );

test('the memory store meets the storage contract', async () => {
  await checkControlStore(() => memoryControlStore());
});
test('the storage check notices a store that is not atomic', async () => {
  const broken = (): ControlStore => {
    const store = memoryControlStore();
    return {
      ...store,
      async commit(at, commit) {
        const last = await store.last(at);
        return store.commit(at, {
          ...commit,
          audit: { ...commit.audit, seq: (last?.seq ?? 0) + 1 },
        });
      },
    };
  };
  await expect(checkControlStore(broken)).rejects.toThrow('Control store');
});

test('the storage check accepts reordered fields', async () => {
  const sorted = <T>(value: T): T =>
    typeof value !== 'object' || value === null
      ? value
      : Array.isArray(value)
        ? (value.map(sorted) as T)
        : (Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([key, item]) => [key, sorted(item)]),
          ) as T);
  await checkControlStore(() => {
    const store = memoryControlStore();
    const wrap = Object.entries(store).map(([name, method]) => [
      name,
      async (...args: never[]) => sorted(await (method as (...a: never[]) => unknown)(...args)),
    ]);
    return Object.fromEntries(wrap) as unknown as ControlStore;
  });
});
test('the storage check notices plausible mistakes in an adapter', async () => {
  const shared = ({ project, environment }: ControlScope) => ({ project, environment });
  const mistakes: Record<string, (store: ControlStore) => Partial<ControlStore>> = {
    'one revision ignores the tenant': (store) => ({
      revision: async (at, n) => (await store.revision(at, n)) ?? store.revision(shared(at), n),
    }),
    'the list of revisions ignores the tenant': (store) => ({
      revisions: async (at, before, limit) =>
        [
          ...(await store.revisions(at, before, limit)),
          ...(at.tenantId ? await store.revisions(shared(at), before, limit) : []),
        ].slice(0, limit),
    }),
    'the audit log ignores the tenant': (store) => ({
      audit: async (at, seq, limit) => {
        const own = await store.audit(at, seq, limit);
        return own.length ? own : store.audit(shared(at), seq, limit);
      },
    }),
    'open drafts ignore the tenant': (store) => ({
      drafts: async (at) => [
        ...(await store.drafts(at)),
        ...(at.tenantId ? [] : await store.drafts({ ...at, tenantId: 't' })),
      ],
    }),
    'the last entry is found in text order': (store) => ({
      last: async (at) =>
        [...(await store.audit(at, 0, 1_000))]
          .sort((a, b) => (String(a.seq) < String(b.seq) ? -1 : 1))
          .at(-1),
    }),
    'the last entry is found by time': (store) => ({
      last: async (at) =>
        [...(await store.audit(at, 0, 1_000))].sort((a, b) => b.atMs - a.atMs || a.seq - b.seq)[0],
    }),
    'the newest revision is that of the last entry': (store) => ({
      revision: async (at, n) => {
        const number = n ?? (await store.last(at))?.revision;
        return number === undefined ? undefined : store.revision(at, number);
      },
    }),
    'fields of an entry are dropped': (store) => ({
      commit: (at, { audit: { changes: _changes, ...audit }, ...rest }) =>
        store.commit(at, { ...rest, audit }),
    }),
    'fields of a draft are dropped': (store) => ({
      draft: async (at, id) => {
        const draft = await store.draft(at, id);
        if (!draft) return undefined;
        const { schedule: _schedule, ...rest } = draft;
        return rest;
      },
    }),
    'a large bound overflows': (store) => ({
      revisions: (at, before, limit) => store.revisions(at, before | 0, limit),
    }),
    'a draft survives a refused commit': (store) => {
      const kept = new Map<string, NonNullable<Awaited<ReturnType<ControlStore['draft']>>>>();
      return {
        commit: (at, commit) => {
          if (commit.draft) kept.set(JSON.stringify([at, commit.draft.id]), commit.draft);
          return store.commit(at, commit);
        },
        draft: async (at, id) => kept.get(JSON.stringify([at, id])),
      };
    },
  };
  for (const [name, mistake] of Object.entries(mistakes)) {
    const create = () => {
      const store = memoryControlStore();
      return { ...store, ...mistake(store) };
    };
    const outcome = await checkControlStore(create).then(
      () => 'accepted',
      (error: Error) => error.message.split(':')[0],
    );
    expect([name, outcome]).toEqual([name, 'Control store']);
  }
});

describe('A-13: drafts and publication', () => {
  test('a draft is reviewed, published and served to engines', async () => {
    const { control, publish } = setup();
    const { config, revision } = await publish();
    expect([revision, config.issuedAtMs]).toEqual([1, 1_000]);
    const engine = createFeatures({
      definitions: manifest,
      project: configured('shop'),
      environment: 'production',
      config,
    });
    expect(engine.scope({ environment: 'production', nowMs: 0 }).variant('theme')).toBe('new');
    expect((await control.revision(ann, scope)).config).toEqual(config);
    expect(await control.drafts(ann, scope)).toEqual([]);
  });
  test('content must fit the definitions, and holds no kill switch', async () => {
    const { control, store } = setup();
    for (const content of [
      { nope: {} },
      { theme: { assign: 'blue' } },
      { payments: { killSwitch: true } },
      { payments: { killSwitchUntilMs: 5 } },
      [],
      null,
      JSON.parse('{"__proto__": {}}'),
    ])
      expect(await code(control.createDraft(ann, scope, content))).toBe('invalid');
    expect(await store.last(scope)).toBeUndefined();
  });
  test('approval needs somebody else, and is for exactly the content reviewed', async () => {
    const { control } = setup({ approvals: 2 });
    const { id, digest } = await control.createDraft(ann, scope, on);
    expect(await code(control.approve(ann, scope, id, digest))).toBe('own-draft');
    await control.approve(bob, scope, id, digest);
    expect(await code(control.approve(bob, scope, id, digest))).toBe('conflict');
    expect(await code(control.publish(ann, scope, id, 0, 'r'))).toBe('approval-required');
    const edited = await control.updateDraft(eve, scope, id, digest, {});
    expect(edited.approvals).toEqual([]);
    expect(await code(control.approve(bob, scope, id, digest))).toBe('conflict');
    for (const author of [ann, eve])
      expect(await code(control.approve(author, scope, id, edited.digest))).toBe('own-draft');
    expect(await code(control.updateDraft(ann, scope, id, digest, on))).toBe('conflict');
  });
  test('of concurrent publications exactly one wins', async () => {
    const run = setup();
    const drafts = await Promise.all(Array.from({ length: 10 }, () => run.approved()));
    const results = await Promise.all(
      drafts.map(({ id }) => code(run.control.publish(ann, scope, id, 0, 'r'))),
    );
    expect(results.sort()).toEqual([...Array(9).fill('conflict'), 'ok']);
    expect((await run.control.revision(ann, scope)).revision).toBe(1);
    expect(await run.control.verifyAudit(ann, scope)).toMatchObject({ ok: true, length: 21 });
  });
  test('a draft written for older content cannot undo what came since', async () => {
    const run = setup();
    const old = await run.approved({});
    await run.publish();
    expect(await code(run.control.publish(ann, scope, old.id, 1, 'r'))).toBe('conflict');
    const again = await run.control.updateDraft(ann, scope, old.id, old.digest, {});
    await run.control.approve(bob, scope, old.id, again.digest);
    expect(await code(run.control.publish(ann, scope, old.id, 1, 'r'))).toBe('ok');
    expect(await code(run.control.publish(ann, scope, old.id, 2, 'r'))).toBe('conflict');
  });
  test('an archived draft is closed', async () => {
    const run = setup();
    const { id, digest } = await run.approved();
    await run.control.archiveDraft(ann, scope, id);
    for (const action of [
      run.control.publish(ann, scope, id, 0, 'r'),
      run.control.approve(eve, scope, id, digest),
      run.control.schedule(ann, scope, id, 1, 'r'),
      run.control.archiveDraft(ann, scope, id),
    ])
      expect(await code(action)).toBe('conflict');
  });
  test('validation and simulation show what would change, and store nothing', async () => {
    const run = setup();
    await run.publish({});
    const { id } = await run.control.createDraft(ann, scope, on);
    const before = await run.store.last(scope);
    expect(await run.control.validate(ann, scope, id)).toMatchObject({
      issues: [],
      changes: [{ feature: 'theme', after: { assign: 'new' } }],
    });
    // The environment comes from the scope, whatever a context says.
    const contexts = [{ environment: 'staging', nowMs: 0 }];
    expect(await run.control.simulate(ann, scope, id, contexts)).toMatchObject([
      { context: 0, feature: 'theme', before: { value: 'old' }, after: { value: 'new' } },
    ]);
    expect(
      await code(run.control.simulate(ann, scope, id, [{}] as unknown as EvaluationContext[])),
    ).toBe('invalid');
    expect(await run.store.last(scope)).toEqual(before);
  });
  test('simulating for a tenant needs permission to read that tenant', async () => {
    const run = setup({
      authorize: (_, permission, { tenantId }) => permission !== 'read' || tenantId !== 'acme',
    });
    const { id } = await run.control.createDraft(ann, scope, on);
    const contexts = (tenantId: string) => [{ environment: 'production', nowMs: 0, tenantId }];
    expect(await code(run.control.simulate(ann, scope, id, contexts('other')))).toBe('ok');
    expect(await code(run.control.simulate(ann, scope, id, contexts('acme')))).toBe('denied');
  });
});

describe('A-13: rules that a review found broken', () => {
  const kill = (feature: string, extra: object = {}) =>
    ({ feature, killed: true, reason: 'r', ...extra }) as const;
  test('nothing is published while a kill switch cannot be kept', async () => {
    let current: FeatureManifest = manifest;
    const run = setup({ manifest: () => current });
    await run.publish({});
    await run.control.emergency(bob, scope, kill('payments'));
    current = defineFeatures({ theme: manifest.features.theme });
    const missing = { path: 'features.payments', code: 'unknown-feature' } as const;
    const draft = await run.approved();
    expect((await run.control.validate(ann, scope, draft.id)).issues).toEqual([missing]);
    expect(await code(run.control.publish(ann, scope, draft.id, 2, 'r'))).toBe('invalid');
    expect(await code(run.control.rollback(ann, scope, 1, 2, 'r'))).toBe('invalid');
    const restore = { feature: 'payments', killed: false, reason: 'gone' };
    expect((await run.control.emergency(bob, scope, restore)).issues).toEqual([]);
    expect(await code(run.control.publish(ann, scope, draft.id, 3, 'r'))).toBe('ok');
  });
  test('a lapsed kill switch of a removed feature is in nobody’s way', async () => {
    let current: FeatureManifest = manifest;
    const run = setup({ manifest: () => current });
    await run.control.emergency(bob, scope, kill('payments', { untilMs: 1_500 }));
    run.advance(1_000);
    current = defineFeatures({ theme: manifest.features.theme });
    expect((await run.publish()).revision).toBe(2);
  });
  test('an obsolete tenant denial does not disable a new one', async () => {
    let current: FeatureManifest = manifest;
    const run = setup({ manifest: () => current });
    await run.control.emergency(bob, tenant, kill('theme'));
    const { authority: _authority, ...theme } = manifest.features.theme;
    current = defineFeatures({
      theme,
      chat: {
        kind: 'boolean',
        default: true,
        safeDefault: false,
        authority: { tenant: 'restrict' },
      },
    });
    const { revision, issues } = await run.control.emergency(bob, tenant, kill('chat'));
    expect(issues).toEqual([{ path: 'features.theme', code: 'authority' }]);
    const engine = createFeatures({
      definitions: current,
      project: configured('shop'),
      environment: 'production',
    });
    expect(engine.apply(revision.config, 'acme').ok).toBe(true);
  });
  test('times that engines refuse are refused', async () => {
    const { control, approved } = setup();
    const untilMs = Number.MAX_SAFE_INTEGER;
    expect(await code(control.emergency(bob, scope, kill('payments', { untilMs })))).toBe(
      'invalid',
    );
    const { id } = await approved();
    expect(await code(control.schedule(ann, scope, id, untilMs, 'r'))).toBe('invalid');
  });
  test('names of Object members are not kill switches', async () => {
    const { control, store } = setup();
    for (const feature of ['toString', 'constructor', '__proto__'])
      expect(
        await code(control.emergency(bob, scope, { feature, killed: false, reason: 'r' })),
      ).toBe('not-found');
    expect(await store.last(scope)).toBeUndefined();
  });
  test('a crowd of writers neither stops emergencies nor cancels a schedule', async () => {
    const run = setup();
    const { id } = await run.approved();
    await run.control.schedule(ann, scope, id, 1, 'launch');
    const crowd = Array.from({ length: 80 }, () =>
      run.control.schedule(ann, scope, id, 1, 'launch'),
    );
    const kills = Array.from({ length: 80 }, () =>
      code(run.control.emergency(bob, scope, kill('payments'))),
    );
    expect(new Set(await Promise.all(kills))).toEqual(new Set(['ok']));
    // The crowd was first, but let the emergencies pass.
    expect((await run.store.last(scope))?.seq).toBeLessThan(90);
    await Promise.all(crowd);
    // Another process keeps winning, so this one gives up for now.
    let lost = 0;
    const busy = createControlPlane({
      store: {
        ...run.store,
        commit: async (at, commit) => lost++ >= 50 && run.store.commit(at, commit),
      },
      authorize: () => true,
      manifest: () => manifest,
    });
    expect(await busy.runDue(scope)).toEqual([]);
    expect((await run.control.draft(ann, scope, id)).schedule).toBeDefined();
    expect((await run.control.runDue(scope)).length).toBe(1);
  });
  test('a used draft identifier is refused', async () => {
    const run = setup({ newId: () => 'same' });
    await run.approved();
    expect(await code(run.control.createDraft(eve, scope, {}))).toBe('conflict');
    expect((await run.control.draft(ann, scope, 'same')).authors).toEqual(['ann']);
  });
  test('content made from an older revision does not become a draft unnoticed', async () => {
    const run = setup();
    const { id, digest } = await run.control.createDraft(ann, scope, on, 0);
    await run.publish({ payments: { assign: true } });
    expect(await code(run.control.createDraft(ann, scope, on, 0))).toBe('conflict');
    expect(await code(run.control.updateDraft(ann, scope, id, digest, on, 0))).toBe('conflict');
    expect(await code(run.control.createDraft(ann, scope, on, 1))).toBe('ok');
    expect(await code(run.control.createDraft(ann, scope, on, -1))).toBe('invalid');
    expect(await code(run.control.updateDraft(ann, scope, id, digest, on, 1))).toBe('ok');
  });
  test('an update cannot bring back segments that others replaced', async () => {
    const run = setup();
    const { id, digest } = await run.control.createDraft(ann, scope, on);
    const segments = { team: { if: { attribute: 'subjectId', op: 'eq', value: 'u1' } } };
    const newer = await run.control.createDraft(ann, scope, on, 0, undefined, segments);
    await run.control.approve(bob, scope, newer.id, newer.digest);
    await run.control.publish(ann, scope, newer.id, 0, 'r');
    const update = (given?: object | null) =>
      code(run.control.updateDraft(ann, scope, id, digest, on, 1, undefined, given));
    const answers = [await update(), await update(null), await update(segments)];
    expect(answers).toEqual(['conflict', 'conflict', 'ok']);
  });
  test('only the content the publisher saw is published', async () => {
    const run = setup();
    const { id, digest } = await run.approved();
    const changed = await run.control.updateDraft(ann, scope, id, digest, {});
    await run.control.approve(bob, scope, id, changed.digest);
    const publish = (seen: string) => code(run.control.publish(ann, scope, id, 0, 'r', seen));
    expect([await publish(digest), await publish(changed.digest)]).toEqual(['conflict', 'ok']);
  });
  test('a schedule survives a failing permission check, but not a denial', async () => {
    let answer: () => boolean = () => true;
    const run = setup({ authorize: () => answer() });
    const { id } = await run.approved();
    await run.control.schedule(ann, scope, id, 1, 'launch');
    answer = () => {
      throw new Error('database down');
    };
    expect(await run.control.runDue(scope)).toEqual([]);
    expect((await run.store.draft(scope, id))?.schedule).toBeDefined();
    answer = () => false;
    expect(await run.control.runDue(scope)).toEqual([]);
    expect((await run.store.draft(scope, id))?.schedule).toBeUndefined();
  });
  test('the audit log starts with its newest entries', async () => {
    const { control } = setup();
    const { id } = await control.createDraft(ann, scope, {});
    for (let i = 2; i <= 130; i++)
      await control.schedule(ann, scope, id, i % 2 ? undefined : 9_000, 'r');
    const range = (list: readonly { seq: number }[]) => [list[0]?.seq, list.at(-1)?.seq];
    expect(range(await control.audit(bob, scope))).toEqual([31, 130]);
    expect(range(await control.audit(bob, scope, 0))).toEqual([1, 100]);
    expect(range(await control.audit(bob, scope, 120))).toEqual([121, 130]);
  });
  test('reports are only kept for scopes that exist', async () => {
    const { control } = setup();
    const nowhere = { ...scope, project: 'nowhere' };
    const report = { client: 'c', state: 'ready' } as const;
    expect(await code(control.report(ann, nowhere, report))).toBe('not-found');
    expect(await code(control.report(ann, scope, report))).toBe('ok');
  });
  test('a repair can be simulated, although what is published no longer fits', async () => {
    let current: FeatureManifest = manifest;
    const run = setup({ manifest: () => current });
    const acme = { ...scope, tenantId: 'acme' };
    await run.publish({ theme: { assign: 'new' }, payments: { assign: true } });
    await run.publish({ theme: { assign: 'new' } }, acme);
    const theme = { ...manifest.features.theme, variants: ['old', 'newer'] };
    current = defineFeatures({ ...manifest.features, theme } as never);
    const contexts = [{ environment: 'production', nowMs: 1, tenantId: 'acme' }];
    const { id } = await run.control.createDraft(ann, scope, { payments: { assign: false } });
    const changes = await run.control.simulate(ann, scope, id, contexts);
    // Policies that still fit are compared.
    expect(changes.map(({ feature }) => feature)).toEqual(['payments']);
    const repair = await run.control.createDraft(ann, acme, { theme: { assign: 'newer' } });
    expect(await code(run.control.simulate(ann, acme, repair.id, contexts))).toBe('ok');
  });
  test('a policy is compared, although one with a longer name no longer fits', async () => {
    const { payments } = manifest.features;
    let current: FeatureManifest = defineFeatures({ payments, 'payments.card': payments });
    const run = setup({ manifest: () => current });
    await run.publish({ payments: { assign: true }, 'payments.card': { assign: true } });
    await run.control.emergency(bob, scope, kill('payments.card'));
    current = defineFeatures({ payments });
    const { id } = await run.control.createDraft(ann, scope, { payments: { assign: false } });
    const contexts = [{ environment: 'production', nowMs: 1 }];
    expect(await run.control.simulate(ann, scope, id, contexts)).toMatchObject([
      { feature: 'payments', before: { value: true }, after: { value: false } },
    ]);
  });
  test('verification finds reviews by authors and changes that the log does not explain', async () => {
    const memory = memoryControlStore();
    /** Reads of a database that somebody changes for a moment. */
    let tamper: Partial<ControlStore> = {};
    const store = new Proxy(memory, {
      get: (target, name) => Reflect.get({ ...target, ...tamper }, name),
    });
    const run = setup({ store });
    const verify = async () => (await run.control.verifyAudit(ann, scope)).ok;
    const during = async (change: Partial<ControlStore>, action: () => Promise<unknown>) => {
      tamper = change;
      await action();
      tamper = {};
    };
    const swap = (change: (revision: Revision) => Partial<Revision>): Partial<ControlStore> => ({
      revision: async (at, number) => {
        const found = await memory.revision(at, number);
        return found && { ...found, ...change(found) };
      },
    });
    await run.publish();
    await run.control.emergency(bob, scope, kill('payments'));
    await run.publish({});
    expect(await verify()).toBe(true);
    await run.control.rollback(ann, scope, 1, 3, 'back');
    expect(await verify()).toBe(true);
    const cases: [Partial<ControlStore>, () => Promise<unknown>][] = [
      [swap(() => ({ content: {} })), () => run.control.rollback(ann, scope, 1, 4, 'back')],
      [swap(() => ({ kills: {} })), () => run.control.rollback(ann, scope, 1, 4, 'back')],
      [swap(() => ({ content: {} })), () => run.control.emergency(bob, scope, kill('theme'))],
      [swap(() => ({ kills: {} })), () => run.control.emergency(bob, scope, kill('theme'))],
    ];
    const saved = await Promise.all([memory.audit(scope, 0, 100), memory.revisions(scope, 99, 99)]);
    for (const [change, action] of cases) {
      const copy = memoryControlStore();
      for (const audit of saved[0]) {
        const revision = saved[1].find((item) => item.revision === audit.revision);
        await copy.commit(scope, { audit, ...(revision ? { revision } : {}) });
      }
      Object.assign(memory, copy);
      expect(await verify()).toBe(true);
      await during(change, action);
      expect(await verify()).toBe(false);
    }
  });
  test('verification finds an approval by an author', async () => {
    const memory = memoryControlStore();
    let authors: readonly string[] | undefined;
    const store: ControlStore = {
      ...memory,
      draft: async (at, id) => {
        const found = await memory.draft(at, id);
        return found && (authors ? { ...found, authors } : found);
      },
    };
    const run = setup({ store });
    const { id, digest } = await run.control.createDraft(ann, scope, on);
    authors = [];
    await run.control.approve(ann, scope, id, digest, 'fine');
    authors = undefined;
    expect((await run.control.audit(ann, scope)).at(-1)).toMatchObject({ reason: 'fine' });
    await run.control.publish(ann, scope, id, 0, 'release');
    expect(await run.control.verifyAudit(ann, scope)).toEqual({ ok: false, seq: 3 });
  });
  test('only the content the operator saw is scheduled', async () => {
    const run = setup();
    const { id, digest } = await run.control.createDraft(ann, scope, on);
    const changed = await run.control.updateDraft(ann, scope, id, digest, {});
    const schedule = (seen: string) => code(run.control.schedule(ann, scope, id, 9, 'r', seen));
    expect([await schedule(digest), await schedule(changed.digest)]).toEqual(['conflict', 'ok']);
  });
  test('monitoring that fails later does not end the process', async () => {
    const lost: unknown[] = [];
    const note = (error: unknown) => lost.push(error);
    process.on('unhandledRejection', note);
    const { control } = setup({
      authorize: () => false,
      onDenied: async () => {
        throw new Error('monitoring down');
      },
    });
    expect(await code(control.drafts(ann, scope))).toBe('denied');
    await Bun.sleep(5);
    process.off('unhandledRejection', note);
    expect(lost).toEqual([]);
  });
  test('a problem is listed once', async () => {
    let current: FeatureManifest = manifest;
    const run = setup({ manifest: () => current });
    await run.publish({ payments: { assign: true } });
    await run.control.emergency(bob, scope, kill('payments'));
    current = defineFeatures({ theme: manifest.features.theme });
    const { issues } = await run.control.emergency(bob, scope, kill('theme'));
    expect(issues).toEqual([{ path: 'features.payments', code: 'unknown-feature' }]);
  });
  test('the number of open drafts is limited', async () => {
    const { control } = setup();
    for (let i = 0; i < 100; i++) await control.createDraft(ann, scope, {});
    expect(await code(control.createDraft(ann, scope, {}))).toBe('limit');
    await control.archiveDraft(ann, scope, 'd1');
    expect(await code(control.createDraft(ann, scope, {}))).toBe('ok');
  });
  test('content altered after approval is not published', async () => {
    const store = memoryControlStore();
    const content = { payments: { assign: true } };
    const run = setup({
      store: {
        ...store,
        draft: async (at, id) => {
          const draft = await store.draft(at, id);
          return draft?.approvals.length ? { ...draft, content } : draft;
        },
      },
    });
    const { id } = await run.approved();
    expect(await code(run.control.publish(ann, scope, id, 0, 'r'))).toBe('invalid');
  });
  test('verification notices forged approvals, altered drafts and foreign logs', async () => {
    const verify = (store: ControlStore, at: ControlScope = scope) =>
      setup({ store }).control.verifyAudit(ann, at);
    const forged = memoryControlStore();
    const approval = { by: 'bob', atMs: 1 };
    const run = setup({
      store: {
        ...forged,
        draft: async (at, id) => {
          const draft = await forged.draft(at, id);
          return draft && { ...draft, approvals: [approval] };
        },
      },
    });
    const { id } = await run.control.createDraft(ann, scope, on);
    await run.control.publish(ann, scope, id, 0, 'r');
    expect(await verify(forged)).toEqual({ ok: false, seq: 2 });

    const { store, publish } = setup();
    await publish({}, tenant);
    expect(await verify(store, tenant)).toMatchObject({ ok: true });
    const other = { ...scope, tenantId: 'other' };
    const copied: ControlStore = {
      ...store,
      audit: (_, seq, limit) => store.audit(tenant, seq, limit),
      revision: (_, n) => store.revision(tenant, n),
    };
    expect(await verify(copied, other)).toEqual({ ok: false, seq: 1 });
  });
  test('tenant administrators cannot explore the policy of the project', async () => {
    const run = setup({
      authorize: ({ id }, permission, { tenantId }) =>
        tenantId === 'acme' || (id === 'ann' && permission === 'read'),
    });
    const { id } = await run.control.createDraft(bob, tenant, on);
    const contexts = [{ environment: 'production', nowMs: 0 }];
    expect(await code(run.control.simulate(bob, tenant, id, contexts))).toBe('denied');
    expect(await code(run.control.simulate(ann, tenant, id, contexts))).toBe('ok');
  });
  test('simulation limits identities, and ignores policies of removed features', async () => {
    let current: FeatureManifest = manifest;
    const run = setup({ manifest: () => current });
    await run.publish({ payments: { assign: true } });
    current = defineFeatures({ theme: manifest.features.theme });
    const { id } = await run.control.createDraft(ann, scope, on);
    const contexts = (subjectId: string) => [{ environment: 'production', nowMs: 0, subjectId }];
    expect(await run.control.simulate(ann, scope, id, contexts('u'))).toMatchObject([
      { feature: 'theme' },
    ]);
    expect(await code(run.control.simulate(ann, scope, id, contexts('u'.repeat(257))))).toBe(
      'invalid',
    );
  });
});

describe('A-13: rollback, emergency and schedule', () => {
  test('a rollback is a new revision that keeps kill switches', async () => {
    const run = setup();
    await run.publish({});
    await run.publish(on);
    await run.control.emergency(bob, scope, { feature: 'payments', killed: true, reason: 'fraud' });
    const { revision } = await run.control.rollback(ann, scope, 1, 3, 'worse');
    expect(revision).toMatchObject({ revision: 4, contentRevision: 4, content: {} });
    expect(revision.config).toMatchObject({
      rollbackOf: 1,
      features: { payments: { killSwitch: true } },
    });
    expect(await code(run.control.rollback(ann, scope, 1, 3, 'r'))).toBe('conflict');
    expect(await code(run.control.rollback(ann, scope, 9, 4, 'r'))).toBe('not-found');
  });
  test('a kill switch survives publication, and only an emergency action lifts it', async () => {
    const run = setup();
    // It works before anything was published, and without a review.
    await run.control.emergency(bob, scope, {
      feature: 'payments',
      killed: true,
      reason: 'fraud',
      untilMs: 5_000,
    });
    const { config } = await run.publish({ payments: { assign: true } });
    expect(config.features.payments).toEqual({
      assign: true,
      killSwitch: true,
      killSwitchUntilMs: 5_000,
    });
    const restored = await run.control.emergency(bob, scope, {
      feature: 'payments',
      killed: false,
      reason: 'fixed',
    });
    expect(restored.revision.config.features.payments).toEqual({ assign: true });
    for (const action of [
      { feature: 'payments', killed: false, reason: 'r' },
      { feature: 'nope', killed: true, reason: 'r' },
    ])
      expect(await code(run.control.emergency(bob, scope, action))).toBe('not-found');
    for (const action of [
      { feature: 'payments', killed: true, reason: ' ' },
      { feature: 'payments', killed: true, reason: 'r', untilMs: 1_000 },
      { feature: 'payments', killed: 'false', reason: 'r' },
    ])
      expect(await code(run.control.emergency(bob, scope, action as never))).toBe('invalid');
  });
  test('an emergency that races publications always takes effect', async () => {
    const run = setup();
    const { id } = await run.approved();
    await Promise.all([
      code(run.control.publish(ann, scope, id, 0, 'r')),
      run.control.emergency(bob, scope, { feature: 'payments', killed: true, reason: 'r' }),
      ...Array.from({ length: 10 }, () => run.control.createDraft(ann, scope, on)),
    ]);
    const { config } = await run.control.revision(ann, scope);
    expect(config.features.payments).toMatchObject({ killSwitch: true });
  });
  test('an emergency is not blocked by content that no longer fits the definitions', async () => {
    let current: FeatureManifest = manifest;
    const run = setup({ manifest: () => current });
    await run.publish(on);
    current = defineFeatures({ payments: manifest.features.payments });
    const { issues, revision } = await run.control.emergency(bob, scope, {
      feature: 'payments',
      killed: true,
      reason: 'r',
    });
    expect([issues.length, revision.revision]).toEqual([1, 2]);
    expect(await code(run.control.rollback(ann, scope, 1, 2, 'r'))).toBe('invalid');
  });
  test('a tenant emergency denies the feature to that tenant', async () => {
    const run = setup();
    const kill = { killed: true, reason: 'r' };
    const { revision } = await run.control.emergency(bob, tenant, { ...kill, feature: 'theme' });
    expect(revision.config).toMatchObject({
      tenantId: 'acme',
      features: { theme: { deny: true } },
    });
    expect(await run.store.revision(scope)).toBeUndefined();
    expect(await code(run.control.emergency(bob, tenant, { ...kill, feature: 'payments' }))).toBe(
      'invalid',
    );
  });
  test('a scheduled draft is published when due, also after an emergency', async () => {
    const run = setup();
    const { id } = await run.approved();
    await run.control.schedule(ann, scope, id, 2_000, 'launch');
    expect(await run.control.runDue(scope)).toEqual([]);
    await run.control.emergency(bob, scope, { feature: 'payments', killed: true, reason: 'r' });
    run.advance(1_000);
    const [published] = await run.control.runDue(scope);
    expect(published?.revision.config.features).toMatchObject({
      ...on,
      payments: { killSwitch: true },
    });
    expect(await run.control.runDue(scope)).toEqual([]);
    expect(await run.store.last(scope)).toMatchObject({ actor: 'ann', reason: 'launch' });
  });
  test('a schedule is checked again when it is due, and fails once', async () => {
    const reasons: ((run: ReturnType<typeof setup>, id: string) => unknown)[] = [
      (run) => run.publish({}),
      () => (allowed = false),
    ];
    let allowed = true;
    for (const spoil of reasons) {
      allowed = true;
      const run = setup({ authorize: (_, permission) => allowed || permission !== 'publish' });
      const { id } = await run.approved();
      await run.control.schedule(ann, scope, id, 1_500, 'launch');
      await spoil(run, id);
      run.advance(1_000);
      expect(await run.control.runDue(scope)).toEqual([]);
      expect(await run.store.last(scope)).toMatchObject({ action: 'publish', outcome: 'failed' });
      const last = await run.store.last(scope);
      await run.control.runDue(scope);
      expect(await run.store.last(scope)).toEqual(last);
      expect((await run.control.draft(ann, scope, id)).schedule).toBeUndefined();
    }
  });
  test('editing or cancelling removes a schedule', async () => {
    const run = setup();
    const { id, digest } = await run.approved();
    await run.control.schedule(ann, scope, id, 1, 'launch');
    expect((await run.control.schedule(ann, scope, id, undefined, 'no')).schedule).toBeUndefined();
    await run.control.schedule(ann, scope, id, 1, 'launch');
    const edited = await run.control.updateDraft(ann, scope, id, digest, {});
    expect(edited.schedule).toBeUndefined();
  });
});

describe('A-13: audit', () => {
  test('entries say who did what, why and with which effect', async () => {
    const run = setup();
    await run.publish();
    const entries = await run.control.audit(ann, scope);
    expect(entries.map(({ action, actor }) => [action, actor])).toEqual([
      ['draft.create', 'ann'],
      ['draft.approve', 'bob'],
      ['publish', 'ann'],
    ]);
    expect(entries[2]).toMatchObject({
      scope,
      reason: 'release',
      priorRevision: 0,
      revision: 1,
      draftId: 'd1',
      approvals: [{ by: 'bob' }],
      changes: [{ feature: 'theme', after: { assign: 'new' } }],
    });
    expect(await run.control.verifyAudit(ann, scope)).toEqual({
      ok: true,
      length: 3,
      hash: entries[2]?.hash as string,
    });
  });
  test('any alteration, gap or changed revision is detected', async () => {
    const run = setup();
    await run.publish();
    await run.publish({});
    const { store } = run;
    const audit = await store.audit(scope, 0, 100);
    const verify = (changes: Partial<ControlStore>) =>
      createControlPlane({
        store: { ...store, ...changes },
        authorize: () => true,
        manifest: () => manifest,
      }).verifyAudit(ann, scope);
    const serve = (list: typeof audit): Partial<ControlStore> => ({
      audit: async (_, seq, limit) => list.slice(seq, seq + limit),
    });
    // Storage may reorder fields.
    const shuffled = audit.map((e) => Object.fromEntries(Object.entries(e).reverse()));
    expect(await verify(serve(shuffled as unknown as typeof audit))).toMatchObject({ ok: true });
    for (const [i, entry] of audit.entries())
      expect(await verify(serve(audit.with(i, { ...entry, actor: 'eve' })))).toEqual({
        ok: false,
        seq: i + 1,
      });
    expect(await verify(serve(audit.toSpliced(1, 1)))).toEqual({ ok: false, seq: 2 });
    const forged = async (at: ControlScope, n?: number) => {
      const found = await store.revision(at, n);
      return found && { ...found, config: { ...found.config, features: {} } };
    };
    expect(await verify({ revision: forged })).toEqual({ ok: false, seq: 3 });
    // The content counts too, because a rollback publishes it again.
    const altered = async (at: ControlScope, n?: number) => {
      const found = await store.revision(at, n);
      return found && { ...found, content: { payments: { assign: true } } };
    };
    expect(await verify({ revision: altered })).toEqual({ ok: false, seq: 3 });
    const inserted = async (at: ControlScope, n?: number) => {
      const found = await store.revision(at, n);
      return found && n === undefined ? { ...found, revision: 3 } : found;
    };
    expect(await verify({ revision: inserted })).toEqual({ ok: false, seq: 7 });
  });
  test('a storage failure leaves neither a revision nor an entry', async () => {
    const store = memoryControlStore();
    let broken = false;
    const run = setup({
      store: {
        ...store,
        commit: async (...args) => {
          if (broken) throw new Error('database down');
          return store.commit(...args);
        },
      },
    });
    const { id } = await run.approved();
    broken = true;
    expect(await code(run.control.publish(ann, scope, id, 0, 'r'))).toContain('database down');
    expect([await store.revision(scope), (await store.last(scope))?.seq]).toEqual([undefined, 2]);
  });
  test('what storage returns cannot be changed', async () => {
    const { store, publish } = setup();
    await publish();
    const revision = await store.revision(scope);
    expect(() => {
      (revision as unknown as { config: { features: object } }).config.features = {};
    }).toThrow();
  });
});

test('reports show how far a revision has spread', async () => {
  const run = setup();
  await run.publish();
  await run.control.report(ann, scope, { client: 'old', state: 'ready', revision: 1 });
  run.advance(400_000);
  await run.control.report(ann, scope, { client: 'one', state: 'ready', revision: 1 });
  await run.control.report(ann, scope, { client: 'two', state: 'stale' });
  expect(await run.control.propagation(ann, scope)).toEqual({
    revision: 1,
    publishedAtMs: 1_000,
    clients: 2,
    current: 1,
    states: { ready: 1, stale: 1 },
    revisions: { '1': 1, none: 1 },
  });
  const bad = { client: 'x', state: 'fine' } as never;
  expect(await code(run.control.report(ann, scope, bad))).toBe('invalid');
});

describe('A-13: permissions over HTTP', () => {
  const root = 'https://admin.test/api/projects/shop/environments/production';
  const http = (options: Partial<ControlPlaneOptions> = {}, maxBodyBytes?: number) => {
    const run = setup(options);
    const errors: unknown[] = [];
    const handler = createFeaturesHandler({
      control: run.control,
      authenticate: (request) => {
        const id = request.headers.get('authorization');
        return id ? { id } : null;
      },
      basePath: '/api',
      onError: (error) => errors.push(error),
      ...(maxBodyBytes === undefined ? {} : { maxBodyBytes }),
    });
    const call = async (
      by: string,
      route: string,
      body?: unknown,
      headers: Record<string, string> = {},
      base = root,
    ) => {
      const [method, path] = route.split(' ');
      const response = await handler(
        new Request(`${base}/${path}`, {
          method,
          headers: {
            ...(by ? { authorization: by } : {}),
            ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
            ...headers,
          },
          ...(method === 'GET'
            ? {}
            : { body: typeof body === 'string' ? body : JSON.stringify(body ?? {}) }),
        }),
      );
      const text = await response.text();
      return { status: response.status, headers: response.headers, body: text && JSON.parse(text) };
    };
    return { ...run, call, errors };
  };

  test('every route refuses strangers and whoever lacks the permission', async () => {
    const denials: Authorize[] = [
      () => false,
      () => 1 as unknown as boolean,
      () => {
        throw new Error('directory down');
      },
      () => Promise.reject(new Error('directory down')),
    ];
    // Using storage before the check would throw here.
    const untouchable = new Proxy({} as ControlStore, {
      get: () => () => {
        throw new Error('storage was used');
      },
    });
    const body = {
      ...{ features: {}, digest: 'x', contexts: [], expectedRevision: 0, reason: 'r', atMs: 1 },
      ...{ to: 1, feature: 'payments', killed: true, client: 'c', state: 'ready' },
    };
    expect(Object.keys(routes).length).toBe(21);
    for (const route of Object.keys(routes)) {
      const path = route.replace(':id', '1');
      for (const authorize of denials) {
        const { call, errors } = http({ authorize, store: untouchable });
        expect([route, (await call('eve', path, body)).status]).toEqual([route, 403]);
        expect([route, (await call('', path, body)).status]).toEqual([route, 401]);
        expect(errors).toEqual([]);
      }
    }
  });
  test('each route asks for its own permission in the scope of the URL', async () => {
    const asked = new Map<string, string[]>();
    for (const route of Object.keys(routes)) {
      const seen: string[] = [];
      const { call } = http({
        authorize: (_, permission, at) => {
          seen.push(`${permission} ${JSON.stringify(at)}`);
          return false;
        },
      });
      const base = `${root}/tenants/a%2Fb`;
      const body = { project: 'other', tenantId: 'other' };
      await call('eve', route.replace(':id', '1'), body, {}, base);
      expect(seen).toEqual([
        expect.stringContaining('{"project":"shop","environment":"production","tenantId":"a/b"}'),
      ]);
      const permission = seen[0]?.split(' ')[0] ?? '';
      asked.set(permission, [...(asked.get(permission) ?? []), route]);
    }
    expect([...asked.keys()].sort()).toEqual([...permissions].sort());
    expect(asked.get('emergency')).toEqual(['POST emergency']);
    expect(asked.get('publish')).toEqual(['POST drafts/:id/publish', 'POST drafts/:id/schedule']);
    expect(asked.get('approve')).toEqual(['POST drafts/:id/approve']);
    expect(asked.get('client')).toEqual(['GET client-config']);
  });
  test('the whole flow works, with the actor from authentication', async () => {
    const { call } = http();
    const { body: draft } = await call('ann', 'POST drafts', { features: on, actor: 'bob' });
    const at = `drafts/${draft.id}`;
    expect((await call('ann', `POST ${at}/approve`, { digest: draft.digest })).status).toBe(403);
    expect((await call('bob', `POST ${at}/approve`, { digest: draft.digest })).status).toBe(200);
    const publish = { expectedRevision: 0, reason: 'release' };
    expect((await call('ann', `POST ${at}/publish`, publish)).body.revision.revision).toBe(1);
    expect((await call('ann', `POST ${at}/publish`, publish)).status).toBe(409);
    expect((await call('ann', 'GET audit?after=2')).body).toMatchObject([
      { actor: 'ann', action: 'publish' },
    ]);
    expect((await call('ann', 'GET audit/verification')).body.ok).toBe(true);
    expect((await call('ann', 'GET revisions')).body.length).toBe(1);
  });
  test('configuration is revalidated, private, and stripped for clients', async () => {
    const { call, publish, control } = http();
    expect((await call('ann', 'GET config')).status).toBe(404);
    await publish({ ...on, payments: { assign: true } });
    const full = await call('ann', 'GET config');
    expect([full.headers.get('etag'), full.headers.get('cache-control')]).toEqual([
      '"1"',
      'private, no-cache',
    ]);
    const cached = await call('ann', 'GET config', undefined, { 'if-none-match': 'W/"1"' });
    expect([cached.status, cached.body]).toEqual([304, '']);
    expect((await call('ann', 'GET client-config')).body.features).toEqual(on);
    const kill = { feature: 'payments', killed: true, reason: 'r' };
    await control.emergency(bob, scope, kill);
    const changed = await call('ann', 'GET config', undefined, { 'if-none-match': '"1"' });
    expect([changed.status, changed.body.revision]).toEqual([200, 2]);
  });
  test('tenants cannot reach each other', async () => {
    const { call, control } = http({
      authorize: ({ id }, _, { tenantId }) => id === tenantId,
    });
    const at = (name: string) => `${root}/tenants/${name}`;
    const { body: draft } = await call('acme', 'POST drafts', { features: on }, {}, at('acme'));
    expect((await call('acme', `GET drafts/${draft.id}`, undefined, {}, at('acme'))).status).toBe(
      200,
    );
    expect((await call('acme', `GET drafts/${draft.id}`, undefined, {}, at('evil'))).status).toBe(
      403,
    );
    // Someone else's draft looks like one that does not exist.
    const [other, unknown] = await Promise.all(
      [draft.id, 'nope'].map((id) => call('evil', `GET drafts/${id}`, undefined, {}, at('evil'))),
    );
    expect([other?.status, other?.body]).toEqual([404, unknown?.body]);
    expect(await code(control.drafts({ id: 'acme' }, scope))).toBe('denied');
  });
  test('a draft can state the content it was made from', async () => {
    const { call, publish } = http();
    await publish({});
    const post = (base: number) => call('ann', 'POST drafts', { features: on, base });
    expect([(await post(0)).status, (await post(1)).status]).toEqual([409, 200]);
    const { id, digest } = (await post(1)).body;
    const put = (base: number) => call('ann', `PUT drafts/${id}`, { digest, features: on, base });
    expect([(await put(0)).status, (await put(1)).status]).toEqual([409, 200]);
  });
  test('clients learn that a feature became private or public', async () => {
    let current: FeatureManifest = manifest;
    const { call, publish } = http({ manifest: () => current });
    await publish({ ...on, payments: { assign: false } });
    const first = await call('ann', 'GET client-config');
    const known = { 'if-none-match': first.headers.get('etag') ?? '' };
    expect((await call('ann', 'GET client-config', undefined, known)).status).toBe(304);
    const { theme, payments } = manifest.features;
    current = defineFeatures({
      theme: { ...theme, visibility: 'server-only' },
      payments: { ...payments, visibility: 'client-resolved' },
    });
    const { status, body } = await call('ann', 'GET client-config', undefined, known);
    expect([status, body.features]).toEqual([200, { payments: { assign: false } }]);
  });
  test('failing monitoring changes no answer, and errors stay small', async () => {
    const down = () => {
      throw new Error('logger down');
    };
    const { call } = http({ authorize: () => false, onDenied: down });
    expect((await call('eve', 'GET config')).status).toBe(403);
    const handler = createFeaturesHandler({
      control: setup().control,
      authenticate: down,
      onError: down,
    });
    expect((await handler(new Request(root))).status).toBe(500);
    let deep: unknown = Object.fromEntries(
      Array.from({ length: 100 }, (_, i) => [`k${i}`, '\ud800']),
    );
    for (let i = 0; i < 12; i++) deep = { ['x'.repeat(4_000)]: deep };
    const { status, body } = await http().call('ann', 'POST drafts', { features: { theme: deep } });
    expect(status).toBeLessThan(500);
    expect(JSON.stringify(body).length).toBeLessThan(100_000);
  });
  test('malformed requests are refused without detail about the server', async () => {
    const { call, errors } = http({}, 100);
    const statuses = async (...calls: Parameters<typeof call>[]) =>
      Promise.all(calls.map(async (args) => (await call(...args)).status));
    expect(
      await statuses(
        ['ann', 'POST drafts', '{'],
        ['ann', 'POST drafts', '[]'],
        ['ann', 'POST drafts', '{"features":{},"features":{}}'],
        ['ann', 'GET %ff'],
        ['ann', 'POST drafts', '{}', { 'content-type': 'text/plain' }],
        ['ann', 'POST drafts', { features: { x: 'y'.repeat(200) } }],
        ['ann', 'POST drafts', {}],
        ['ann', 'GET revisions/x'],
        ['ann', 'GET revisions?before=x'],
        ['ann', 'GET toString'],
        ['ann', 'DELETE drafts/d1'],
        ['ann', 'GET drafts/:id/publish'],
        ['ann', 'GET config', undefined, {}, 'https://admin.test/api/projects/no/environments/x'],
      ),
    ).toEqual([400, 400, 400, 400, 415, 413, 422, 422, 422, 404, 404, 404, 404]);
    expect(errors).toEqual([]);
    const failing = http({
      store: { ...memoryControlStore(), last: () => Promise.reject(new Error('password=hunter2')) },
    });
    const { status, body } = await failing.call('ann', 'POST drafts', { features: {} });
    expect([status, body]).toEqual([500, { error: { code: 'internal' } }]);
    expect(failing.errors.length).toBe(1);
  });
});

test('roles divide duties, and a tenant administrator has none outside tenants', async () => {
  const can = async (role: Role, at: ControlScope = scope) => {
    const authorize = authorizeByRole(() => [role]);
    const results = await Promise.all(permissions.map((p) => authorize(ann, p, at)));
    return permissions.filter((_, i) => results[i]);
  };
  expect(await can('tenant-admin')).toEqual([]);
  expect(await can('tenant-admin', tenant)).toContain('emergency');
  expect(await can('viewer')).toEqual(['client', 'read']);
  expect(await can('release-operator')).not.toContain('approve');
  expect(await can('release-operator')).not.toContain('emergency');
  expect(await can('reviewer')).not.toContain('publish');
  expect(await can('emergency-operator')).not.toContain('publish');
  expect(await can('organization-admin')).toEqual([...permissions]);
  expect(await can('constructor' as Role)).toEqual([]);
});
