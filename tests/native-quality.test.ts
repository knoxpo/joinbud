import { expect, test } from 'bun:test';
import { copyFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { nativeEnvironment } from '../scripts/native-env.ts';

test('native documentation, doctest and format gates reject representative defects', () => {
  const root = resolve(import.meta.dir, '..');
  const stage = mkdtempSync(join(tmpdir(), 'joinbud-native-gates-'));
  const source = join(stage, 'crates/joinbud-compiler/src/lib.rs');
  const actual = readFileSync(join(root, 'crates/joinbud-compiler/src/lib.rs'), 'utf8');
  function rejects(args: string[], mutation: string, diagnostic: string) {
    writeFileSync(source, actual + mutation);
    const result = Bun.spawnSync(['cargo', ...args], {
      cwd: stage,
      env: { ...nativeEnvironment, CARGO_TARGET_DIR: join(root, '.cache/native-quality-target') },
    });
    expect(result.exitCode).not.toBe(0);
    expect(result.stdout.toString() + result.stderr.toString()).toContain(diagnostic);
  }
  try {
    for (const file of ['Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml']) {
      copyFileSync(join(root, file), join(stage, file));
    }
    cpSync(join(root, 'crates'), join(stage, 'crates'), { recursive: true });
    rejects(
      ['doc', '-p', 'joinbud-compiler', '--no-deps', '--locked', '--offline'],
      '\npub fn undocumented() {}\n',
      'missing documentation for a function',
    );
    rejects(
      ['doc', '-p', 'joinbud-compiler', '--no-deps', '--locked', '--offline'],
      '\n/// See [`MissingType`].\npub fn link() {}\n',
      'unresolved link to `MissingType`',
    );
    rejects(
      ['test', '-p', 'joinbud-compiler', '--doc', '--locked', '--offline'],
      '\n/// ```\n/// assert_eq!(1, 2);\n/// ```\npub fn example() {}\n',
      'assertion `left == right` failed',
    );
    rejects(
      ['fmt', '-p', 'joinbud-compiler', '--', '--check'],
      '\n/// Format fixture.\npub fn badly_spaced( ){}\n',
      'Diff in',
    );
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}, 60_000);
