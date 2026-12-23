// The server: its own interface for people and projects, and the client of the control plane.
import { signal } from '@joinbud/delta';
import { inject, service } from '@joinbud/di';
import { AdminError, createAdminClient } from '@joinbud/gate-admin';
import type { ControlScope } from '@joinbud/gate-server/control';
import { useSignalValue } from '@joinbud/react';
import { resource } from '@joinbud/resource';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface User {
  readonly name: string;
  readonly admin: boolean;
}
export interface Environment {
  readonly name: string;
  readonly approvals: number;
  /** Whether members of lists change only with a review. */
  readonly reviewedMembers: boolean;
  /** How it keeps the people it sees, if it does. */
  readonly seen?: { readonly days: number; readonly attributes: readonly string[] };
}
export interface Project {
  readonly name: string;
  readonly environments: readonly Environment[];
  /** The segments that all environments share, unless each has its own. */
  readonly sharedSegments: Environment | null;
  readonly tenants: readonly string[];
  /** Whom to ask about it. */
  readonly owner: string | null;
  /** Whether everybody with an account may read it. */
  readonly open: boolean;
  /** Days without a change after which a feature is stale. */
  readonly staleDays: number;
  /** Whether this person may change the definitions. */
  readonly defines: boolean;
}
export interface Overview {
  readonly projects: readonly Project[];
  readonly roles: readonly string[];
  readonly keyRoles: readonly string[];
}
export interface Grant {
  readonly project: string;
  readonly environment: string;
  readonly tenant: string;
  readonly role: string;
}
export interface Person extends User {
  readonly disabled: boolean;
  readonly invited: boolean;
  readonly grants: readonly Grant[];
}
export interface Key {
  readonly id: string;
  readonly name: string;
  readonly createdBy: string;
  readonly createdMs: number;
  readonly grants: readonly Grant[];
}
export interface JournalEntry {
  readonly id: number;
  readonly atMs: number;
  readonly actor: string;
  readonly action: string;
  readonly detail: Readonly<Record<string, unknown>>;
}

/** The address of a scope in the interface of the control plane. */
export const controlPath = ({ project, environment, tenantId }: ControlScope) =>
  `/${[
    ...['projects', project, 'environments', environment],
    ...(tenantId === undefined ? [] : ['tenants', tenantId]),
  ]
    .map(encodeURIComponent)
    .join('/')}`;

/** Who is signed in, and the requests that need that. */
export const Session = service(
  () => {
    /** Undefined until the server answered, null for nobody. */
    const user = signal<User | null | undefined>(undefined);
    const setup = signal(false);
    /** Whose data this page may hold, also after the session ended. */
    let previous: string | undefined;
    const know = (next: User | null) => {
      previous = next?.name ?? previous;
      user.set(next);
    };

    const request = async (url: string, init: RequestInit): Promise<Response> => {
      const response = await fetch(url, init);
      // The session ended meanwhile. The page stays, so signing in again returns to it.
      if (response.status === 401 && !['/api/session', '/api/password'].includes(url))
        user.set(null);
      return response;
    };
    const send = async <T>(method: string, path: string, body?: object): Promise<T> => {
      const response = await request(`/api${path}`, {
        method,
        ...(method === 'GET'
          ? {}
          : {
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body ?? {}),
            }),
      });
      if (response.status === 204) return undefined as T;
      const answer = await response.json().catch(() => null);
      if (response.ok && answer !== null) return answer;
      const { code = 'unexpected', issues = [] } = answer?.error ?? {};
      throw new AdminError(response.status, code, issues);
    };
    const enter = async (path: string, body: object) => {
      const answer = await send<{ user: User }>('POST', path, body);
      // Nothing that one person loaded may stay for the next one.
      if (previous !== undefined && previous !== answer.user.name) return location.reload();
      setup.set(false);
      know(answer.user);
    };
    return {
      user,
      setup,
      send,
      load: async () => {
        const answer = await send<{ user: User | null; setup: boolean }>('GET', '/session');
        setup.set(answer.setup);
        know(answer.user);
      },
      signIn: (name: string, password: string) => enter('/session', { name, password }),
      openLink: (code: string, password: string, name?: string) =>
        enter('/link', { code, password, name }),
      signOut: async () => {
        await send('DELETE', '/session');
        location.reload();
      },
      client: (scope: ControlScope) =>
        createAdminClient({ baseUrl: '/api', scope, fetch: request }),
    };
  },
  { name: 'Session', providedIn: 'root' },
);

/** Projects this person can see. Shared, because the navigation shows them too. */
export const Projects = service(
  () => {
    const session = inject(Session);
    return resource({
      params: () => session.user()?.name,
      loader: () => session.send<Overview>('GET', '/admin/overview'),
    });
  },
  { name: 'Projects', providedIn: 'root' },
);

export interface Loaded<T> {
  /** Stays while it is loaded again. */
  readonly value?: T | undefined;
  readonly error?: unknown;
  reload(): Promise<void>;
}

/** Loads something while the component is shown, and again when the key changes. */
export function useLoad<T>(key: string, load: () => Promise<T>): Loaded<T> {
  const latest = useRef(load);
  latest.current = load;
  const [known] = useState(() => new Map<string, ReturnType<typeof make>>());
  const make = () => resource({ params: () => key, loader: () => latest.current() });
  const source = known.get(key) ?? make();
  known.set(key, source);
  useEffect(() => {
    source.activate();
    return () => source.deactivate();
  }, [source]);
  const value = useSignalValue(source.value);
  const status = useSignalValue(source.status);
  const error = useSignalValue(source.error);
  const reload = useCallback(async () => void (await source.refresh()), [source]);
  return { value, error: status === 'error' ? error : undefined, reload };
}
