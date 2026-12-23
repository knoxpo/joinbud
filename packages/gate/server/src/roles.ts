import type { Authorize, ControlScope, Permission, Principal } from './control.ts';

/** Roles with a common division of duties. */
export type Role =
  | 'viewer'
  | 'developer'
  | 'reviewer'
  | 'release-operator'
  | 'emergency-operator'
  | 'tenant-admin'
  | 'organization-admin';

/** Permissions of each role. `tenant-admin` applies in tenant scopes only. */
export const rolePermissions: Readonly<Record<Role, readonly Permission[]>> = {
  viewer: ['client', 'read'],
  developer: ['client', 'read', 'draft', 'simulate', 'report'],
  reviewer: ['client', 'read', 'audit', 'simulate', 'approve'],
  'release-operator': ['client', 'read', 'audit', 'simulate', 'publish', 'rollback'],
  'emergency-operator': ['client', 'read', 'audit', 'emergency'],
  'tenant-admin': [
    'client',
    'read',
    'audit',
    'draft',
    'simulate',
    'approve',
    'publish',
    'rollback',
    'emergency',
  ],
  'organization-admin': [
    'client',
    'read',
    'audit',
    'draft',
    'simulate',
    'approve',
    'publish',
    'rollback',
    'emergency',
    'report',
  ],
};

/**
 * Turn roles into a permission check for `createControlPlane`.
 * @param rolesOf - Looks up the roles somebody has in exactly this scope. Roles in a project do
 * not carry over to its tenants unless this function says so.
 * @returns A permission check.
 */
export function authorizeByRole(
  rolesOf: (
    principal: Principal,
    scope: ControlScope,
  ) => readonly Role[] | Promise<readonly Role[]>,
): Authorize {
  return async (principal, permission, scope) =>
    (await rolesOf(principal, scope)).some(
      (role) =>
        Object.hasOwn(rolePermissions, role) &&
        rolePermissions[role].includes(permission) &&
        (role !== 'tenant-admin' || scope.tenantId !== undefined),
    );
}
