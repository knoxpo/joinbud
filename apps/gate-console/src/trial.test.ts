import { expect, test } from 'bun:test';
import type { FeatureManifest } from '@joinbud/gate';
import { check, type Setup, scopeFor, segmentsFor, segmentsWith, withDraft } from './trial.ts';

const flag = { kind: 'boolean', default: false, safeDefault: false } as const;
const manifest: FeatureManifest = {
  schemaVersion: 1,
  id: 'default',
  attributes: { plan: 'string' },
  features: { chat: { ...flag, authority: { tenant: 'restrict' } }, mail: flag },
};
const setup: Setup = { project: 'shop', environment: 'production', manifest, tenants: {} };
const on = { chat: { assign: true }, mail: { assign: true } };
const value = (setup: Setup, feature: string, context = {}) =>
  scopeFor(setup, { context }).lookup(feature).value;

test('a draft is tried as if it were published', () => {
  expect(value(setup, 'chat')).toBe(false);
  const next = withDraft(setup, on);
  expect(value(next, 'chat')).toBe(true);
  // Publishing does not lift a kill switch, and neither does trying.
  const killed: Setup = { ...next, published: { ...next.published, kills: { chat: {} } } as never };
  const again = withDraft(killed, on);
  expect(value(again, 'chat')).toBe(false);
  expect(value(again, 'mail')).toBe(true);
});

test('the rules of a tenant count for its own users', () => {
  const next = withDraft(withDraft(setup, on), { chat: { deny: true } } as never, 'acme');
  expect(value(next, 'chat', { tenantId: 'acme' })).toBe(false);
  expect(value(next, 'chat', { tenantId: 'globex' })).toBe(true);
});

test('a test names what is different', () => {
  const saved = { context: { subjectId: 'one' }, expect: { chat: true, mail: false } };
  expect(check(setup, saved)).toEqual([{ feature: 'chat', expected: true, actual: false }]);
  expect(check(withDraft(setup, { chat: { assign: true } }), saved)).toEqual([]);
  expect(check(setup, { context: {}, expect: { gone: true } })).toEqual([
    { feature: 'gone', expected: true, actual: null },
  ]);
});

test('a draft is tried with the members it proposes, and otherwise with those of now', async () => {
  const list = (...members: string[]) => ({ identity: 'subjectId', members }) as const;
  const rule = (segment: string) => ({
    ruleAssignments: [{ id: 'r', if: { segment }, value: true }],
  });
  const now = withDraft(setup, {}, undefined, { old: list('one'), other: list('one') });
  const draft = {
    segments: { old: { identity: 'subjectId' }, fresh: { identity: 'subjectId' } },
    members: { fresh: { hash: 'h', count: 1 } },
  } as const;
  const segments = await segmentsWith(now, draft, async (name) => ({
    members: [`${name}-member`],
  }));
  expect(segments).toEqual({ old: list('one'), fresh: list('fresh-member') });
  const next = withDraft(now, { chat: rule('old'), mail: rule('fresh') }, undefined, segments);
  expect(value(next, 'chat', { subjectId: 'one' })).toBe(true);
  expect(value(next, 'mail', { subjectId: 'one' })).toBe(false);
  expect(value(next, 'mail', { subjectId: 'fresh-member' })).toBe(true);
  const who = (subjectId: string) => ({ context: { subjectId } });
  expect(segmentsFor(next, who('one'))).toEqual(['old']);
  expect(segmentsFor(next, who('two'))).toEqual([]);
  // Shared segments are not part of a draft.
  const shared = { ...setup, sharing: { all: list('one') } };
  expect(await segmentsWith(shared, {}, async () => ({ members: [] }))).toEqual(shared.sharing);
});
