import { type ChildProcess, spawn } from 'node:child_process';
import {
  type ComputeCallOptions,
  ComputeError,
  type ComputeTransport,
  provideComputeTransport,
} from './index.js';

/** Limits for a native compute process. */
export interface ComputeProcessOptions {
  /** How many times the process may be restarted after a crash within `restartWindowMs`. Default 5. */
  maxRestarts?: number;
  /** Window for `maxRestarts`, in milliseconds. Default 60,000. */
  restartWindowMs?: number;
}

/** A native compute process and its lifecycle. */
export interface ComputeProcess {
  /** Sends one call to the process. Pass it to `provideComputeTransport`. */
  transport: ComputeTransport;
  /** How many times the process was started again after it exited unexpectedly. */
  restarts(): number;
  /** Stops the process. Calls still waiting are rejected with `CANCELLED`. */
  close(): void;
}

// Every reply frame starts with these bytes ("JBR1"), then a u32 length.
const MAGIC = 0x3152424a;

interface Job {
  unqueue?: () => void;
  exportId: string;
  input: Uint8Array;
  options?: ComputeCallOptions;
  resolve(reply: Uint8Array): void;
  reject(error: ComputeError): void;
}

/**
 * Run compute functions in a native executable built from a process entry, one call at a
 * time over its standard input and output. The process starts on the first call. If it exits,
 * the call it was running is rejected with `MODULE_TRAP` and the next call starts a new one,
 * until it has crashed more often than the limits allow; then calls are refused with
 * `BACKEND_UNAVAILABLE`. Aborting a running call stops the process.
 * @param binary - Path to the executable.
 * @param options - Restart limits.
 * @returns The transport and controls for the process.
 */
