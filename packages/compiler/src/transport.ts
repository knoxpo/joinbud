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
  timer: ReturnType<typeof setTimeout>;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export class Transport {
  readonly sessionId = randomUUID();
  private readonly child;
  private readonly pending = new Map<string, Pending>();
  private buffered = Buffer.alloc(0);
  private failure?: Error;
  readonly ready: Promise<void>;

  private readonly timeoutMs: number;
  private readonly onEnd: () => void;

  constructor(binary: string, timeoutMs: number, onEnd: () => void) {
    this.timeoutMs = timeoutMs;
    this.onEnd = onEnd;
    this.child = spawn(binary, ['--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.child.stdout.on('data', (chunk: Buffer) => this.read(chunk));
    this.child.on('error', (err) =>
      this.stop(
        new Error(
          `Cannot start native compiler (${binary}). Build it with cargo build -p joinbud-compiler. ${err.message}`,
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
    this.ready = this.send('hello', control, {})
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

  send(
    method: 'hello' | 'analyze',
    identity: Identity,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (this.failure) return Promise.reject(this.failure);
    const header = {
      protocol: 1,
      sessionId: this.sessionId,
      requestId: randomUUID(),
      method,
      ...identity,
    };
    const body = Buffer.from(JSON.stringify({ ...header, payload }));
    if (body.length > maxBytes)
      return Promise.reject(new Error('Compiler request exceeds frame limit'));
    const frame = Buffer.allocUnsafe(4 + body.length);
    frame.writeUInt32BE(body.length);
    body.copy(frame, 4);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.stop(new Error(`Compiler ${method} timed out`)),
        this.timeoutMs,
      );
      this.pending.set(header.requestId, {
        timer,
        reject,
        finish(reply) {
          if (!Object.entries(header).every(([key, value]) => reply[key] === value)) {
            throw new Error('Mismatched compiler response identity');
          }
          if (
            record(reply.error) &&
            typeof reply.error.message === 'string' &&
            reply.error.code === 'JB_PROTOCOL' &&
            !('result' in reply)
          ) {
            reject(new Error(reply.error.message));
          } else if (record(reply.result) && !('error' in reply)) {
            resolve(reply.result);
          } else {
            throw new Error('Malformed compiler response payload');
          }
        },
      });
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
