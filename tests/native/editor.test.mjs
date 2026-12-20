import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const cli = fileURLToPath(new URL('../../packages/native/dist/cli.js', import.meta.url));

function send(input, message) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }));
  input.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]));
}

async function* messages(stdout) {
  let pending = Buffer.alloc(0);
  for await (const chunk of stdout) {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length > 0) {
      const end = pending.indexOf('\r\n\r\n');
      if (end === -1) break;
      const header = pending.toString('ascii', 0, end);
      const length = Number(/^Content-Length: (\d+)$/.exec(header)?.[1]);
      assert.ok(Number.isSafeInteger(length), `Invalid LSP header: ${header}`);
      const start = end + 4;
      if (pending.length < start + length) break;
      const body = pending.toString('utf8', start, start + length);
      pending = pending.subarray(start + length);
      yield JSON.parse(body);
    }
  }
  assert.equal(pending.length, 0, 'Incomplete LSP message');
}

test('CLI and editor diagnostics agree and an unsaved edit clears the error', {
  timeout: 10_000,
}, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'joinbud-native-editor-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const native = join(root, 'subtotal.ts');
  const uri = pathToFileURL(native).href;
  const fixed = 'export function subtotal(quantity: number): number { return quantity * 2; }\n';
  const broken = `import { readFileSync } from 'node:fs';\n${fixed}`;
  await Promise.all([
    writeFile(
      join(root, 'App.ts'),
      'import { subtotal } from "./subtotal";\nexport default function App() { return String(subtotal(1)); }\n',
    ),
    writeFile(native, broken),
  ]);

  const args = ['App.ts', '--native-module', 'subtotal.ts'];
  const analysis = spawnSync(process.execPath, [cli, 'analyze', ...args, '--json'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.ifError(analysis.error);
  assert.equal(analysis.status, 1, analysis.stderr);
  const diagnostics = JSON.parse(analysis.stdout);
  assert.equal(diagnostics.length, 1);
  const [diagnostic] = diagnostics;
  assert.equal(diagnostic.file, native);
  assert.equal(diagnostic.code, 'NATIVE_RUST');
  assert.match(diagnostic.message, /cannot import 'node:fs'/);
  assert.match(diagnostic.message, /Import chain: App\.ts -> subtotal\.ts/);

  const server = spawn(process.execPath, [cli, 'lsp', ...args], { cwd: root });
  const completion = once(server, 'close');
  t.after(() => server.kill());
  let stderr = '';
  server.stderr.setEncoding('utf8').on('data', (chunk) => {
    stderr += chunk;
  });
  const reader = messages(server.stdout);
  async function next() {
    const result = await reader.next();
    assert.equal(result.done, false, stderr);
    return result.value;
  }

  send(server.stdin, {
    id: 1,
    method: 'initialize',
    params: { rootUri: pathToFileURL(root).href },
  });
  assert.equal((await next()).id, 1);
  send(server.stdin, { method: 'initialized', params: {} });
  send(server.stdin, {
    method: 'textDocument/didOpen',
    params: { textDocument: { uri, languageId: 'typescript', version: 1, text: broken } },
  });
  const reported = await next();
  assert.equal(reported.method, 'textDocument/publishDiagnostics');
  assert.deepEqual(reported.params, {
    uri,
    version: 1,
    diagnostics: [
      {
        code: diagnostic.code,
        message: diagnostic.message,
        range: {
          start: { line: diagnostic.line - 1, character: diagnostic.column - 1 },
          end: { line: diagnostic.endLine - 1, character: diagnostic.endColumn - 1 },
        },
        severity: 1,
        source: 'joinbud-native',
      },
    ],
  });

  send(server.stdin, {
    method: 'textDocument/didChange',
    params: { textDocument: { uri, version: 2 }, contentChanges: [{ text: fixed }] },
  });
  const cleared = await next();
  assert.equal(cleared.method, 'textDocument/publishDiagnostics');
  assert.deepEqual(cleared.params, { uri, version: 2, diagnostics: [] });
  assert.equal(await readFile(native, 'utf8'), broken);

  send(server.stdin, { id: 2, method: 'shutdown' });
  assert.deepEqual(await next(), { jsonrpc: '2.0', id: 2, result: null });
  send(server.stdin, { method: 'exit' });
  assert.deepEqual(await completion, [0, null], stderr);
});
