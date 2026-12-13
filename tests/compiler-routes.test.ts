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
    // A-76: the file-route app owns exactly one navigation; generated routes construct none.
    const generated = readFileSync(join(temp, '.joinbud/routes.ts'), 'utf8');
    expect(generated).not.toMatch(/createNavigation|createBrowserLocation|createMemoryLocation/);
    const ssr = readFileSync(join(temp, 'dist/main.js'), 'utf8');
    expect(ssr.match(/\bcreateNavigation\(/g)).toHaveLength(2); // definition + one call site
    // A-80: an unlinked lazy route keeps its client chunk and stays out of the entry graph.
    writeFileSync(
      join(temp, 'client-entry.mts'),
      "import { routes } from './.joinbud/routes.ts';\nexport const count = routes.length;\n",
    );
    writeFileSync(
      join(temp, 'client.config.mts'),
      `import { joinbud } from '@joinbud/vite';
import { defineConfig } from 'vite';
export default defineConfig({
  plugins: [joinbud({ routes: true })],
  build: { outDir: 'dist/client', manifest: true, minify: false,
    rolldownOptions: { input: 'client-entry.mts', preserveEntrySignatures: 'strict' } },
});
`,
    );
    ok('bun', '--bun', 'vite', 'build', '--config', 'client.config.mts');
    const manifest = JSON.parse(
      readFileSync(join(temp, 'dist/client/.vite/manifest.json'), 'utf8'),
    ) as Record<string, { file: string; imports?: string[]; dynamicImports?: string[] }>;
    const entry = manifest['client-entry.mts'];
    expect(entry.dynamicImports).toContain('lazy.mts');
    expect(entry.imports ?? []).not.toContain('lazy.mts');
    const lazyChunk = manifest['lazy.mts'].file;
    expect(readFileSync(join(temp, 'dist/client', lazyChunk), 'utf8')).toContain(
      'invoices/:invoiceId',
    );
    expect(readFileSync(join(temp, 'dist/client', entry.file), 'utf8')).not.toContain(
      'invoices/:invoiceId',
    );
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
    // A-76: a dynamic segment mixed into a literal folder name is an unsupported placement.
    const misplaced = join(temp, 'app/workspaces/[workspaceId]/v-[version]');
    mkdirSync(misplaced);
    writeFileSync(join(misplaced, 'route.ts'), "export const route = {id:'misplaced'};");
    const unsupported = run(cli, 'routes', 'generate');
    expect(unsupported.exitCode).not.toBe(0);
    expect(unsupported.stderr.toString()).toContain('unsupported route folder v-[version]');
    expect(readFileSync(output, 'utf8')).toBe(before);
    rmSync(misplaced, { recursive: true });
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

test('file-only manifests track imported policy edits and reject nested sibling parameter conflicts', () => {
  const repo = resolve(import.meta.dir, '..'),
    cache = join(repo, '.cache');
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, 'file-routes-'));
  const generate = () =>
    Bun.spawnSync([join(repo, 'target/debug/joinbud'), 'routes', 'generate'], { cwd: dir });
  try {
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ dependencies: { '@joinbud/router': '*' } }),
    );
    writeFileSync(join(dir, 'joinbud.routes.json'), JSON.stringify({ files: 'app' }));
    const app = join(dir, 'app');
    mkdirSync(join(app, '[id]'), { recursive: true });
    writeFileSync(join(app, 'layout.tsx'), 'export default function Parent(){return null}');
    writeFileSync(join(app, '[id]', 'page.tsx'), 'export default function View(){return null}');
    writeFileSync(
      join(app, 'route.ts'),
      "import {allow} from '../policy';export const route={id:'parent',canActivate:[allow]} as const;",
    );
    const policy = join(dir, 'policy.ts'),
      contract = join(dir, '.joinbud', 'routes.ts');
    writeFileSync(policy, 'export const allow=()=>false;');
    const first = generate();
    expect(first.exitCode, first.stderr.toString()).toBe(0);
    const before = readFileSync(contract, 'utf8');
    writeFileSync(policy, 'export const allow=()=>true;');
    expect(generate().exitCode).toBe(0);
    const latest = readFileSync(contract, 'utf8');
    expect(latest).not.toBe(before);
    mkdirSync(join(app, '[other]'));
    writeFileSync(join(app, '[other]', 'page.tsx'), 'export default function Other(){return null}');
    const conflict = generate();
    expect(conflict.exitCode).not.toBe(0);
    expect(conflict.stderr.toString()).toContain('JB-ROUTE-003');
    expect(readFileSync(contract, 'utf8')).toBe(latest);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
