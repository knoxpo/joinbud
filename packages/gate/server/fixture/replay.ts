// Runs a recorded scenario of spec/gate/v1/control against the TypeScript control plane.
// `record.ts` writes the answers, and the test compares them. The Rust server replays the same.
import type { FeatureManifest } from '@joinbud/gate';
import { canonicalJson, parseJson, validateManifest } from '@joinbud/gate/schema';
import { type ControlStore, createControlPlane } from '../src/control.ts';
import { createFeaturesHandler } from '../src/handler.ts';
import { hashOf } from '../src/hash.ts';
import { memoryControlStore } from '../src/memory.ts';
import { authorizeByRole, type Role } from '../src/roles.ts';

export interface Grant {
  readonly subject: string;
  /** Absent means every environment. */
  readonly environment?: string;
  /** Absent means the project itself, `*` the project and every tenant. */
  readonly tenant?: string;
  readonly role: Role;
}
export interface Step {
  /** Clock in Unix milliseconds. */
  readonly at: number;
  /** Caller. Absent for the steps below that are not requests. */
  readonly by?: string;
  /** Method and path. */
  readonly call?: string;
  readonly body?: unknown;
  /** Body as text, for one that is not valid. */
  readonly text?: string;
  readonly contentType?: string;
  readonly ifNoneMatch?: string;
  /** Replaces the definitions of the project. */
  readonly definitions?: unknown;
  /** Takes every role from somebody. */
  readonly revoke?: string;
  /** Publishes the drafts that are due in the scope with this path. */
  readonly runDue?: string;
  status?: number;
  etag?: string;
  answer?: unknown;
  /** SHA-256 of the canonical answer, instead of the answer. */
  sha256?: string;
}
export interface Scenario {
  readonly name: string;
  readonly approvals: number;
  readonly project: string;
  readonly environments: readonly string[];
  readonly tenants: readonly string[];
  readonly definitions: unknown;
  readonly roles: readonly Grant[];
  readonly steps: Step[];
}
export interface Outcome {
  status?: number;
  etag?: string;
  answer?: unknown;
}

const manifestOf = (input: unknown): FeatureManifest => {
  const checked = validateManifest(input);
  if (!checked.ok) throw new Error(JSON.stringify(checked.issues));
  return checked.value;
};

const ordered = (list: readonly unknown[]) =>
  list.toSorted((a, b) => (canonicalJson(a) < canonicalJson(b) ? -1 : 1));

/** The order of problems and of simulated decisions is not part of the contract. */
export function normal(answer: unknown): unknown {
  if (Array.isArray(answer))
    return answer[0]?.context === undefined ? answer.map(normal) : ordered(answer);
  if (typeof answer !== 'object' || answer === null) return answer;
  return Object.fromEntries(
    Object.entries(answer).map(([name, value]) => [
      name,
      name === 'issues' && Array.isArray(value) ? ordered(value) : normal(value),
    ]),
  );
}
export const digestOf = (answer: unknown) => hashOf(normal(answer) ?? null);

export function player(scenario: Scenario, store: ControlStore = memoryControlStore()) {
  let manifest = manifestOf(scenario.definitions);
  let roles = [...scenario.roles];
  let now = 0;
  let count = 0;
  const control = createControlPlane({
    store,
    approvals: scenario.approvals,
    now: () => now,
    newId: () => `d${count}`,
    manifest: ({ project, environment, tenantId }) =>
      project === scenario.project &&
      scenario.environments.includes(environment) &&
      (tenantId === undefined || scenario.tenants.includes(tenantId))
        ? manifest
        : undefined,
    authorize: authorizeByRole(({ id }, { project, environment, tenantId }) =>
      project !== scenario.project
        ? []
        : roles
            .filter(
              (grant) =>
                grant.subject === id &&
                (grant.environment ?? environment) === environment &&
                (grant.tenant === '*' || grant.tenant === tenantId),
            )
            .map(({ role }) => role),
    ),
  });
  let caller = '';
  const handler = createFeaturesHandler({
    control,
    authenticate: () => (caller ? { id: caller } : null),
    onError: (error) => {
      throw error;
    },
  });
  return async (step: Step): Promise<Outcome> => {
    count++;
    now = step.at;
    if (step.definitions) {
      manifest = manifestOf(step.definitions);
      return {};
    }
    if (step.revoke) {
      roles = roles.filter(({ subject }) => subject !== step.revoke);
      return {};
    }
    if (step.runDue) {
      const [, project = '', , environment = '', , tenantId] = step.runDue
        .slice(1)
        .split('/')
        .map(decodeURIComponent);
      const scope = { project, environment, ...(tenantId === undefined ? {} : { tenantId }) };
      return { answer: JSON.parse(JSON.stringify(await control.runDue(scope))) };
    }
    caller = step.by ?? '';
    const [method = '', path = ''] = step.call?.split(' ') ?? [];
    const response = await handler(
      new Request(`http://localhost${path}`, {
        method,
        headers: {
          ...(method === 'GET' ? {} : { 'content-type': step.contentType ?? 'application/json' }),
          ...(step.ifNoneMatch ? { 'if-none-match': step.ifNoneMatch } : {}),
        },
        ...(method === 'GET' ? {} : { body: step.text ?? JSON.stringify(step.body ?? {}) }),
      }),
    );
    const text = await response.text();
    const etag = response.headers.get('etag');
    return {
      status: response.status,
      ...(etag ? { etag } : {}),
      ...(text ? { answer: JSON.parse(text) } : {}),
    };
  };
}

export const canonicalOf = async (text: string) => {
  const parsed = parseJson(text);
  if (!parsed.ok) throw new Error(text);
  return { canonical: canonicalJson(parsed.value), sha256: await hashOf(parsed.value) };
};
