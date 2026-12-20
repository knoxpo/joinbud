import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { NativeDiagnostic } from './diagnostics.ts';

interface LanguageServerOptions {
  analyze(overlays: ReadonlyMap<string, string>): NativeDiagnostic[] | Promise<NativeDiagnostic[]>;
  input?: Readable;
  output?: Writable;
}

interface OpenDocument {
  path: string;
  text: string;
  version: number;
}

type OutgoingMessage =
  | { id: unknown; result: object | null }
  | { id: unknown; error: { code: number; message: string } }
  | { method: string; params: object };

const headerEnd = '\r\n\r\n';
const maxHeaderBytes = 8 * 1024;
const maxContentBytes = 16 * 1024 * 1024;

function contentLength(header: string): number {
  const lengths = header.split('\r\n').filter((line) => /^Content-Length:/i.test(line));
  const value = /^Content-Length:[ \t]*(\d+)[ \t]*$/i.exec(lengths[0])?.[1];
  const length = Number(value);
  if (lengths.length !== 1 || !value || length < 1 || length > maxContentBytes) {
    throw new Error('Invalid LSP Content-Length');
  }
  return length;
}

function canonicalPath(path: string): string {
  const absolute = resolve(path);
  try {
    return realpathSync(absolute);
  } catch {
    // A new editor document may not exist on disk yet.
    return absolute;
  }
}

