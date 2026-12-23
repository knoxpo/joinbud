import type { FeatureDefinition, Issue, TraceStep } from '@joinbud/gate';
import type { StaleReason } from '@joinbud/gate/analysis';
import { AdminError } from '@joinbud/gate-admin';
import { InputError } from './policy.ts';

const refusals: Readonly<Record<string, string>> = {
  conflict:
    'Not done, because something changed in the meantime. The current state is shown now. Check it, then decide again.',
  'approval-required': 'Not done. The change request still needs an approval.',
  'own-draft': 'Not done. Somebody who did not write the change request has to approve it.',
  denied: 'Not done. You do not have permission for this.',
  unauthenticated: 'Not done. Sign in again.',
  'not-found': 'Not found. It may have been removed, or you may not see it.',
  invalid: 'Not done. The server refused the input.',
  limit:
    'Not done. There are too many. An environment has at most 100 open change requests and 200 saved tests.',
  exists: 'Not done. This name is taken.',
  'in-use':
    'Not done. Published rules, segments or kill switches still use this. Remove it there first.',
  unhealthy: 'Not done, because the feature is unhealthy. Look at its page first.',
  killed: 'Not done, because the kill switch of the feature is used.',
  changed: 'Not done, because somebody changed the feature in the meantime.',
  closed: 'Not done, because the change request was closed.',
  'secret-needed': 'Enter the secret again, because the address or the user is another one.',
  'invalid-key': 'This private key cannot be read. It must have no passphrase.',
  'unknown-zone':
    'The server does not know this time zone. It reads them from its system, which may need the package tzdata.',
  always: 'These times cover the whole week, so nothing would change. Leave a time free.',
  'last-admin': 'Not done. Nobody could administer the server any more.',
  'weak-password': 'Use at least 12 characters.',
  'wrong-password': 'The name or the password is wrong.',
  'invalid-link': 'This link was used already, or it is too old. Ask for a new one.',
  'too-many-attempts': 'Too many attempts. Wait five minutes.',
  'wrong-origin':
    'Refused, because this page has another address than the server expects. Check --public-url.',
  'too-large':
    'Not done. This is too much. A request may have 1 MiB, and a list 50,000 members and 8 MiB.',
};
/** Not found is an answer, and not a failure. */
export const orNothing = (error: unknown) => {
  if (error instanceof AdminError && error.code === 'not-found') return undefined;
  throw error;
};
/** Nor is it a failure when somebody may not see something that is only good to know. */
export const orUnseen = (error: unknown) => {
  if (error instanceof AdminError && error.code === 'denied') return undefined;
  return orNothing(error);
};

/** In the place of an environment: the segments that all environments share. */
export const SHARED = '*';
export const placeName = (environment: string) =>
  environment === SHARED ? 'shared segments' : environment;

const problems: Readonly<Record<string, string>> = {
  'unknown-feature': 'has no definition',
  'unknown-field': 'is not a known field',
  'unknown-attribute': 'is not a declared attribute',
  'unknown-segment': 'uses a segment that does not exist',
  'missing-field': 'is missing',
  'invalid-value': 'is not an accepted value',
  authority: 'is not allowed by the definition',
  type: 'has the wrong type',
  range: 'is out of range',
  limit: 'is too large',
  duplicate: 'exists twice',
  cycle: 'depends on itself',
  ambiguous: 'collides with another one',
  'duplicate-id': 'is there twice',
  visibility: 'needs a feature that applications in the browser cannot see',
};

/** Where a condition is. The only thing that definitions can forbid there is a list. */
const ofExperiment = /\.ruleAssignments\.experiment-[^.]*$/;
const inCondition = /\.(if|eligibility|entitlement)$/;

export function sayIssue(issue: Issue & { environment?: string; tenantId?: string }): string {
  const place = [issue.environment && placeName(issue.environment), issue.tenantId]
    .filter(Boolean)
    .join(', ');
  const path =
    issue.path.replace(/^features\./, '').replace(/^segments\./, 'Segment ') || 'The document';
  if (issue.code === 'authority' && ofExperiment.test(issue.path))
    return `${path} belongs to an experiment. Its split cannot change, only its plan before the start. End it instead${place ? ` (${place})` : ''}`;
  if (issue.code === 'authority' && inCondition.test(issue.path))
    return `${path} uses a list of people, which everybody could read, because applications decide this feature by themselves${place ? ` (${place})` : ''}`;
  return `${path} ${problems[issue.code] ?? `is not valid (${issue.code})`}${place ? ` (${place})` : ''}`;
}

