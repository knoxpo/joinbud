import { expect, test } from 'bun:test';
import type { FeatureDefinition, FeatureManifest } from '@joinbud/gate';
import { definitionForm, readDefinition } from './definition.tsx';

const attributes = { plan: 'string' } as const;
const flag = { kind: 'boolean', default: false, safeDefault: false } as const;
const manifest: FeatureManifest = {
  schemaVersion: 1,
  id: 'default',
  attributes,
  features: { chat: flag, theme: { ...flag } },
};
const about = {
  purpose: ['labs', 'release'],
  tags: ['a', 'b'],
  links: ['https://example.com/1', 'https://example.com/2'],
  bootstrap: 'unavailable',
  onExpired: 'last-known-good',
  requiredCapabilities: ['webgpu'],
} as const;

test('the form of a feature gives back every part of it', () => {
  const definitions: FeatureDefinition[] = [
    flag,
    {
      ...flag,
      ...about,
      visibility: 'server-resolved',
      authority: { user: 'eligible-preference', tenant: 'restrict' },
      labs: {
        label: 'Assistant',
        description: 'It helps',
        channels: ['beta'],
        eligibility: { attribute: 'plan', op: 'eq', value: 'pro' },
        releaseNotesUrl: 'https://example.com/notes',
        feedbackUrl: 'https://example.com/feedback',
        graduated: true,
      },
      requires: [{ feature: 'chat', equals: true }],
      group: { name: 'helpers', priority: 3 },
    },
    {
      kind: 'variant',
      variants: ['old', 'new', 'newest'],
      default: 'old',
      safeDefault: 'old',
      authority: { user: 'eligible-preference' },
      labs: { label: 'Look', optInVariant: 'new', optOutVariant: 'old' },
      group: { name: 'looks', priority: -1, activeVariants: ['new', 'newest'] },
      variantMetadata: {
        old: { deprecated: true },
        newest: { requiredCapabilities: ['webgpu', 'hdr'] },
      },
    },
    { kind: 'number', default: 1, safeDefault: 1, schema: { min: 0, max: 5, integer: true } },
    {
      kind: 'string',
      default: 'a',
      safeDefault: 'a',
      schema: { enum: ['a', 'b, c'], maxBytes: 9 },
    },
    {
      kind: 'json',
      default: [],
      safeDefault: [],
      schema: { type: 'array', items: { type: 'number' } },
    },
  ];
  for (const definition of definitions)
    expect(
      readDefinition(definitionForm('chat', definition, attributes), definition, manifest),
    ).toEqual(definition);
});
