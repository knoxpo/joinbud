import { Console } from 'node:console';
import { createInterface } from 'node:readline';
import type { NativeRegistry } from '@joinbud/native-api';

const protocol = 1;
const maxResponseBytes = 128 * 1024;
const maxInFlight = 32;

interface Call {
  protocol: typeof protocol;
  kind: 'call';
  id: string;
  routeId: string;
  input: unknown;
  authorization: string | null;
  timeoutMs: number;
}

interface Cancel {
  protocol: typeof protocol;
  kind: 'cancel';
  id: string;
}

function isRegistry(value: unknown): value is NativeRegistry {
  return (
    value !== null &&
    typeof value === 'object' &&
    'dispatch' in value &&
    typeof value.dispatch === 'function'
  );
}

function isFrame(value: unknown): value is Call | Cancel {
  if (value === null || typeof value !== 'object') return false;
  const frame = value as Record<string, unknown>;
  if (frame.protocol !== protocol || typeof frame.id !== 'string' || !/^\d{1,20}$/.test(frame.id)) {
    return false;
  }
  if (frame.kind === 'cancel') return true;
  return (
    frame.kind === 'call' &&
    typeof frame.routeId === 'string' &&
    Object.hasOwn(frame, 'input') &&
    (frame.authorization === null || typeof frame.authorization === 'string') &&
    typeof frame.timeoutMs === 'number' &&
    Number.isSafeInteger(frame.timeoutMs) &&
    frame.timeoutMs >= 1 &&
    frame.timeoutMs <= 120_000
  );
}

function writeResult(id: string, result: unknown) {
  const frame = { protocol, kind: 'result', id };
  try {
    const line = JSON.stringify({ ...frame, result });
    if (Buffer.byteLength(line) < maxResponseBytes) {
      process.stdout.write(`${line}\n`);
      return;
    }
  } catch {
    // Serialization errors are intentionally shortened at the transport boundary.
  }
  process.stdout.write(
    `${JSON.stringify({
      ...frame,
      result: {
        ok: false,
        error: { code: 'INTERNAL', message: 'Handler result could not be encoded' },
      },
    })}\n`,
  );
}

export function configureLogs() {
  Reflect.set(
    globalThis,
    'console',
    new Console({ stdout: process.stderr, stderr: process.stderr }),
  );
}

export async function run(registry: unknown) {
  if (!isRegistry(registry)) throw new Error('The entry must default-export a Native API registry');
  const api = registry;
  const pending = new Map<string, AbortController>();
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });

  async function respond(frame: Call, controller: AbortController) {
    try {
      const result = await api.dispatch({
        routeId: frame.routeId,
        input: frame.input,
        authorization: frame.authorization ?? undefined,
        transport: 'http',
        requestId: frame.id,
        signal: controller.signal,
        timeoutMs: frame.timeoutMs,
      });
      if (!controller.signal.aborted) writeResult(frame.id, result);
    } catch {
      if (!controller.signal.aborted) {
        writeResult(frame.id, {
          ok: false,
          error: { code: 'INTERNAL', message: 'Handler dispatch failed' },
        });
      }
    } finally {
      pending.delete(frame.id);
    }
  }

  process.stdout.write(`${JSON.stringify({ protocol, kind: 'ready' })}\n`);
  try {
    for await (const line of input) {
      const frame: unknown = JSON.parse(line);
      if (!isFrame(frame)) throw new Error('Invalid handler protocol frame');
      if (frame.kind === 'cancel') {
        pending.get(frame.id)?.abort();
        continue;
      }
      if (pending.has(frame.id)) throw new Error('Duplicate handler request ID');
      if (pending.size >= maxInFlight) {
        writeResult(frame.id, {
          ok: false,
          error: { code: 'UNAVAILABLE', message: 'Handler worker is at capacity' },
        });
        continue;
      }
      const controller = new AbortController();
      pending.set(frame.id, controller);
      void respond(frame, controller);
    }
  } finally {
    input.close();
    for (const controller of pending.values()) controller.abort();
  }
}
