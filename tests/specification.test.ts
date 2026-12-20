import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

test('v1.4 source snapshots reproduce the three original hashes and complete ID ranges', () => {
  const read = (name: string) => readFileSync(resolve(import.meta.dir, '..', name), 'utf8');
  const ledger = read('ROADMAP.md');
  for (const doc of ['PRD', 'Peer_Review', 'Coding_Agent_Handoff']) {
    const path = `docs/specification/v1.4/Joinbud_${doc}.md`;
    const original = read(path).replace(/\\$/gm, '  ');
    const hash = createHash('sha256').update(original).digest('hex');
    expect(ledger).toContain(`[Local copy](${path}) \`${hash}\``);
    expect(original.slice(0, 350)).toContain('1.4');
    if (doc === 'PRD') {
      for (const [regex, n] of [
        [/^\| A-(\d+) \|/gm, 96],
        [/^\*\*ROUTE-(\d+) /gm, 25],
        [/^\*\*LSP-(\d+) /gm, 20],
      ] as const)
        expect(Array.from(original.matchAll(regex), (m) => Number(m[1]))).toEqual(
          Array.from({ length: n }, (_, i) => i + 1),
        );
    }
  }
});