export function createComputeProcess(
  binary: string,
  options: ComputeProcessOptions = {},
): ComputeProcess {
  const maxRestarts = options.maxRestarts ?? 5;
  const windowMs = options.restartWindowMs ?? 60_000;
  const waiting: Job[] = [];
  const crashes: number[] = [];
  let child: ChildProcess | undefined;
  let running: Job | undefined;
  let restarted = 0;
  let closed = false;
  // Set while this side stops the process on purpose, so the exit is not counted as a crash.
  let stopping: 'CANCELLED' | 'TIMEOUT' | undefined;
  let clearTimers = () => {};

  function start() {
    const process = spawn(binary, [], { stdio: ['pipe', 'pipe', 'inherit'] });
    // Output belongs to the process that wrote it. A process that was stopped can still
    // have bytes in its pipe; they must never be read as the reply to a later call, which
    // on a server would hand one request another request's result.
    let buffered = Buffer.alloc(0);
    let pieces: Buffer[] = [];
    let pending = 0;
    let stray = false;
    process.stdout?.on('data', (chunk: Buffer) => {
      if (child !== process) return;
      // Joined only once a whole reply is here, so a large reply is not copied per chunk.
      pieces.push(chunk);
      pending += chunk.length;
      if (buffered.length >= 8 && buffered.length + pending < 8 + buffered.readUInt32LE(4)) return;
      buffered = Buffer.concat([buffered, ...pieces]);
      pieces = [];
      pending = 0;
      while (buffered.length >= 4) {
        // Anything else on standard output (a `println!` in a compute function, say) is
        // not a frame and leaves the stream unreadable. Stop the process and say why.
        if (buffered.readUInt32LE() !== MAGIC) {
          stray = true;
          process.stdout?.removeAllListeners('data');
          process.kill('SIGKILL');
          return;
        }
        if (buffered.length < 8 || buffered.length < 8 + buffered.readUInt32LE(4)) return;
        const length = buffered.readUInt32LE(4);
        const reply = new Uint8Array(buffered.subarray(8, 8 + length));
        buffered = buffered.subarray(8 + length);
        const job = running;
        running = undefined;
        clearTimers();
        job?.resolve(reply);
        next();
      }
    });
    process.stdin?.on('error', () => {});
    const ended = (detail: string) => {
      if (child !== process) return;
      child = undefined;
      process.stdout?.removeAllListeners('data');
      process.stdout?.destroy();
      const job = running;
      running = undefined;
      clearTimers();
      const reason = stopping;
      stopping = undefined;
      if (job) {
        if (reason === 'TIMEOUT')
          job.reject(
            new ComputeError(
              'TIMEOUT',
              job.exportId,
              'The compute call exceeded its time limit and was stopped',
            ),
          );
        else if (reason)
          job.reject(new ComputeError('CANCELLED', job.exportId, 'The compute call was cancelled'));
        else
          job.reject(
            new ComputeError(
              'MODULE_TRAP',
              job.exportId,
              stray
                ? 'The compute process wrote to standard output, which carries its replies. Log with eprintln! instead. The process was stopped.'
                : `The compute process exited (${detail})`,
            ),
          );
      }
      if (!reason && !closed) crashes.push(Date.now());
      next();
    };
    process.once('exit', (code, signal) => ended(String(signal ?? code)));
    process.once('error', (error) => ended(error.message));
    return process;
  }

  // Stop the process on purpose. Its output is cut off first, so a reply that was already on
  // its way cannot settle the stopped call or, worse, the call that follows it.
  function halt(reason: 'CANCELLED' | 'TIMEOUT') {
    stopping = reason;
    child?.stdout?.removeAllListeners('data');
    child?.kill('SIGKILL');
  }

  function next() {
    if (running || closed) return;
    const job = waiting.shift();
    if (!job) return;
    job.unqueue?.();
    if (!child) {
      const now = Date.now();
      while (crashes.length && now - crashes[0] > windowMs) crashes.shift();
      if (crashes.length > maxRestarts) {
        job.reject(
          new ComputeError(
            'BACKEND_UNAVAILABLE',
            job.exportId,
            'The compute process keeps exiting and was not restarted',
          ),
        );
        next();
        return;
      }
      if (crashes.length) restarted++;
      child = start();
    }
    running = job;
    const { signal, timeoutMs } = job.options ?? {};
    const stop = (reason: 'CANCELLED' | 'TIMEOUT') => halt(reason);
    const onAbort = () => stop('CANCELLED');
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer =
      timeoutMs === undefined ? undefined : setTimeout(() => stop('TIMEOUT'), timeoutMs);
    clearTimers = () => {
      signal?.removeEventListener('abort', onAbort);
      clearTimeout(timer);
      clearTimers = () => {};
    };
    const id = Buffer.from(job.exportId);
    const header = Buffer.alloc(6);
    header.writeUInt32LE(2 + id.length + job.input.length, 0);
    header.writeUInt16LE(id.length, 4);
    child.stdin?.write(Buffer.concat([header, id, job.input]));
  }

  return {
    transport: (exportId, input, callOptions) =>
      new Promise<Uint8Array>((resolve, reject) => {
        const cancelled = () =>
          new ComputeError('CANCELLED', exportId, 'The compute call was cancelled');
        if (closed) return reject(cancelled());
        // Bounded like the worker queue, so a stalled process cannot hold unlimited requests.
        if (waiting.length >= 256)
          return reject(
            new ComputeError('BACKEND_UNAVAILABLE', exportId, 'Too many compute calls are waiting'),
          );
        const job: Job = { exportId, input, options: callOptions, resolve, reject };
        waiting.push(job);
        // A call cancelled while it waits is never sent.
        const onAbort = () => {
          const at = waiting.indexOf(job);
          if (at >= 0) {
            waiting.splice(at, 1);
            reject(cancelled());
          }
        };
        callOptions?.signal?.addEventListener('abort', onAbort, { once: true });
        job.unqueue = () => callOptions?.signal?.removeEventListener('abort', onAbort);
        next();
      }),
    restarts: () => restarted,
    close() {
      closed = true;
      for (const job of waiting.splice(0))
        job.reject(new ComputeError('CANCELLED', job.exportId, 'The compute process was closed'));
      halt('CANCELLED');
    },
  };
}

/**
 * Start using a native compute process for every compute call in this server process.
 * @param binary - Path to the executable.
 * @param options - Restart limits.
 * @returns Controls for the process; call `close()` on shutdown.
 */
export function provideComputeProcess(
  binary: string,
  options?: ComputeProcessOptions,
): ComputeProcess {
  const process = createComputeProcess(binary, options);
  provideComputeTransport(process.transport);
  return process;
}
