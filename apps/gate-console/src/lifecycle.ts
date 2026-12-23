import type { FeatureDefinition } from '@joinbud/gate';
import type { StaleReason } from '@joinbud/gate/analysis';
import { permanent } from './words.ts';

export const DAY = 86_400_000;

/** Where a feature is on its way from the first line of code to its removal. */
export const lifeStages = {
  removable: [
    'Can be removed',
    'Stale, and no application used it. Remove it from the code first.',
  ],
  used: [
    'Stale, but still used',
    'Applications still ask for it, so the code needs a change first.',
  ],
  stale: ['Stale', 'Not changed for a while. Nobody counts its uses, so check the code yourself.'],
  fresh: ['New', 'No rules were published for it yet.'],
  live: ['Live', 'It has rules, and changed lately.'],
  permanent: ['Permanent', 'Meant to stay. Mark that where the feature is described.'],
} as const;
export type LifeStage = keyof typeof lifeStages;

export interface Life {
  readonly definition: FeatureDefinition;
  /** Whether rules are published for it in any environment. */
  readonly published: boolean;
  /** When its rules, kill switch or definition changed last, if that is known. */
  readonly changedMs?: number | undefined;
  /** Uses in the same time. Undefined when nobody counts them. */
  readonly uses?: number | undefined;
  readonly reasons: readonly StaleReason[];
}

const ends: readonly StaleReason[] = ['review-due', 'end-of-life', 'window-ended'];

export function lifeStage(life: Life, nowMs: number, staleDays: number): LifeStage {
  const { definition, published, changedMs = 0, uses, reasons } = life;
  if (definition.tags?.includes(permanent)) return 'permanent';
  const old = nowMs - changedMs > staleDays * DAY || reasons.some((one) => ends.includes(one));
  if (!old) return published ? 'live' : 'fresh';
  if (uses === undefined) return 'stale';
  return uses > 0 ? 'used' : 'removable';
}
