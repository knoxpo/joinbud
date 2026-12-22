import { canonicalJson } from '@joinbud/features/schema';
import type { AuditEntry, Commit, ControlScope, ControlStore, Draft } from './control.ts';

const approvals = [{ by: 'reviewer', atMs: 1, note: 'fine' }];
/** An entry with every optional field. Several have the same time. */
const entry = (scope: ControlScope, seq: number, revision?: number): AuditEntry => ({
  seq,
  atMs: Math.floor(seq / 4),
  actor: 'tester',
  action: 'publish',
  permission: 'publish',
  scope,
  outcome: 'done',
  priorRevision: 0,
  ...(revision === undefined ? {} : { revision, revisionHash: `revision-${revision}` }),
  draftId: 'x',
  digest: 'digest',
  reason: 'Grund: ü',
  approvals,
  rollbackOf: 1,
  feature: 'a',
  changes: [
    { feature: 'a', after: { assign: true }, warnings: [{ ruleId: 'r', effect: 'moves' }] },
  ],
  previousHash: `hash-${seq - 1}`,
  hash: `hash-${seq}`,
});
const publication = (scope: ControlScope, seq: number, revision: number, feature = 'a') =>
  ({
    audit: entry(scope, seq, revision),
    revision: {
      revision,
      contentRevision: revision,
      content: { [feature]: { assign: [1, null, { b: 0.5 }] } },
      kills: { [feature]: { untilMs: 8_640_000_000_000_000 } },
      config: {
        schemaVersion: 1,
        revision,
        ...scope,
        manifestId: 'test',
        features: { [feature]: {} },
      },
    },
  }) satisfies Commit;
const draft = (id: string, status: Draft['status'] = 'open'): Draft => ({
  id,
  status,
  base: 0,
  content: { a: { assign: true } },
  digest: `digest-${id}`,
  authors: ['tester'],
  approvals,
  schedule: { atMs: 5, by: 'tester', reason: 'launch' },
});

/**
 * Check that a store behaves as the control plane needs. Run it against a real database.
 * @param create - Gives an empty store.
 * @throws When the store misbehaves. The message says how.
 */
