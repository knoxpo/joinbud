/**
 * `joinbud-decorators lsp --stdio`: a language server for TS 7 (tsgo), which takes no plugins.
 * It runs the workspace's `tsc --lsp --stdio` and sits between it and the editor:
 *
 * - Decorated modules reach tsgo in check mode (decorators blanked, a tail of calls that check
 *   them), so tsgo never reports TS1206. Every authored position is unchanged; only positions
 *   inside a decorator, and results in the tail, are mapped.
 * - Decorated modules the editor has not opened are opened in tsgo with their lowered text, so
 *   importers type-check against them too.
 * - Everything else passes through byte for byte.
 */
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve, sep } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { type LowerResult, lower, type Position } from './lower.ts';

// biome-ignore lint/suspicious/noExplicitAny: JSON-RPC payloads are whatever the protocol sends.
type Json = any;

interface Message {
  jsonrpc: '2.0';
  id?: number | string;
  method?: string;
  params?: Json;
  result?: Json;
  error?: unknown;
}
interface Range {
  start: Position;
  end: Position;
}

interface Doc {
  text: string;
  out: LowerResult | null;
  /** Lines in the authored text; anything at or past it is the generated tail. */
  lines: number;
  /** The editor's version while it has the file open; tsgo gets the proxy's own versions. */
  clientVersion?: number;
  serverVersion: number;
  languageId: string;
}

const tsExtension = /\.(?:[cm]?ts|tsx)$/;

/** Reads `Content-Length` framed JSON-RPC messages. */
function reader(onMessage: (m: Message) => void) {
  let buffer = Buffer.alloc(0);
  return (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const end = buffer.indexOf('\r\n\r\n');
      if (end === -1) return;
      const length = Number(
        /content-length:\s*(\d+)/i.exec(buffer.subarray(0, end).toString())?.[1],
      );
      if (buffer.length < end + 4 + length) return;
      const body = buffer.subarray(end + 4, end + 4 + length).toString('utf8');
      buffer = buffer.subarray(end + 4 + length);
      onMessage(JSON.parse(body));
    }
  };
}
function frame(m: Message) {
  const body = Buffer.from(JSON.stringify(m), 'utf8');
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]);
}

function offsetAt(text: string, p: Position) {
  let line = 0;
  let i = 0;
  while (line < p.line && i < text.length) {
    const next = text.indexOf('\n', i);
    if (next === -1) return text.length;
    i = next + 1;
    line++;
  }
  return Math.min(i + p.character, text.length);
}

/**
 * The TS 7 `tsc` the workspace resolves, or a clear error for TS 5/6 (use the tsserver plugin).
 * This runs the workspace's own TypeScript, as tsserver's "workspace version" does: configure
 * the proxy only for workspaces you trust, or pass `--tsc` to pin a TypeScript you installed.
 */
export function workspaceTsc(root: string): string {
  const require = createRequire(join(root, 'package.json'));
  const pkg = require.resolve('typescript/package.json');
  const manifest = JSON.parse(readFileSync(pkg, 'utf8')) as {
    version: string;
    bin: { tsc: string };
  };
  if (Number(manifest.version.split('.')[0]) < 7)
    throw new Error(
      `TypeScript ${manifest.version} has a tsserver; add the "@joinbud/decorators" plugin to tsconfig instead of this proxy.`,
    );
  // The bin must stay inside the typescript package, not point elsewhere on disk.
  const dir = dirname(pkg);
  const tsc = resolve(dir, manifest.bin.tsc);
  if (!tsc.startsWith(dir + sep)) throw new Error(`typescript's tsc bin points outside ${dir}`);
  return tsc;
}

export interface ProxyOptions {
  /** `tsc` to run with `--lsp --stdio`. Defaults to the workspace's TypeScript 7. */
  tsc?: string;
  input?: Readable;
  output?: Writable;
}

