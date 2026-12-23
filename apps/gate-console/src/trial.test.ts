import { expect, test } from 'bun:test';
import type { FeatureManifest } from '@joinbud/gate';
import { check, type Setup, scopeFor, withDraft } from './trial.ts';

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
