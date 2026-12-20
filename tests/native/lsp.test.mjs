import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { runLanguageServer } from '../../packages/native/dist/lsp.js';

const file = resolve('untitled fixture 🧪.tsx');
const uri = pathToFileURL(file).href;

function frame(message) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }));
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]);
}

function connect(t, analyze) {
  const input = new PassThrough();
  const output = new PassThrough();
  const messages = [];
  const readers = [];
  let pending = Buffer.alloc(0);
  output.on('data', (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    for (let end = pending.indexOf('\r\n\r\n'); end !== -1; end = pending.indexOf('\r\n\r\n')) {
      const length = Number(pending.toString('ascii', 0, end).slice('Content-Length: '.length));
      const start = end + 4;
      if (pending.length < start + length) break;
      const message = JSON.parse(pending.toString('utf8', start, start + length));
      pending = pending.subarray(start + length);
      const reader = readers.shift();
      if (reader) reader(message);
      else messages.push(message);
    }
  });
  const exit = runLanguageServer({ input, output, analyze });
  t.after(() => {
    input.destroy();
    output.destroy();
  });
  return {
    input,
    exit,
    send: (message) => input.write(frame(message)),
    next: () =>
      messages.length > 0 ? Promise.resolve(messages.shift()) : new Promise((r) => readers.push(r)),
  };
}

function open(text, version = 1) {
  return { method: 'textDocument/didOpen', params: { textDocument: { uri, version, text } } };
}

function change(text, version) {
  return {
    method: 'textDocument/didChange',
    params: { textDocument: { uri, version }, contentChanges: [{ text }] },
  };
}

async function stop(client) {
  client.send({ id: 9, method: 'shutdown' });
  assert.deepEqual(await client.next(), { jsonrpc: '2.0', id: 9, result: null });
  client.send({ method: 'exit' });
  assert.equal(await client.exit, 0);
}

test('stdio LSP frames UTF-8 and publishes CLI diagnostics for unsaved documents', {
  timeout: 3000,
}, async (t) => {
  const problem = {
    file,
    line: 2,
    column: 4,
    endColumn: 7,
    code: 'native-import',
    message: 'Unsupported import 🧪',
  };
  const client = connect(t, (overlay) => {
    assert.equal(overlay.size, 1);
    return overlay.get(file) === 'const 🧪draft' ? [problem] : [];
  });
  const initialize = frame({ id: 1, method: 'initialize', params: {} });
  client.input.write(initialize.subarray(0, 7));
  client.input.write(initialize.subarray(7));
  const initialization = await client.next();
  assert.equal(initialization.id, 1);
  assert.deepEqual(initialization.result.capabilities, {
    positionEncoding: 'utf-16',
    textDocumentSync: { openClose: true, change: 1, save: { includeText: true } },
  });

  const didOpen = frame(open('const 🧪draft', 7));
  const split = didOpen.indexOf(Buffer.from('🧪')) + 2;
  client.input.write(didOpen.subarray(0, split));
  client.input.write(didOpen.subarray(split));
  assert.deepEqual(await client.next(), {
    jsonrpc: '2.0',
    method: 'textDocument/publishDiagnostics',
    params: {
      uri,
      version: 7,
      diagnostics: [
        {
          source: 'joinbud-native',
          severity: 1,
          code: 'native-import',
          message: 'Unsupported import 🧪',
          range: { start: { line: 1, character: 3 }, end: { line: 1, character: 6 } },
        },
      ],
    },
  });

  client.send({ method: 'textDocument/didSave', params: { textDocument: { uri }, text: 'fixed' } });
  assert.deepEqual((await client.next()).params, { uri, version: 7, diagnostics: [] });
  client.send({ method: 'textDocument/didClose', params: { textDocument: { uri } } });
  assert.deepEqual((await client.next()).params, { uri, diagnostics: [] });
  await stop(client);
});

test('stdio LSP drops stale analysis and ignores out-of-order document versions', {
  timeout: 3000,
}, async (t) => {
  const started = Promise.withResolvers();
  const stale = Promise.withResolvers();
  const client = connect(t, (overlay) => {
    if (overlay.get(file) === 'old draft') {
      started.resolve();
      return stale.promise;
    }
    assert.equal(overlay.get(file), 'latest draft');
    return [];
  });
  client.send({ id: 1, method: 'initialize', params: {} });
  await client.next();
  client.send(open('old draft', 2));
  await started.promise;
  client.input.write(
    Buffer.concat([frame(change('latest draft', 4)), frame(change('old draft', 3))]),
  );
  stale.resolve([{ file, line: 1, column: 1, code: 'stale', message: 'stale diagnostic' }]);
  assert.deepEqual((await client.next()).params, { uri, version: 4, diagnostics: [] });
  await stop(client);
});

test('stdio LSP rejects an ambiguous Content-Length', { timeout: 3000 }, async (t) => {
  const client = connect(t, () => []);
  client.input.write('Content-Length: 2\r\ncontent-length: invalid\r\n\r\n{}');
  await assert.rejects(client.exit, /Invalid LSP Content-Length/);
});

test('stdio LSP publishes style warnings with warning severity', { timeout: 3000 }, async (t) => {
  const warning = {
    file,
    line: 1,
    column: 1,
    code: 'NATIVE_STYLE_UNSUPPORTED',
    message: 'rotate-45 cannot be drawn by GPUI',
    severity: 'warning',
  };
  const client = connect(t, () => [warning]);
  client.send({ id: 1, method: 'initialize', params: {} });
  await client.next();
  client.send({ method: 'initialized', params: {} });
  client.send(open('<div className="rotate-45" />'));
  const published = await client.next();
  assert.equal(published.method, 'textDocument/publishDiagnostics');
  assert.equal(published.params.diagnostics[0].severity, 2);
  assert.equal(published.params.diagnostics[0].code, 'NATIVE_STYLE_UNSUPPORTED');
  await stop(client);
});
