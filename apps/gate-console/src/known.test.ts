import { expect, test } from 'bun:test';
import type { FeatureManifest } from '@joinbud/gate';
import { knownValues } from './known.ts';

test('known values come from rules, features and saved tests', () => {
  const flag = { kind: 'boolean', default: false, safeDefault: false } as const;
  const manifest: FeatureManifest = {
    schemaVersion: 1,
    id: 'default',
    attributes: { plan: 'string', seats: 'number' },
    features: {
      chat: {
        ...flag,
        requiredCapabilities: ['webgpu'],
        labs: {
          label: 'Chat',
          channels: ['beta'],
          eligibility: { attribute: 'plan', op: 'in', value: ['pro', 'team'] },
        },
      },
      look: {
        kind: 'variant',
        variants: ['old', 'new'],
        default: 'old',
        safeDefault: 'old',
        variantMetadata: { new: { requiredCapabilities: ['hdr'] } },
      },
    },
  };
  const rules = {
    chat: {
      eligibility: {
        all: [
          { not: { attribute: 'plan', op: 'eq', value: 'free' } },
          { attribute: 'seats', op: 'in', value: [10, 9] },
          { attribute: 'constructor', op: 'exists' },
        ],
      },
    },
  } as const;
  const people = [{ context: { subjectId: 'ann', attributes: { plan: 'pro' }, nowMs: 5 } }];
  expect(knownValues({ tenantId: ['acme'] }, [manifest], [rules], people)).toEqual({
    tenantId: ['acme'],
    plan: ['free', 'pro', 'team'],
    seats: ['9', '10'],
    channel: ['beta'],
    capabilities: ['hdr', 'webgpu'],
    subjectId: ['ann'],
  });
});
