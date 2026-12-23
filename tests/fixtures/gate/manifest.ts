import { defineFeatures } from '../../../packages/gate/core/src/index';

const choice = {
  kind: 'variant',
  default: 'classic',
  safeDefault: 'classic',
  authority: { server: 'enforce', tenant: 'assign', user: 'eligible-preference' },
} as const;

export const manifest = defineFeatures({
  'app.home': { ...choice, variants: ['classic', 'modern'] },
  // A reserved word is a valid part of a key.
  'app.new': { kind: 'boolean', default: false, safeDefault: false },
  // Decided at run time, so both implementations must ship.
  'app.search': {
    kind: 'variant',
    variants: ['basic', 'full'],
    default: 'basic',
    safeDefault: 'basic',
  },
});
