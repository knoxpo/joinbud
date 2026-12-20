/**
 * Bundle the VS Code extension and package it as a .vsix.
 *
 * The source folder stays unbundled so `--extensionDevelopmentPath` tests keep working. The
 * package is staged separately with `vscode-languageclient` inlined, because vsce cannot follow
 * Bun's hoisted workspace dependencies.
 */
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const source = join(root, 'editors/vscode');
const out = join(root, 'test-results/distributions/vscode');
const stage = join(out, 'stage');
const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));

/** Build the staged extension and return the .vsix path. */
export async function packageVscode(options: { dev?: boolean } = {}) {
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  const bundle = await Bun.build({
    entrypoints: [join(source, 'extension.cjs')],
    target: 'node',
    format: 'cjs',
    external: ['vscode'],
    minify: !options.dev,
  });
  assert(bundle.success, bundle.logs.join('\n'));
  writeFileSync(join(stage, 'extension.cjs'), await bundle.outputs[0].text());
  const { dependencies: _runtime, private: _private, ...published } = manifest;
  const label = options.dev ? `${manifest.version}-dev` : manifest.version;
  writeFileSync(
    join(stage, 'package.json'),
    JSON.stringify(
      {
        ...published,
        license: 'MIT OR Apache-2.0',
        repository: { type: 'git', url: 'https://github.com/knoxpo/joinbud' },
        main: './extension.cjs',
      },
      null,
      2,
    ),
  );
  for (const file of ['LICENSE-MIT', 'LICENSE-APACHE'])
    copyFileSync(join(root, file), join(stage, file));
  copyFileSync(join(source, 'README.md'), join(stage, 'README.md'));
  copyFileSync(join(source, manifest.icon), join(stage, manifest.icon));
  writeFileSync(join(stage, '.vscodeignore'), '');
  const vsix = join(out, `${manifest.name}-${label}.vsix`);
  const vsce = Bun.spawnSync(
    [
      process.execPath,
      join(root, 'node_modules/@vscode/vsce/vsce'),
      'package',
      '--no-dependencies',
      '--skip-license',
      '--out',
      vsix,
    ],
    { cwd: stage, stdout: 'inherit', stderr: 'inherit' },
  );
  assert.equal(vsce.exitCode, 0, 'vsce package failed');
  return vsix;
}

if (import.meta.main) console.log(await packageVscode({ dev: process.argv.includes('--dev') }));
