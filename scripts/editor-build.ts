/** Stage and verify either native tools or the explicitly requested Zed-only host component. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { nativeEnvironment } from './native-env';

const target = process.argv[2];
assert(target === 'native' || target === 'zed');
const host = [process.platform, process.arch].join('-');
const root = resolve(import.meta.dir, '..');
const out = join(root, 'test-results', 'distributions', target === 'zed' ? 'zed' : host);
mkdirSync(out, { recursive: true });
const stage = mkdtempSync(join(out, 'build-'));
const checksums: Record<string, string> = {};
function stageFile(file: string, name: string, executable = false) {
  const dest = join(stage, name);
  copyFileSync(file, dest);
  const bytes = readFileSync(dest);
  checksums[name] = createHash('sha256').update(bytes).digest('hex');
  if (executable) {
    assert(!bytes.subarray(0, 4).equals(Buffer.from([0, 97, 115, 109])));
    chmodSync(dest, 0o755);
  }
  return bytes;
}
function cargo(...args: string[]) {
  const proc = Bun.spawnSync(['cargo', ...args], {
    cwd: root,
    env: nativeEnvironment,
    stderr: 'inherit',
  });
  assert.equal(proc.exitCode, 0);
  return proc.stdout.toString();
}
if (target === 'zed') {
  const flags = [
    '--manifest-path',
    'editors/zed/Cargo.toml',
    '--locked',
    '--target',
    'wasm32-wasip2',
  ];
  const graph = cargo('tree', ...flags, '--edges', 'normal,build', '--prefix', 'none');
  const names = new Set(
    graph
      .trim()
      .split('\n')
      .map((row) => row.split(' ')[0]),
  );
  assert(names.has('joinbud-zed') && names.has('zed_extension_api'));
  for (const name of names) assert(!/^joinbud(?:$|-)/.test(name) || name === 'joinbud-zed', name);
  cargo('build', '--release', ...flags, '--target-dir', 'editors/zed/target');
  const bytes = stageFile(
    'editors/zed/target/wasm32-wasip2/release/joinbud_zed.wasm',
    'extension.wasm',
  );
  assert(
    bytes.subarray(0, 8).equals(Buffer.from([0, 97, 115, 109, 13, 0, 1, 0])),
    'Expected a WASI component',
  );
  const manifest = stageFile('editors/zed/extension.toml', 'extension.toml').toString();
  assert(manifest.includes('[language_servers.joinbud]'));
  console.log('Zed component bytes', bytes.length, 'resolved crates', names.size);
} else {
  cargo('build', '--workspace', '--release', '--locked', '--target-dir', 'target');
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const cli = `joinbud${suffix}`;
  for (const name of [cli, `joinbud-compiler${suffix}`])
    stageFile(join('target', 'release', name), name, true);
  const app = mkdtempSync(join(out, 'consumer-'));
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({ name: 'consumer', dependencies: { '@joinbud/router': '*' } }),
  );
  const env = { ...process.env };
  delete env.JOINBUD_COMPILER;
  const options = { cwd: app, env, timeout: 10000 };
  const bin = join(stage, cli);
  const doctor = Bun.spawnSync([bin, 'doctor', '--editor'], options);
  assert.equal(doctor.exitCode, 0, doctor.stderr.toString());
  const report = JSON.parse(doctor.stdout.toString());
  assert.equal(report.compiler, join(stage, `joinbud-compiler${suffix}`));
  assert.equal(report.compilerProtocol, 1);
  const frames = [
    { method: 'initialize', id: 1, params: { rootUri: pathToFileURL(app).href, capabilities: {} } },
    { method: 'initialized', params: {} },
    { id: 2, method: 'shutdown', params: null },
    { method: 'exit', params: null },
  ].map((msg) => {
    const json = JSON.stringify({ jsonrpc: '2.0', ...msg });
    return `Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`;
  });
  const session = Bun.spawnSync([bin, 'lsp', '--stdio'], {
    ...options,
    stdin: Buffer.from(frames.join('')),
  });
  assert.equal(session.exitCode, 0, session.stderr.toString());
  const replies = session.stdout
    .toString()
    .split(/Content-Length: \d+\r\n\r\n/)
    .slice(1)
    .map((s) => JSON.parse(s));
  assert.equal(replies[0].result.serverInfo.name, 'joinbud');
  assert.equal(
    replies[0].result.capabilities.experimental.joinbud.analyzerVersion,
    report.analyzerVersion,
  );
  assert.deepEqual(replies[1], { jsonrpc: '2.0', id: 2, result: null });
  console.log('Verified staged native doctor, stdio initialization and shutdown', host);
}
writeFileSync(join(stage, 'checksums.json'), JSON.stringify(checksums, null, 2));
console.log(stage, checksums);