export function startProxy(options: ProxyOptions = {}) {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const docs = new Map<string, Doc>();
  const pending = new Map<number | string, { method: string; uri?: string }>();
  let server: ReturnType<typeof spawn> | undefined;
  let queued: Message[] = [];

  const toClient = (m: Message) => output.write(frame(m));
  const toServer = (m: Message) => {
    if (server?.stdin) server.stdin.write(frame(m));
    else queued.push(m);
  };

  const lowered = (uri: string, text: string) => {
    const path = uri.startsWith('file:') ? fileURLToPath(uri) : uri;
    if (!tsExtension.test(path) || path.includes('/node_modules/')) return null;
    try {
      return lower(path, text, { mode: 'check' });
    } catch {
      return null;
    }
  };
  const update = (uri: string, doc: Doc, text: string) => {
    const was = doc.out;
    doc.text = text;
    doc.out = lowered(uri, text);
    doc.lines = text.split('\n').length;
    return Boolean(was || doc.out);
  };
  const serverText = (doc: Doc) => doc.out?.code ?? doc.text;

  // ---- mapping ----------------------------------------------------------------------------
  const backPosition = (doc: Doc, p: Position) =>
    doc.out && p.line >= doc.lines - 1 ? doc.out.toSource(p) : p;
  const backRange = (doc: Doc, r: Range): Range => {
    if (!doc.out || r.start.line < doc.lines - 1) return r;
    const start = backPosition(doc, r.start);
    const end = backPosition(doc, r.end);
    return {
      start,
      end: end.line === start.line && end.character >= start.character ? end : start,
    };
  };
  /** Maps every range in a result whose document is a lowered module. */
  const mapResult = (value: Json, uri: string | undefined, depth = 0): Json => {
    if (!value || typeof value !== 'object' || depth > 8) return value;
    if (Array.isArray(value)) return value.map((v) => mapResult(v, uri, depth + 1));
    const own = value.uri ?? value.targetUri ?? uri;
    const doc = own && docs.get(own);
    const out: Json = {};
    for (const [key, v] of Object.entries(value)) {
      if (doc && v && typeof v === 'object' && 'start' in v && 'end' in v)
        out[key] = backRange(doc, v as Range);
      else if (key === 'changes' && v && typeof v === 'object')
        out[key] = Object.fromEntries(
          Object.entries(v).map(([u, edits]) => [u, mapResult(edits, u, depth + 1)]),
        );
      else out[key] = mapResult(v, key === 'textDocument' ? undefined : own, depth + 1);
    }
    return out;
  };

  // ---- unopened decorated modules ---------------------------------------------------------
  const languageOf = (path: string) =>
    extname(path) === '.tsx' ? 'typescriptreact' : 'typescript';
  const scan = (dir: string, found: string[] = []) => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return found;
    }
    for (const name of entries) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const path = join(dir, name);
      const info = statSync(path, { throwIfNoEntry: false });
      if (info?.isDirectory()) scan(path, found);
      else if (info?.isFile() && tsExtension.test(name) && info.size < 2_000_000) found.push(path);
    }
    return found;
  };
  const openFromDisk = (path: string) => {
    const uri = pathToFileURL(path).href;
    if (docs.get(uri)?.clientVersion !== undefined) return;
    let text: string;
    try {
      text = readFileSync(path, 'utf8');
    } catch {
      return;
    }
    const existing = docs.get(uri);
    if (existing) {
      if (!update(uri, existing, text)) return;
      existing.serverVersion++;
      toServer({
        jsonrpc: '2.0',
        method: 'textDocument/didChange',
        params: {
          textDocument: { uri, version: existing.serverVersion },
          contentChanges: [{ text: serverText(existing) }],
        },
      });
      return;
    }
    if (!text.includes('@')) return;
    const doc: Doc = { text, out: null, lines: 0, serverVersion: 1, languageId: languageOf(path) };
    update(uri, doc, text);
    if (!doc.out) return;
    docs.set(uri, doc);
    toServer({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: { uri, languageId: doc.languageId, version: 1, text: serverText(doc) },
      },
    });
  };

  // ---- editor → tsgo ----------------------------------------------------------------------
  let roots: string[] = [];
  const fromClient = (m: Message) => {
    const p = m.params;
    switch (m.method) {
      case 'initialize': {
        roots = (p?.workspaceFolders?.map((f: { uri: string }) => f.uri) ?? [p?.rootUri])
          .filter(Boolean)
          .map((u: string) => fileURLToPath(u));
        const tsc = options.tsc ?? workspaceTsc(roots[0] ?? process.cwd());
        server = spawn(process.execPath, [tsc, '--lsp', '--stdio'], {
          stdio: ['pipe', 'pipe', 'inherit'],
        });
        server.stdout?.on('data', reader(fromServer));
        server.on('exit', (code) => (process.exitCode ??= code ?? 0));
        for (const q of queued) server.stdin?.write(frame(q));
        queued = [];
        break;
      }
      case 'initialized':
        toServer(m);
        for (const root of roots) for (const path of scan(root)) openFromDisk(path);
        return;
      case 'textDocument/didOpen': {
        const { uri, text, version, languageId } = p.textDocument;
        const known = docs.get(uri);
        if (known) {
          known.clientVersion = version;
          update(uri, known, text);
          known.serverVersion++;
          toServer({
            jsonrpc: '2.0',
            method: 'textDocument/didChange',
            params: {
              textDocument: { uri, version: known.serverVersion },
              contentChanges: [{ text: serverText(known) }],
            },
          });
          return;
        }
        const doc: Doc = {
          text,
          out: null,
          lines: 0,
          clientVersion: version,
          serverVersion: 1,
          languageId,
        };
        update(uri, doc, text);
        docs.set(uri, doc);
        toServer({
          ...m,
          params: { textDocument: { uri, languageId, version: 1, text: serverText(doc) } },
        });
        return;
      }
      case 'textDocument/didChange': {
        const doc = docs.get(p.textDocument.uri);
        if (!doc) return toServer(m);
        let text = doc.text;
        for (const c of p.contentChanges)
          text = c.range
            ? text.slice(0, offsetAt(text, c.range.start)) +
              c.text +
              text.slice(offsetAt(text, c.range.end))
            : c.text;
        doc.clientVersion = p.textDocument.version;
        doc.serverVersion++;
        const version = { uri: p.textDocument.uri, version: doc.serverVersion };
        // Plain modules keep their incremental edits; lowered ones are resent whole.
        if (update(p.textDocument.uri, doc, text))
          toServer({
            ...m,
            params: { textDocument: version, contentChanges: [{ text: serverText(doc) }] },
          });
        else toServer({ ...m, params: { ...p, textDocument: version } });
        return;
      }
      case 'textDocument/didClose': {
        const doc = docs.get(p.textDocument.uri);
        if (doc?.out) {
          // Stays open in tsgo with the saved text, so importers still see it lowered.
          doc.clientVersion = undefined;
          openFromDisk(fileURLToPath(p.textDocument.uri));
          return;
        }
        docs.delete(p.textDocument.uri);
        return toServer(m);
      }
      case 'workspace/didChangeWatchedFiles':
        toServer(m);
        for (const change of p.changes ?? [])
          if (change.type !== 3 && change.uri.startsWith('file:'))
            openFromDisk(fileURLToPath(change.uri));
        return;
    }
    if (m.id !== undefined && m.method) {
      const uri = p?.textDocument?.uri;
      pending.set(m.id, { method: m.method, uri });
      const doc = uri && docs.get(uri);
      if (doc?.out && p.position)
        return toServer({ ...m, params: { ...p, position: doc.out.toGenerated(p.position) } });
    }
    toServer(m);
  };

  const decDiagnostic = (d: { line: number; column: number; code: string; message: string }) => {
    const at = { line: d.line - 1, character: d.column - 1 };
    return {
      range: { start: at, end: at },
      severity: 1,
      code: d.code,
      source: 'joinbud-decorators',
      message: d.message,
    };
  };

  // ---- tsgo → editor ----------------------------------------------------------------------
  const fromServer = (m: Message) => {
    if (m.method === 'textDocument/publishDiagnostics') {
      const doc = docs.get(m.params.uri);
      if (doc && doc.clientVersion === undefined && doc.out) return; // Not open in the editor.
      if (doc) {
        const diagnostics = (m.params.diagnostics as { range: Range }[]).map((d) => ({
          ...d,
          range: backRange(doc, d.range),
        }));
        for (const d of doc.out?.diagnostics ?? []) diagnostics.push(decDiagnostic(d) as never);
        return toClient({
          ...m,
          params: { uri: m.params.uri, version: doc.clientVersion, diagnostics },
        });
      }
      return toClient(m);
    }
    if (m.id !== undefined && !m.method) {
      const request = pending.get(m.id);
      pending.delete(m.id);
      if (request?.method === 'initialize' && m.result?.capabilities?.semanticTokensProvider?.full)
        // Deltas would refer to tail tokens the editor never saw; full results are trimmed below.
        m.result.capabilities.semanticTokensProvider.full = true;
      const doc = request?.uri ? docs.get(request.uri) : undefined;
      if (doc?.out && request?.method.startsWith('textDocument/semanticTokens') && m.result?.data) {
        const data: number[] = m.result.data;
        let line = 0;
        let keep = 0;
        for (; keep < data.length; keep += 5) {
          line += data[keep] as number;
          if (line >= doc.lines - 1) break;
        }
        return toClient({ ...m, result: { ...m.result, data: data.slice(0, keep) } });
      }
      if (doc?.out && request?.method === 'textDocument/diagnostic' && m.result?.kind === 'full') {
        // tsgo answers pull diagnostics; add the lowering's own JB-DEC problems.
        const result = mapResult(m.result, request.uri);
        for (const d of doc.out.diagnostics) result.items.push(decDiagnostic(d));
        return toClient({ ...m, result });
      }
      if (m.result && request) return toClient({ ...m, result: mapResult(m.result, request.uri) });
    }
    toClient(m);
  };

  input.on('data', reader(fromClient));
  input.on('end', () => server?.kill());
  return { stop: () => server?.kill() };
}
