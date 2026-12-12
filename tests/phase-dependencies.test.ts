import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectRuntimeDependencies } from '../scripts/phase-dependencies';

test('runtime dependency audit rejects indirect docs and peer tool requirements', () => {
  const root = mkdtempSync(join(tmpdir(), 'joinbud-phase-'));
  try {
    const runtime = join(root, 'package.json');
    writeFileSync(runtime, JSON.stringify({ name: 'fixture', dependencies: { helper: '1' } }));
    const helper = join(root, 'node_modules', 'helper');
    mkdirSync(helper, { recursive: true });
    for (const key of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      writeFileSync(
        join(helper, 'package.json'),
        JSON.stringify({ name: 'helper', [key]: { 'fumadocs-core': '16' } }),
      );
      expect(() => inspectRuntimeDependencies([runtime])).toThrow(
        'Unexpected tooling/compute dependency in helper',
      );
      for (const name of ['vscode-languageclient', 'joinbud-editor', '@joinbud/lsp']) {
        writeFileSync(
          join(helper, 'package.json'),
          JSON.stringify({ name: 'helper', [key]: { [name]: '1' } }),
        );
        expect(() => inspectRuntimeDependencies([runtime])).toThrow(
          `Unexpected tooling/compute dependency in helper: ${name}`,
        );
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
