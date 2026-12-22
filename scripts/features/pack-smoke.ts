// A-01: pack @joinbud/features as npm would publish it, install the tarball into a project
// outside the workspace, type-check every entry there and run it in Node. Needs no network:
// the package has no dependencies, and the compiler comes from this repository.
//
//   bun scripts/features/pack-smoke.ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '../..');
const source = join(root, 'packages/features');
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'features-pack-')));
const run = (cwd: string, ...command: string[]) => {
  const { exitCode, stdout, stderr } = Bun.spawnSync(command, {
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  assert.equal(exitCode, 0, `${command.join(' ')} failed:\n${stdout}${stderr}`);
  return stdout.toString();
};

try {
  run(source, 'bun', 'run', 'build');
  run(source, 'bun', 'pm', 'pack', '--quiet', '--ignore-scripts', '--destination', scratch);
  const [tarball] = [...new Bun.Glob('*.tgz').scanSync(scratch)];
  const files = run(scratch, 'tar', '-tzf', tarball).trim().split('\n');
  for (const file of files)
    assert.match(
      file,
      /^package\/(dist\/.*\.(js|d\.ts)(\.map)?|README\.md|LICENSE.*|package\.json)$/,
    );
  assert(!files.some((file) => file.includes('.test.')), 'no tests are published');
  const manifest = JSON.parse(run(scratch, 'tar', '-xOzf', tarball, 'package/package.json'));
  assert.equal(manifest.dependencies ?? manifest.peerDependencies, undefined);

  const app = join(scratch, 'app');
  mkdirSync(app);
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({
      name: 'consumer',
      private: true,
      type: 'module',
      dependencies: { [manifest.name]: `file:../${tarball}` },
    }),
  );
  run(app, 'bun', 'install');
  writeFileSync(
    join(app, 'app.ts'),
    `import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { parseConfig } from '@joinbud/features/schema';
import { createTestFeatures } from '@joinbud/features/testing';
import { featureModule } from '@joinbud/features/orchestration';
import { connect } from '@joinbud/features/providers';
import { listLabs } from '@joinbud/features/labs';
import { hydrateFeatures } from '@joinbud/features/hydration';

const definitions = defineFeatures({
  'app.export': { kind: 'boolean', default: false, safeDefault: false },
  'app.home': {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
  },
});
const context = { environment: 'production', nowMs: 0 };
const local = createFeatures({ definitions }).scope(context);
const home: 'classic' | 'modern' = local.variant('app.home');
// @ts-expect-error the key is not defined
const missing = () => local.isEnabled('app.missing');

const engine = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
const text =
  '{"schemaVersion":1,"revision":1,"project":"shop","environment":"production",' +
  '"manifestId":"default","features":{"app.export":{"assign":true}}}';
const parsed = parseConfig(definitions, text);
if (!parsed.ok || !engine.apply(parsed.value).ok) throw new Error('configuration refused');
const forced = createTestFeatures(definitions, { values: { 'app.home': 'modern' } });
const results = [
  local.isEnabled('app.export'),
  home,
  engine.scope(context).isEnabled('app.export'),
  forced.scope.variant('app.home'),
  typeof missing,
  listLabs(engine.scope(context)).length,
  typeof hydrateFeatures,
];
if (results.join() !== 'false,classic,true,modern,function,0,function') throw new Error(results.join());
const module = featureModule(local, 'app.home', { variants: { classic: () => 1, modern: () => 2 } });
if ((await module.load()).implementation !== 1) throw new Error('module');
const connection = connect(engine, { load: async () => ({ ...parsed.value, revision: 2 }) });
await connection.settled;
if (connection.status.revision !== 2) throw new Error('provider');
await connection.close();
`,
  );
  const compile = (module: string, resolution: string) =>
    run(
      app,
      join(root, 'node_modules/.bin/tsc'),
      ...['--strict', '--target', 'es2023', '--lib', 'es2023', '--types', ''],
      ...['--module', module, '--moduleResolution', resolution, 'app.ts'],
    );
  compile('esnext', 'bundler');
  compile('nodenext', 'nodenext');
  run(app, 'node', 'app.js');
  console.log(`${tarball}: ${files.length} files, installed, type-checked and run in Node`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
