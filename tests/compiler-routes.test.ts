import { expect, test } from 'bun:test';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

test('saved CLI and Vite generations agree, typecheck inherited targets, and preserve the last model after a conflict', () => {
  const repo = resolve(import.meta.dir, '..');
  const source = join(repo, 'apps/compiled-routes');
  const cache = join(source, '.cache');
  mkdirSync(cache, { recursive: true });
  const temp = mkdtempSync(join(cache, 'routes-'));
  const cli = join(repo, 'target/debug/joinbud');
  const run = (...cmd: string[]) => Bun.spawnSync(cmd, { cwd: temp, env: process.env });
  const ok = (...cmd: string[]) => {
    const result = run(...cmd);
    expect(result.exitCode, result.stdout.toString() + result.stderr.toString()).toBe(0);
    return result.stdout.toString();
  };
  try {
    for (const name of [
      'app',
      'package.json',
      'tsconfig.json',
      'joinbud.routes.json',
      'vite.config.mts',
      'main.mts',
      'types.mts',
      'policies.mts',
      'explicit.mts',
      'lazy.mts',
      'fallback.mjs',
      'fallback.config.mts',
    ])
      cpSync(join(source, name), join(temp, name), { recursive: true });
    expect(run(cli, 'routes', 'check').exitCode).not.toBe(0);
    ok('bun', '--bun', 'vite', 'build');
    const receipt = JSON.parse(readFileSync(join(temp, '.joinbud/build-ssr.json'), 'utf8'));
    const report = JSON.parse(readFileSync(join(temp, receipt.report), 'utf8'));
    expect(report.environment).toBe('ssr');
    expect(report.generation).toBe(receipt.generation);
    expect(report.generation.length).toBeGreaterThan(0);
    expect(report.routeGeneration).toMatch(/^[a-f0-9]{64}$/);
    ok('bun', '--bun', 'vite', 'build', '--config', 'fallback.config.mts');
    ok('bun', 'dist/fallback/fallback.js');
    ok(cli, 'routes', 'check');
    ok('bun', '--bun', 'tsc', '-p', 'tsconfig.json');
    ok('bun', 'dist/main.js');
    const output = join(temp, '.joinbud/routes.ts');
    const before = readFileSync(output, 'utf8');
    const lazy = join(temp, 'lazy.mts'),
      saved = readFileSync(lazy, 'utf8');
    writeFileSync(lazy, saved.replace('billing.invoice', 'billing.changed'));
    expect(run(cli, 'routes', 'check').exitCode).not.toBe(0);
    ok(cli, 'routes', 'generate');
    expect(readFileSync(output, 'utf8')).not.toBe(before);
    expect(run('bun', '--bun', 'tsc', '-p', 'tsconfig.json').exitCode).not.toBe(0);
    writeFileSync(lazy, saved);
    ok(cli, 'routes', 'generate');
    expect(readFileSync(output, 'utf8')).toBe(before);
    const owner = join(temp, 'app/workspaces/[workspaceId]/route.ts');
    const savedOwner = readFileSync(owner, 'utf8');
    const changed = savedOwner.replace(
      "({ compact: values[0] === 'compact' })",
      'String(values[0])',
    );
    expect(changed).not.toBe(savedOwner);
    writeFileSync(owner, changed);
    ok(cli, 'routes', 'generate');
    const incompatible = run('bun', '--bun', 'tsc', '-p', 'tsconfig.json');
    expect(incompatible.exitCode).not.toBe(0);
    expect(incompatible.stdout.toString()).toMatch(/policies\.mts.*compact/);
    writeFileSync(owner, savedOwner);
    ok(cli, 'routes', 'generate');
    ok('bun', '--bun', 'tsc', '-p', 'tsconfig.json');
    const mounted = join(temp, 'app/workspaces/[other]');
    mkdirSync(mounted);
    writeFileSync(join(mounted, 'page.tsx'), "export default function Other() { return 'other'; }");
    const remount = run(cli, 'routes', 'generate');
    expect(remount.exitCode).not.toBe(0);
    expect(remount.stderr.toString()).toContain('JB-ROUTE-003');
    expect(readFileSync(output, 'utf8')).toBe(before);
    rmSync(mounted, { recursive: true });
    const duplicate = join(temp, 'app/workspaces/[workspaceId]/@inspector/history/route.ts');
    writeFileSync(duplicate, "export const route = {id:'billing.invoice'};");
    const conflict = run(cli, 'routes', 'generate');
    expect(conflict.exitCode).not.toBe(0);
    expect(conflict.stderr.toString()).toContain('JB-ROUTE-001');
    expect(run('bun', '--bun', 'vite', 'build').exitCode).not.toBe(0);
    expect(readFileSync(output, 'utf8')).toBe(before);
    expect(existsSync(join(temp, 'dist/main.js'))).toBe(true);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}, 30_000);