function diagnostic({
  line,
  column,
  endLine,
  endColumn,
  code,
  message,
  severity,
}: NativeDiagnostic) {
  return {
    range: {
      start: { line: line - 1, character: column - 1 },
      end: { line: (endLine ?? line) - 1, character: (endColumn ?? column + 1) - 1 },
    },
    severity: severity === 'warning' ? 2 : 1,
    code,
    source: 'joinbud-native',
    message,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Serve full document synchronization and publish diagnostics from the CLI analyzer. */
export function runLanguageServer({
  analyze,
  input = process.stdin,
  output = process.stdout,
}: LanguageServerOptions): Promise<number> {
  return new Promise((resolveExit, rejectExit) => {
    const documents = new Map<string, OpenDocument>();
    // URIs of unopened files that currently show diagnostics, cleared once they pass.
    let unopened = new Set<string>();
    let buffer = Buffer.alloc(0);
    let length: number | null = null;
    let initialized = false;
    let shutdown = false;
    let finished = false;
    let analysisRunning = false;
    let revision = 0;

    function send(message: OutgoingMessage) {
      const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }));
      const header = Buffer.from(`Content-Length: ${body.length}${headerEnd}`);
      output.write(Buffer.concat([header, body]));
    }

    function error(id: unknown, code: number, message: string) {
      send({ id, error: { code, message } });
    }

    function publish(
      uri: string,
      version: number | undefined,
      diagnostics: ReturnType<typeof diagnostic>[],
    ) {
      send({ method: 'textDocument/publishDiagnostics', params: { uri, version, diagnostics } });
    }

    async function analyzeDocuments() {
      while (!finished && !shutdown && documents.size > 0) {
        const started = revision;
        const snapshot = [...documents.entries()];
        const overlays = new Map<string, string>(
          snapshot.map(([, { path, text }]) => [path, text]),
        );
        try {
          const results = await analyze(overlays);
          if (finished || shutdown) break;
          if (started !== revision) continue;
          const byPath = new Map<string, ReturnType<typeof diagnostic>[]>();
          for (const item of results) {
            const path = canonicalPath(item.file);
            const items = byPath.get(path) ?? [];
            items.push(diagnostic(item));
            byPath.set(path, items);
          }
          for (const [uri, document] of snapshot) {
            if (started !== revision || finished || shutdown) break;
            publish(uri, document.version, byPath.get(document.path) ?? []);
          }
          if (started === revision && !finished && !shutdown) {
            const open = new Set(snapshot.map(([, document]) => document.path));
            const reported = new Set<string>();
            for (const [path, items] of byPath) {
              if (open.has(path)) continue;
              const uri = pathToFileURL(path).href;
              reported.add(uri);
              publish(uri, undefined, items);
            }
            for (const uri of unopened) {
              if (!reported.has(uri) && !documents.has(uri)) publish(uri, undefined, []);
            }
            unopened = reported;
          }
        } catch (cause) {
          if (finished || shutdown) break;
          if (started !== revision) continue;
          send({ method: 'window/logMessage', params: { type: 1, message: String(cause) } });
        }
        if (started === revision) break;
      }
      analysisRunning = false;
    }

    function scheduleAnalysis() {
      revision += 1;
      if (analysisRunning || documents.size === 0) return;
      analysisRunning = true;
      queueMicrotask(() => analyzeDocuments().catch(fail));
    }

    function changeDocument(method: string, params: unknown) {
      if (!isRecord(params) || !isRecord(params.textDocument)) return;
      const { uri, version, text } = params.textDocument;
      if (typeof uri !== 'string') return;
      const old = documents.get(uri);

      switch (method) {
        case 'textDocument/didOpen': {
          if (
            old ||
            typeof text !== 'string' ||
            typeof version !== 'number' ||
            !Number.isInteger(version)
          )
            return;
          let path: string;
          try {
            path = canonicalPath(fileURLToPath(uri));
          } catch {
            // Ignore virtual documents, which do not correspond to project paths.
            return;
          }
          documents.set(uri, { path, text, version });
          break;
        }
        case 'textDocument/didChange': {
          const changes = params.contentChanges;
          const change: unknown = Array.isArray(changes) ? changes.at(-1) : undefined;
          if (
            !old ||
            typeof version !== 'number' ||
            !Number.isInteger(version) ||
            version <= old.version ||
            !isRecord(change) ||
            typeof change.text !== 'string' ||
            change.range !== undefined
          ) {
            return;
          }
          documents.set(uri, { ...old, text: change.text, version });
          break;
        }
        case 'textDocument/didSave': {
          if (!old) return;
          if (typeof params.text === 'string') {
            documents.set(uri, { ...old, text: params.text });
          }
          break;
        }
        case 'textDocument/didClose': {
          if (!documents.delete(uri)) return;
          publish(uri, undefined, []);
          break;
        }
        default:
          return;
      }
      scheduleAnalysis();
    }

    function handle(message: unknown) {
      if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
        error(null, -32600, 'Invalid Request');
        return;
      }
      const { id, method, params } = message;
      const request = Object.hasOwn(message, 'id');
      if (!request) {
        if (method === 'exit') finish(shutdown ? 0 : 1);
        else if (initialized && !shutdown) changeDocument(method, params);
        return;
      }
      if (shutdown) {
        error(id, -32600, 'Server has shut down');
      } else if (method === 'initialize' && !initialized) {
        initialized = true;
        send({
          id,
          result: {
            capabilities: {
              positionEncoding: 'utf-16',
              textDocumentSync: { openClose: true, change: 1, save: { includeText: true } },
            },
            serverInfo: { name: 'JoinBud Native' },
          },
        });
      } else if (!initialized) {
        error(id, -32002, 'Server is not initialized');
      } else if (method === 'shutdown') {
        shutdown = true;
        send({ id, result: null });
      } else {
        error(id, -32601, `Method not found: ${method}`);
      }
    }

    function onData(chunk: string | Buffer) {
      try {
        buffer = Buffer.concat([buffer, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
        while (!finished) {
          if (length === null) {
            const end = buffer.indexOf(headerEnd);
            if ((end === -1 ? buffer.length : end) > maxHeaderBytes) {
              throw new Error('LSP header is too large');
            }
            if (end === -1) return;
            length = contentLength(buffer.toString('ascii', 0, end));
            buffer = buffer.subarray(end + headerEnd.length);
          }
          if (buffer.length < length) return;
          const body = buffer.toString('utf8', 0, length);
          buffer = buffer.subarray(length);
          length = null;
          let message: unknown;
          try {
            message = JSON.parse(body);
          } catch {
            error(null, -32700, 'Parse error');
            continue;
          }
          handle(message);
        }
      } catch (cause) {
        fail(cause);
      }
    }

    function cleanup() {
      finished = true;
      input.off('data', onData);
      input.off('end', onEnd);
      input.off('error', fail);
      output.off('error', fail);
      input.pause();
    }

    function finish(exitCode: number) {
      cleanup();
      resolveExit(exitCode);
    }

    function fail(cause: unknown) {
      cleanup();
      rejectExit(cause);
    }

    function onEnd() {
      if (buffer.length > 0 || length !== null) fail(new Error('Truncated LSP message'));
      else finish(0);
    }

    input.on('data', onData);
    input.once('end', onEnd);
    input.once('error', fail);
    output.once('error', fail);
  });
}