/** What to tell somebody about a failure. */
export function explain(error: unknown): { text: string; issues: readonly Issue[] } {
  if (error instanceof InputError) return { text: error.message, issues: [] };
  if (!(error instanceof AdminError))
    return {
      text: 'No answer from the server. It is unknown whether the action was done.',
      issues: [],
    };
  const text = refusals[error.code];
  if (text) return { text, issues: error.issues };
  return {
    text: `The server failed (${error.code}, ${error.status}). Its log has the reason.`,
    issues: [],
  };
}

export const staleReasons: Readonly<Record<StaleReason, string>> = {
  'review-due': 'review is due',
  'end-of-life': 'at the end of its life',
  'window-ended': 'its time is over',
  'kill-switch-lapsed': 'kill switch has lapsed',
  'same-for-everyone': 'same for everyone',
};

export const roleNames: Readonly<Record<string, string>> = {
  viewer: 'Viewer: reads',
  developer: 'Developer: writes change requests',
  reviewer: 'Reviewer: approves change requests',
  'release-operator': 'Release operator: publishes and rolls back',
  'emergency-operator': 'Emergency operator: uses kill switches',
  'tenant-admin': 'Tenant admin: everything in one tenant',
  'organization-admin': 'Organization admin: everything, with features and attributes',
  'app-client': 'Client: public configuration and reports',
  'app-server': 'Server: complete configuration and reports',
  'segment-sync': 'Segment sync: changes the members of lists, and reads nothing',
  monitor: 'Monitor: says which features are unhealthy, and reads nothing',
};

const actions: Readonly<Record<string, string>> = {
  'draft.create': 'created a change request',
  'draft.update': 'edited a change request',
  'draft.approve': 'approved a change request',
  'draft.schedule': 'planned a change request',
  'draft.unschedule': 'cancelled the plan of a change request',
  'draft.archive': 'closed a change request',
  publish: 'published a change request',
  rollback: 'rolled back',
  'emergency.kill': 'switched off',
  'emergency.restore': 'lifted a kill switch for',
  'segment.members': 'changed the members of',
  'experiment.save': 'planned the experiment',
  'experiment.remove': 'deleted the experiment',
  'health.change': 'reported the health of',
  'health.guard': 'changed “switch off when unhealthy” of',
  'release.start': 'started a release of',
  'release.wait': 'waits for somebody to continue the release of',
  'release.continue': 'continued the release of',
  'release.finish': 'finished the release of',
  'release.stop': 'stopped the release of',
  'identities.forget': 'deleted seen users',
  'repeat.next': 'published the times that somebody chose, so the next one was set',
  'segments.share': 'changed the shared segments, so this environment got them',
  setup: 'became the first administrator',
  'password.set': 'set a password',
  'project.create': 'created a project',
  'project.change': 'changed the settings of a project',
  'environment.set': 'set up an environment',
  'segments.change': 'changed where segments belong',
  'seen.change': 'changed whether seen users are kept',
  'tenant.create': 'added a tenant',
  'definitions.change': 'changed features or attributes',
  'metric.save': 'saved a metric',
  'metric.remove': 'removed a metric',
  'webhook.save': 'saved a webhook',
  'webhook.remove': 'removed a webhook',
  'webhook.test': 'tested a webhook',
  'warehouse.save': 'connected or changed a warehouse',
  'warehouse.remove': 'disconnected a warehouse',
  'warehouse.test': 'tested a warehouse',
  'pipeline.save': 'saved a pipeline',
  'pipeline.remove': 'removed a pipeline',
  'user.create': 'added a person',
  'user.change': 'changed an account',
  'user.link': 'created a password link',
  'role.grant': 'gave a role',
  'role.revoke': 'took a role',
  'recording.change': 'changed what is recorded',
  'test.save': 'saved a test',
  'test.remove': 'removed a test',
  'key.create': 'created an API key',
  'key.revoke': 'revoked an API key',
};
/** What a webhook can tell about. */
export const hookEvents: Readonly<Record<string, string>> = {
  'change-request.waiting': 'Change request waits for a review',
  'change-request.approved': 'Change request approved',
  'change-request.planned': 'Change request planned',
  published: 'Published',
  'publish.failed': 'Planned change failed',
  'kill-switch': 'Kill switch used or lifted',
  'members.failed': 'Members of a segment not applied',
  health: 'Feature unhealthy or healthy again',
  release: 'Release waits for a person, finished or stopped',
};

