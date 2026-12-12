import { auditPolicies, mayRead } from '../../../../../policies.mts';
export const route = {
  id: 'audit',
  providers: auditPolicies.providers,
  canActivate: [mayRead],
  canDeactivate: auditPolicies.canDeactivate,
  resolve: auditPolicies.resolve,
} as const;