export async function checkControlStore(
  create: () => ControlStore | Promise<ControlStore>,
): Promise<void> {
  const check = (condition: boolean, problem: string) => {
    if (!condition) throw new Error(`Control store: ${problem}`);
  };
  /** Compare everything, whatever the order of fields. */
  const same = (actual: unknown, expected: unknown, problem: string) =>
    check(canonicalJson(actual ?? null) === canonicalJson(expected ?? null), problem);
  const scope = { project: 'p', environment: 'e' };
  const most = Number.MAX_SAFE_INTEGER;
  const store = await create();
  const checkEmpty = async (at: ControlScope) => {
    const name = `scope ${JSON.stringify(at)}`;
    check((await store.last(at)) === undefined, `${name} has a last audit entry while empty`);
    check((await store.revision(at)) === undefined, `${name} has a revision while empty`);
    check((await store.revision(at, 1)) === undefined, `${name} has revision 1 while empty`);
    check((await store.draft(at, 'x')) === undefined, `${name} has a draft while empty`);
    same(await store.audit(at, 0, 10), [], `${name} has audit entries while empty`);
    same(await store.revisions(at, most, 10), [], `${name} lists revisions while empty`);
    same(await store.drafts(at), [], `${name} lists drafts while empty`);
    same(await store.reports(at, 0), [], `${name} has reports while empty`);
  };
  await checkEmpty(scope);
  const refused = { ...publication(scope, 2, 1), draft: draft('x') };
  check(!(await store.commit(scope, refused)), 'commit accepted a gap in `seq`');
  // Nothing of it may be stored: a commit is all or nothing.
  await checkEmpty(scope);

  const results = await Promise.all(
    Array.from({ length: 20 }, (_, i) => store.commit(scope, publication(scope, 1, 1, `f${i}`))),
  );
  check(
    results.filter((written) => written === true).length === 1,
    'several concurrent commits with the same `seq` succeeded, or none did',
  );
  const first = publication(scope, 1, 1, `f${results.indexOf(true)}`);
  same(await store.revision(scope), first.revision, 'a revision is not what was committed');
  const repeated = { ...publication(scope, 1, 2), draft: draft('x') };
  check(!(await store.commit(scope, repeated)), 'commit accepted a repeated `seq`');
  check((await store.draft(scope, 'x')) === undefined, 'a refused commit stored its draft');

  // Every second entry publishes nothing, so that positions and revisions differ.
  const written: Commit[] = [first];
  for (let seq = 2; seq <= 25; seq++) {
    const next: Commit =
      seq % 2
        ? publication(scope, seq, (seq + 1) / 2)
        : { audit: entry(scope, seq), draft: draft(`d${seq}`) };
    check((await store.commit(scope, next)) === true, 'commit refused the next `seq`');
    written.push(next);
    same(await store.last(scope), next.audit, '`last` is not the newest audit entry');
    const newest = written.findLast(({ revision }) => revision)?.revision;
    same(await store.revision(scope), newest, '`revision` does not give the newest');
  }
  const checkContent = async () => {
    const entries = written.map(({ audit }) => audit);
    const revisions = written.flatMap(({ revision }) => revision ?? []);
    const drafts = written.flatMap(({ draft }) => draft ?? []);
    same(await store.audit(scope, 0, 1_000), entries, '`audit` does not give what was written');
    same(await store.audit(scope, 9, 3), entries.slice(9, 12), '`audit` gives a wrong page');
    const listed = revisions.toReversed();
    same(await store.revisions(scope, most, 1_000), listed, '`revisions` is not newest first');
    same(await store.revisions(scope, 11, 3), listed.slice(3, 6), '`revisions` gives a wrong page');
    for (const revision of revisions)
      same(
        await store.revision(scope, revision.revision),
        revision,
        '`revision` gives another one',
      );
    check((await store.revision(scope, 14)) === undefined, 'an unknown revision was found');
    for (const one of drafts)
      same(await store.draft(scope, one.id), one, 'a draft is not what was written');
    const open = [...(await store.drafts(scope))].sort((a, b) => (a.id < b.id ? -1 : 1));
    drafts.sort((a, b) => (a.id < b.id ? -1 : 1));
    same(open, drafts, '`drafts` does not give exactly the open drafts');
  };
  await checkContent();

  const state = 'ready' as const;
  const [old, one, two] = [
    { client: 'one', state, atMs: 10 },
    { client: 'one', state, revision: 3, atMs: 20 },
    { client: 'two', state, atMs: 5 },
  ];
  const others: ControlScope[] = [
    { project: 'p', environment: 'e', tenantId: 't' },
    { project: 'p', environment: 'e/t' },
    { project: 'p/e', environment: 't' },
    { project: 'p', environment: 'E' },
    { project: '__proto__', environment: 'constructor' },
  ];
  await store.report(scope, two);
  for (const other of others) {
    await checkEmpty(other);
    const name = `scope ${JSON.stringify(other)}`;
    // The same draft identifier as in the first scope.
    const commit = { ...publication(other, 1, 1, 'other'), draft: { ...draft('d2'), base: 7 } };
    check((await store.commit(other, commit)) === true, `${name} is not independent`);
    await store.report(other, old);
    same(await store.last(other), commit.audit, `${name} has another audit log`);
    same(await store.audit(other, 0, 100), [commit.audit], `${name} has a mixed audit log`);
    same(await store.revision(other), commit.revision, `${name} has another revision`);
    same(await store.revisions(other, most, 100), [commit.revision], `${name} mixes revisions`);
    check((await store.revision(other, 2)) === undefined, `${name} has a foreign revision`);
    same(await store.draft(other, 'd2'), commit.draft, `${name} has another draft`);
    same(await store.drafts(other), [commit.draft], `${name} lists other drafts`);
    same(await store.reports(other, 0), [old], `${name} has foreign reports`);
  }
  await checkContent();

  const archived = draft('d2', 'archived');
  await store.commit(scope, { audit: entry(scope, 26), draft: archived });
  same(await store.draft(scope, 'd2'), archived, 'a draft was not replaced');
  const open = (await store.drafts(scope)).map(({ id }) => id);
  check(!open.includes('d2') && open.length === 11, '`drafts` includes closed ones');

  await store.report(scope, old);
  await store.report(scope, one);
  check((await store.reports(scope, 0)).length === 2, 'a client has more than its newest report');
  same(await store.reports(scope, 20), [one], '`reports` ignores its start time, or excludes it');
}
