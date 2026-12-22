// What the server and the browser of the sample shop have in common.
import { defineFeatures } from '@joinbud/features';
import type { Role } from '@joinbud/features-server/roles';

export const scope = { project: 'shop', environment: 'production' };

const visibility = 'client-resolved';
export const definitions = defineFeatures(
  {
    'app.home': {
      kind: 'variant',
      variants: ['classic', 'modern'],
      default: 'classic',
      safeDefault: 'classic',
      visibility,
      owner: 'web',
      // Nobody can try it before the release manager has published a policy.
      bootstrap: 'unavailable',
      authority: { user: 'eligible-preference' },
      labs: {
        label: 'Modernized homepage',
        description: 'A new homepage with larger pictures.',
        optInVariant: 'modern',
        optOutVariant: 'classic',
        channels: ['beta'],
      },
    },
    'app.sketch': {
      kind: 'boolean',
      default: false,
      safeDefault: false,
      visibility,
      owner: 'drawing',
      reviewAtMs: Date.UTC(2026, 0, 1),
      requiredCapabilities: ['pen'],
      authority: { user: 'eligible-preference' },
      labs: { label: 'Sketching', description: 'Draw on the page with a pen.' },
    },
  },
  { id: 'shop' },
);

/**
 * DEMONSTRATION ONLY. Whoever sends this header is believed. A real host takes the caller from a
 * verified session or token.
 */
export const demoUserHeader = 'x-demo-user';

/** Roles of the staff. Everybody else is a customer. */
export const staff: { readonly [user: string]: readonly Role[] } = {
  dana: ['developer'],
  rita: ['reviewer'],
  olga: ['release-operator', 'emergency-operator'],
  eve: ['developer', 'emergency-operator'],
};
