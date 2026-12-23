import type { Issue } from '@joinbud/gate';
import type { StaleReason } from '@joinbud/gate/analysis';
import { AdminError } from '@joinbud/gate-admin';
import { InputError } from './policy.ts';

const refusals: Readonly<Record<string, string>> = {
  conflict:
    'Not done, because something changed in the meantime. The current state is shown now. Check it, then decide again.',
  'approval-required': 'Not done. The draft still needs an approval.',
  'own-draft': 'Not done. Somebody who did not write the draft has to approve it.',
  denied: 'Not done. You do not have permission for this.',
  unauthenticated: 'Not done. Sign in again.',
  'not-found': 'Not found. It may have been removed, or you may not see it.',
  invalid: 'Not done. The server refused the input.',
  limit: 'Not done. There are 100 open drafts. Archive some first.',
  exists: 'Not done. This name is taken.',
  'in-use':
    'Not done. Published rules or kill switches still use these definitions. Remove them there first.',
  'last-admin': 'Not done. Nobody could administer the server any more.',
  'weak-password': 'Use at least 12 characters.',
  'wrong-password': 'The name or the password is wrong.',
  'invalid-link': 'This link was used already, or it is too old. Ask for a new one.',
  'too-many-attempts': 'Too many attempts. Wait five minutes.',
  'wrong-origin':
    'Refused, because this page has another address than the server expects. Check --public-url.',
  'too-large': 'Not done. This is more than 1 MiB.',
};
const problems: Readonly<Record<string, string>> = {
  'unknown-feature': 'has no definition',
  'unknown-field': 'is not a known field',
  'unknown-attribute': 'is not a declared attribute',
  'missing-field': 'is missing',
  'invalid-value': 'is not an accepted value',
  authority: 'is not allowed by the definition',
  type: 'has the wrong type',
  range: 'is out of range',
  limit: 'is too large',
  duplicate: 'exists twice',
  cycle: 'depends on itself',
  visibility: 'needs a feature that applications in the browser cannot see',
};

export function sayIssue(issue: Issue & { environment?: string; tenantId?: string }): string {
  const place = [issue.environment, issue.tenantId].filter(Boolean).join(', ');
  const path = issue.path.replace(/^features\./, '') || 'The document';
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
  developer: 'Developer: writes drafts',
  reviewer: 'Reviewer: approves drafts',
  'release-operator': 'Release operator: publishes and rolls back',
  'emergency-operator': 'Emergency operator: uses kill switches',
  'tenant-admin': 'Tenant admin: everything in one tenant',
  'organization-admin': 'Organization admin: everything, with features and attributes',
  'app-client': 'Client: public configuration and reports',
  'app-server': 'Server: complete configuration and reports',
};

const actions: Readonly<Record<string, string>> = {
  'draft.create': 'created a draft',
  'draft.update': 'changed a draft',
  'draft.approve': 'approved a draft',
  'draft.schedule': 'scheduled a draft',
  'draft.unschedule': 'cancelled a schedule',
  'draft.archive': 'archived a draft',
  publish: 'published a draft',
  rollback: 'rolled back',
  'emergency.kill': 'switched off',
  'emergency.restore': 'lifted a kill switch for',
  setup: 'became the first administrator',
  'password.set': 'set a password',
  'project.create': 'created a project',
  'project.change': 'changed the settings of a project',
  'environment.set': 'set up an environment',
  'tenant.create': 'added a tenant',
  'definitions.change': 'changed features or attributes',
  'user.create': 'added a person',
  'user.change': 'changed an account',
  'user.link': 'created a password link',
  'role.grant': 'gave a role',
  'role.revoke': 'took a role',
  'key.create': 'created an API key',
  'key.revoke': 'revoked an API key',
};
export const sayAction = (action: string) => actions[action] ?? action;
