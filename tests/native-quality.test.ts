import { expect, test } from 'bun:test';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { nativeEnvironment } from '../scripts/native-env.ts';

test('native documentation, doctest and format gates reject representative defects', () => {
  const root = resolve(import.meta.dir, '..');
  const stage = mkdtempSync(join(tmpdir(), 'joinbud-native-gates-'));
  const source = join(stage, 'src/lib.rs');
  const actual = readFileSync(join(root, 'crates/joinbud-compiler/src/lib.rs'), 'utf8');
  function rejects(args: string[], mutation: string, diagnostic: string) {
    writeFileSync(source, actual + mutation);
    const result = Bun.spawnSync(['cargo', ...args], { cwd: stage, env: nativeEnvironment });
    expect(result.exitCode).not.toBe(0);
    expect(result.stdout.toString() + result.stderr.toString()).toContain(diagnostic);
  }
  try {
    copyFileSync(join(root, 'rust-toolchain.toml'), join(stage, 'rust-toolchain.toml'));
    mkdirSync(join(stage, 'src'));
    writeFileSync(
      join(stage, 'Cargo.toml'),
      '[package]\nname = "joinbud-compiler"\nversion = "0.0.0"\nedition = "2024"\n',
    );
    rejects(
      ['doc', '--no-deps', '--offline'],
      '\npub fn undocumented() {}\n',
      'missing documentation for a function',
    );
    rejects(
      ['doc', '--no-deps', '--offline'],
      '\n/// See [`MissingType`].\npub fn link() {}\n',
      'unresolved link to `MissingType`',
    );
    rejects(
      ['test', '--doc', '--offline'],
      '\n/// ```\n/// assert_eq!(1, 2);\n/// ```\npub fn example() {}\n',
      'assertion `left == right` failed',
    );
    rejects(
      ['fmt', '--all', '--', '--check'],
      '\n/// Format fixture.\npub fn badly_spaced( ){}\n',
      'Diff in',
    );
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}, 60_000);
