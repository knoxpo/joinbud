import { expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// biome-ignore lint/suspicious/noExplicitAny: LSP messages in a test.
type Json = any;

const files: Record<string, string> = {
  'package.json': '{"name":"lsp-fixture","type":"module"}',
  'tsconfig.json': JSON.stringify({
    compilerOptions: {
      strict: true,
      module: 'esnext',
      moduleResolution: 'bundler',
      target: 'es2023',
      noEmit: true,
      allowImportingTsExtensions: true,
      types: [],
    },
  }),
  'deco.ts': `import { defineDecorator } from '@joinbud/decorators';
export const cache = (ttl: number) =>
  defineDecorator('cache', (fn: (id: string) => Promise<string>) => fn);
`,
  'users.ts': `import { cache } from './deco.ts';

@cache('sixty')
export async function getUser(id: string) {
  const n: number = id;
  return id;
}
`,
  'main.ts': `import { getUser } from './users.ts';
export const x: number = await getUser('1');
`,
};

function session(cwd: string) {
  // Through Node, as editors run it; tsgo resolves from the fixture's own TypeScript lookup.
  const child = spawn(process.execPath, [join(import.meta.dir, 'cli.ts'), 'lsp', '--stdio'], {
    cwd,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  let buffer = Buffer.alloc(0);
  const seen: Json[] = [];
  const waiters: [(m: Json) => boolean, (m: Json) => void][] = [];
  child.stdout.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const end = buffer.indexOf('\r\n\r\n');
      if (end === -1) return;
      const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, end).toString())?.[1]);
      if (buffer.length < end + 4 + length) return;
      const m = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString());
      buffer = buffer.subarray(end + 4 + length);
      // tsgo asks the editor for configuration and capability registration; answer emptily.
      if (m.method && m.id !== undefined)
        send({
          jsonrpc: '2.0',
          id: m.id,
          result: m.method === 'workspace/configuration' ? m.params.items.map(() => null) : null,
        });
      seen.push(m);
      for (const w of [...waiters])
        if (w[0](m)) {
          waiters.splice(waiters.indexOf(w), 1);
          w[1](m);
        }
    }
  });
  const send = (m: object) => {
    const body = Buffer.from(JSON.stringify(m));
    child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
    child.stdin.write(body);
  };
  const next = (match: (m: Json) => boolean, ms = 60_000) =>
    new Promise<Json>((resolve, reject) => {
      const found = seen.find(match);
      if (found) return resolve(found);
      const timer = setTimeout(() => reject(new Error('timed out')), ms);
      waiters.push([
        match,
        (m) => {
          clearTimeout(timer);
          resolve(m);
        },
      ]);
    });
  let id = 0;
  const request = (method: string, params: object) => {
    const mine = ++id + 1000;
    send({ jsonrpc: '2.0', id: mine, method, params });
    return next((m) => m.id === mine && !m.method).then((m) => m.result);
  };
  return { child, send, next, request };
}

test('TS 7 proxy: no TS1206, mapped errors and hovers, importers see lowered modules', async () => {
  // Inside the package, so `@joinbud/decorators` and TypeScript resolve from the workspace.
  mkdirSync(join(import.meta.dir, '../dist'), { recursive: true });
  const dir = mkdtempSync(join(import.meta.dir, '../dist/lsp-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const lsp = session(dir);
  try {
    const root = pathToFileURL(dir).href;
    await lsp.request('initialize', {
      processId: null,
      rootUri: root,
      capabilities: {},
      workspaceFolders: [{ uri: root, name: 'f' }],
    });
    lsp.send({ jsonrpc: '2.0', method: 'initialized', params: {} });
    const users = `${root}/users.ts`;
    lsp.send({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: { uri: users, languageId: 'typescript', version: 7, text: files['users.ts'] },
      },
    });
    // tsgo reports diagnostics when asked (pull), not by publishing them.
    const pulled = await lsp.request('textDocument/diagnostic', { textDocument: { uri: users } });
    const codes = pulled.items.map((d: Json) => [
      d.code,
      d.range.start.line,
      d.range.start.character,
    ]);
    expect(codes).not.toContainEqual(expect.arrayContaining([1206]));
    expect(codes).toContainEqual([2345, 2, 7]);
    expect(codes).toContainEqual([2322, 4, 8]);

    const hover = await lsp.request('textDocument/hover', {
      textDocument: { uri: users },
      position: { line: 2, character: 2 },
    });
    expect(JSON.stringify(hover.contents)).toContain('cache');
    expect(hover.range.start.line).toBe(2);

    // main.ts imports getUser from a decorated module it never opened.
    const main = `${root}/main.ts`;
    lsp.send({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: { uri: main, languageId: 'typescript', version: 1, text: files['main.ts'] },
      },
    });
    const mainDiagnostics = await lsp.request('textDocument/diagnostic', {
      textDocument: { uri: main },
    });
    expect(mainDiagnostics.items.map((d: Json) => d.code)).toEqual([2322]);
  } finally {
    lsp.child.kill();
    rmSync(dir, { recursive: true });
  }
}, 120_000);
