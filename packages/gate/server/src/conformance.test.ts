import { describe, expect, test } from 'bun:test';
import type { FeatureManifest } from '@joinbud/gate';
import audit from '../../../../spec/gate/v1/control/audit.json';
import canonical from '../../../../spec/gate/v1/control/canonical.json';
import random from '../../../../spec/gate/v1/control/random.json';
import scenarios from '../../../../spec/gate/v1/control/scenarios.json';
import { canonicalOf, digestOf, normal, player, type Scenario } from '../fixture/replay.ts';
import { type AuditEntry, createControlPlane, type Revision } from './control.ts';
import { memoryControlStore } from './memory.ts';

// The Rust server answers the same requests in crates/joinbud-gate-server/tests/conformance.rs.
describe('shared control plane fixtures', () => {
  for (const { text, ...expected } of canonical.cases)
    test(`canonical form of ${text}`, async () => {
      expect(await canonicalOf(text)).toEqual(expected);
    });

  for (const scenario of [...scenarios.cases, ...random.cases] as unknown as Scenario[])
    test(scenario.name, async () => {
      const next = player(scenario);
      for (const [index, step] of scenario.steps.entries()) {
        const { answer, ...outcome } = await next(step);
        const { status, etag } = step;
        const where = `step ${index + 1}`;
        expect({ where, status: undefined, etag: undefined, ...outcome }).toEqual({
          where,
          status,
          etag,
        });
        if (step.sha256) expect(await digestOf(answer)).toBe(step.sha256);
        else expect(normal(answer)).toEqual(normal(step.answer));
      }
    });

  for (const { name, expected, ...stored } of audit.cases)
    test(`audit log: ${name}`, async () => {
      const entries = stored.audit as unknown as AuditEntry[];
      const revisions = stored.revisions as unknown as Revision[];
      const control = createControlPlane({
        store: {
          ...memoryControlStore(),
          audit: async (_, seq, limit) => entries.slice(seq, seq + limit),
          revision: async (_, number) =>
            number === undefined
              ? revisions.at(-1)
              : revisions.find(({ revision }) => revision === number),
        },
        authorize: () => true,
        manifest: () => ({}) as FeatureManifest,
      });
      expect(await control.verifyAudit({ id: 'x' }, audit.scope)).toEqual(
        expected as Awaited<ReturnType<typeof control.verifyAudit>>,
      );
    });
});
