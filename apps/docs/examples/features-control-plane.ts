/** Govern feature configuration with drafts, reviews, publication, rollback and kill switches. */
import assert from 'node:assert/strict';
import { defineFeatures } from '@joinbud/features';
import {
  ControlError,
  type ControlScope,
  createControlPlane,
} from '@joinbud/features-server/control';
import { memoryControlStore } from '@joinbud/features-server/memory';
import { authorizeByRole, type Role } from '@joinbud/features-server/roles';
import { checkControlStore } from '@joinbud/features-server/testing';

// #region definitions
const definitions = defineFeatures({
  'checkout.express': {
    kind: 'boolean',
    default: false,
    safeDefault: false,
    purpose: ['release'],
    owner: 'payments',
  },
  'app.home': {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
  },
});
// #endregion

// #region setup
// Stands for the roles in your own database.
const roles: Record<string, readonly Role[]> = {
  dana: ['developer'],
  rita: ['reviewer'],
  olga: ['release-operator'],
  emil: ['emergency-operator'],
};

let nowMs = Date.parse('2026-06-01T09:00:00Z');

const control = createControlPlane({
  store: memoryControlStore(), // Loses everything when the process ends.
  authorize: authorizeByRole(({ id }) => (Object.hasOwn(roles, id) ? (roles[id] ?? []) : [])),
  manifest: ({ project, environment }) =>
    project === 'shop' && environment === 'production' ? definitions : undefined,
  now: () => nowMs, // Fixed for this example. The default is Date.now.
  onDenied: ({ id }, permission) => console.warn(`${id} was denied "${permission}"`),
});

const production: ControlScope = { project: 'shop', environment: 'production' };
const [dana, rita, olga, emil] = [{ id: 'dana' }, { id: 'rita' }, { id: 'olga' }, { id: 'emil' }];
// #endregion

// #region draft
// A draft is the complete set of policies of the next revision.
const draft = await control.createDraft(dana, production, {
  'checkout.express': {
    ruleAssignments: [
      {
        id: 'first-tenth',
        rollout: { key: 'express', identity: 'subjectId', percentageBps: 1_000, value: true },
      },
    ],
  },
});

const { issues, changes } = await control.validate(dana, production, draft.id);
const decisions = await control.simulate(dana, production, draft.id, [
  { environment: 'production', nowMs, subjectId: 'user-1' },
]);
console.log(issues.length, changes.length, decisions.length);
// #endregion
assert.equal(issues.length, 0);
assert.deepEqual(
  changes.map(({ feature }) => feature),
  ['checkout.express'],
);
await assert.rejects(control.approve(dana, production, draft.id, draft.digest), {
  code: 'denied',
});

// #region publish
// The digest names exactly the content that Rita looked at.
await control.approve(rita, production, draft.id, draft.digest, 'Small first step');

// 0: Olga believes that nothing was published yet.
const first = await control.publish(olga, production, draft.id, 0, 'Start express checkout');
console.log(first.revision.revision); // 1
// #endregion
assert.equal(first.revision.revision, 1);

// #region conflict
// Keep the policies in effect. A feature that is left out loses its policy.
const late = await control.createDraft(dana, production, {
  ...first.revision.content,
  'app.home': { assign: 'modern' },
});
try {
  await control.publish(olga, production, late.id, 1, 'New home page');
} catch (error) {
  if (!(error instanceof ControlError)) throw error;
  console.log(error.code); // approval-required
}
// #endregion
await assert.rejects(control.publish(olga, production, late.id, 1, 'New home page'), {
  code: 'approval-required',
});

// #region emergency
const killed = await control.emergency(emil, production, {
  feature: 'checkout.express',
  killed: true,
  reason: 'Payments fail',
  // untilMs: nowMs + 3_600_000, would lift the switch by itself after an hour.
});
console.log(killed.revision.revision, killed.issues.length); // 2 0
// #endregion
assert.deepEqual([killed.revision.revision, killed.revision.contentRevision], [2, 1]);
assert.deepEqual(killed.revision.kills, { 'checkout.express': {} });

// #region schedule
// Emergencies do not invalidate a draft: this one started from content revision 1, still the newest.
await control.approve(rita, production, late.id, late.digest);
const atMs = nowMs + 24 * 60 * 60 * 1_000;
await control.schedule(olga, production, late.id, atMs, 'New home page on Tuesday');

// Your cron job or timer calls this for every scope, for example once a minute.
nowMs = atMs;
const [released] = await control.runDue(production);
console.log(released?.revision.revision); // 3
// #endregion
assert.equal(released?.revision.revision, 3);
// The publication kept the kill switch.
const { features } = released.revision.config;
assert.deepEqual(features['checkout.express'], {
  ...first.revision.content['checkout.express'],
  killSwitch: true,
});
assert.deepEqual(features['app.home'], { assign: 'modern' });

// #region rollback
// Revision 4 gets the policies of revision 1, and keeps the kill switch of now.
const restored = await control.rollback(olga, production, 1, 3, 'The new home page is slow');

await control.emergency(emil, production, {
  feature: 'checkout.express',
  killed: false,
  reason: 'Payments work again',
});
// #endregion
assert.equal(restored.revision.config.rollbackOf, 1);
assert.ok(restored.revision.kills['checkout.express']);
const newest = await control.revision(rita, production);
assert.deepEqual([newest.revision, newest.kills], [5, {}]);
assert.deepEqual(newest.content, first.revision.content);

// #region audit
const log = await control.audit(rita, production);
for (const { seq, actor, action, reason } of log) console.log(seq, actor, action, reason ?? '');

const verified = await control.verifyAudit(rita, production);
// Keep the hash outside of the database, and compare it the next time.
if (verified.ok) console.log(verified.length, verified.hash);
else console.error(`The log is broken at entry ${verified.seq}`);
// #endregion
assert.deepEqual(
  log.map(({ action }) => action),
  [
    'draft.create',
    'draft.approve',
    'publish',
    'draft.create',
    'emergency.kill',
    'draft.approve',
    'draft.schedule',
    'publish',
    'rollback',
    'emergency.restore',
  ],
);
assert.ok(verified.ok);

// #region propagation
// Usually sent by servers and clients over HTTP. Needs the permission "report".
await control.report(dana, production, { client: 'web-1', state: 'ready', revision: 5 });
await control.report(dana, production, { client: 'web-2', state: 'stale', revision: 3 });

const spread = await control.propagation(olga, production);
console.log(`${spread.current} of ${spread.clients} have revision ${spread.revision}`);
// #endregion
assert.deepEqual([spread.current, spread.clients, spread.revision], [1, 2, 5]);

// #region adapter
// In the tests of your adapter. Give an empty store, on a real database.
await checkControlStore(() => memoryControlStore());
// #endregion
