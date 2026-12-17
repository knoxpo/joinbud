import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import type { CompilerEnvironment } from './index.ts';

const maxBytes = 1_048_576;
const emptyHash = digest('');

export function digest(source: string): string {
  return createHash('sha256').update(source).digest('hex');
}

interface Identity {
  sourceId: string;
  environment: CompilerEnvironment;
  sourceRevision: number;
  buildGeneration: string;
  contentHash: string;
  optionsHash: string;
}

interface Pending {
  finish(reply: Record<string, unknown>): void;
  reject(error: Error): void;
  timer?: ReturnType<typeof setTimeout>;
  method: string;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Encode once before admission. Escapes and the complete UTF-8 envelope count toward the limit. */
export function prepareRequest(
  sessionId: string,
  method: 'hello' | 'analyze' | 'generateRoutes' | 'transform' | 'computeDiscover' | 'computeEntry',
  identity: Identity,
  payload: Record<string, unknown>,
) {
  const header = {
    protocol: 1,
    sessionId,
    requestId: randomUUID(),
    method,
    ...identity,
  };
  const body = Buffer.from(JSON.stringify({ ...header, payload }));
  if (body.length > maxBytes) throw new Error('Compiler request exceeds frame limit');
  const frame = Buffer.allocUnsafe(4 + body.length);
  frame.writeUInt32BE(body.length);
  body.copy(frame, 4);
  return { header, frame };
}

export class Transport {
  readonly sessionId: string;
  private readonly child;
  private readonly pending = new Map<string, Pending>();
  private buffered = Buffer.alloc(0);
  private failure?: Error;
  readonly ready: Promise<void>;

  private readonly timeoutMs: number;
  private readonly onEnd: () => void;

  constructor(binary: string, timeoutMs: number, sessionId: string, onEnd: () => void) {
    this.sessionId = sessionId;
    this.timeoutMs = timeoutMs;
    this.onEnd = onEnd;
    this.child = spawn(binary, ['--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.child.stdout.on('data', (chunk: Buffer) => this.read(chunk));
    this.child.on('error', (err) =>
      this.stop(
        new Error(
          `Cannot start native compiler (${binary}). Run through the joinbud CLI, set JOINBUD_COMPILER, or build it with cargo build -p joinbud-compiler. ${err.message}`,
        ),
      ),
    );
    this.child.stdin.on('error', (err) => this.stop(err));
    this.child.once('exit', (code, signal) =>
      this.stop(new Error(`Native compiler exited (${signal ?? code})`)),
    );
    const control = {
      sourceId: '@session',
      environment: 'client' as const,
      buildGeneration: this.sessionId,
      sourceRevision: 0,
      contentHash: emptyHash,
      optionsHash: emptyHash,
    };
    this.ready = this.send(prepareRequest(sessionId, 'hello', control, {}))
      .then((result) => {
        if (result.maxFrameBytes !== maxBytes) {
          throw new Error('Incompatible compiler handshake');
        }
      })
      .catch((error: Error) => {
        this.stop(error);
        throw error;
      });
  }

  // The native process answers one request at a time, in order. Only the request it is
  // working on runs against the deadline; time spent queued behind others does not count.
  private arm() {
    const [oldest] = this.pending.values();
    if (!oldest || oldest.timer) return;
    oldest.timer = setTimeout(
      () => this.stop(new Error(`Compiler ${oldest.method} timed out`)),
      this.timeoutMs,
    );
  }

  send({ header, frame }: ReturnType<typeof prepareRequest>): Promise<Record<string, unknown>> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.pending.set(header.requestId, {
        method: header.method,
        reject,
        finish(reply) {
          if (!Object.entries(header).every(([key, value]) => reply[key] === value)) {
            throw new Error('Mismatched compiler response identity');
          }
          if (
            record(reply.error) &&
            typeof reply.error.message === 'string' &&
            ['JB_PROTOCOL', 'JB_ROUTE_GENERATE', 'JB_TRANSFORM', 'JB_COMPUTE'].includes(
              String(reply.error.code),
            ) &&
            !('result' in reply)
          ) {
            reject(Object.assign(new Error(reply.error.message), { code: reply.error.code }));
          } else if (record(reply.result) && !('error' in reply)) {
            resolve(reply.result);
          } else {
            throw new Error('Malformed compiler response payload');
          }
        },
      });
      this.arm();
      this.child.stdin.write(frame, (error) => {
        if (error) this.stop(error);
      });
    });
  }

  private read(chunk: Buffer) {
    if (this.failure) return;
    this.buffered = Buffer.concat([this.buffered, chunk]);
    try {
      while (this.buffered.length >= 4) {
        const length = this.buffered.readUInt32BE();
        if (length === 0 || length > maxBytes) throw new Error('Invalid compiler frame length');
        if (this.buffered.length < 4 + length) return;
        const json = new TextDecoder('utf-8', { fatal: true }).decode(
          this.buffered.subarray(4, 4 + length),
        );
        this.buffered = this.buffered.subarray(4 + length);
        const reply: unknown = JSON.parse(json);
        if (!record(reply) || typeof reply.requestId !== 'string')
          throw new Error('Malformed compiler response');
        const pending = this.pending.get(reply.requestId);
        if (!pending) throw new Error('Unknown compiler request ID');
        pending.finish(reply);
        clearTimeout(pending.timer);
        this.pending.delete(reply.requestId);
        this.arm();
      }
    } catch (error) {
      this.stop(error instanceof Error ? error : new Error('Invalid compiler frame'));
    }
  }

  stop(error: Error) {
    if (this.failure) return;
    this.failure = error;
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
    this.child.stdin.destroy();
    this.child.kill('SIGKILL');
    this.onEnd();
  }
}