/** Why members that another tool sent were not applied. */
export const memberFailures: Readonly<Record<string, string>> = {
  denied: 'The key that sent them may not change members any more.',
  'not-found': 'The list does not exist any more.',
  'approval-required': 'Members need a review now.',
  'too-large': 'The list would have more than 50,000 members.',
  invalid: 'All lists together would be too large.',
};

/** What the audit log of an environment has, to choose from. */
const inControl =
  /^(draft|publish|rollback|emergency|segment\.|segments\.share|identities|experiment|health|release)/;
export const controlActions = Object.entries(actions).filter(([name]) => inControl.test(name));
/** And what the journal of the server has. */
export const serverActions = Object.entries(actions)
  .filter(([name]) => !inControl.test(name))
  .map(([name, text]) => [name, text.charAt(0).toUpperCase() + text.slice(1)] as const);
export const sayAction = (action: string) => actions[action] ?? action;

/** What a value of visibility means for applications that run at users. */
export const visibilities = {
  'client-resolved': {
    name: 'Client and server decide',
    client: 'The rules, so it can decide by itself. Everybody can read them.',
  },
  'server-resolved': {
    name: 'Only the server decides',
    client: 'The result for this user, without the rules.',
  },
  'server-only': { name: 'Stays on the server', client: 'Nothing.' },
} as const;
export const visibilityOf = ({ visibility = 'server-only' }: FeatureDefinition) =>
  visibilities[visibility];

const reasons: Readonly<Record<string, string>> = {
  default: 'no rule matches, so the default applies',
  enforced: 'set for everyone, whatever tenants choose',
  environment: 'set for everyone',
  tenant: 'set for the tenant',
  preference: 'their own choice',
  rule: 'a rule matches',
  rollout: 'in the share of a rule',
  'incompatible-variant': 'they lack a capability of the variant',
  'not-ready': 'nothing was published yet',
  expired: 'the configuration has expired',
  'kill-switch': 'switched off by the kill switch',
  'outside-window': 'outside its time',
  'not-eligible': 'not available to them',
  'not-entitled': 'they have no entitlement',
  'tenant-denied': 'denied by the tenant',
  'incompatible-client': 'they lack a capability',
  prerequisite: 'a feature it needs is not there',
  conflict: 'another feature of its group wins',
  'unknown-feature': 'this feature does not exist',
};
/** Why somebody gets a value. */
export const sayReason = (reason: string) => reasons[reason] ?? reason.replaceAll('-', ' ');

const stages: Readonly<Record<TraceStep['stage'], string>> = {
  bootstrap: 'A configuration is there',
  expiry: 'The configuration is still valid',
  'kill-switch': 'The kill switch is not used',
  window: 'It is inside its time',
  eligibility: 'It is available to them',
  entitlement: 'They have the entitlement',
  tenant: 'The tenant allows it',
  capabilities: 'They have its capabilities',
  preference: 'Their own choice',
  rule: 'Rule',
  rollout: 'Share',
  candidate: 'So far',
  variant: 'They have the capabilities of the variant',
  prerequisite: 'Needs',
  group: 'Its group',
};
const outcomes: Readonly<Record<TraceStep['outcome'], string>> = {
  pass: 'yes',
  deny: 'no',
  match: 'applies',
  miss: 'does not apply',
  unknown: 'unknown, because something about them is missing',
  ignored: 'ignored',
};
/** One step of a decision. */
export function sayStep({ stage, outcome, id, bucket }: TraceStep): string {
  if (stage === 'candidate') return `So far: ${sayReason(id ?? '')}`;
  if (stage === 'group') return `Of its group, “${id}” wins`;
  const place = bucket === undefined ? '' : `, at place ${bucket / 100} of 100`;
  return `${stages[stage]}${id === undefined ? '' : ` “${id}”`}: ${outcomes[outcome]}${place}`;
}

/** The tag of a feature that is meant to stay, so that nobody asks to remove it. */
export const permanent = 'permanent';
