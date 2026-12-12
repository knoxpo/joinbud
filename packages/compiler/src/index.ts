import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { digest, prepareRequest, Transport } from './transport.ts';

/** Runtime target that owns an independent revision stream for a source. */
export type CompilerEnvironment = 'client' | 'ssr' | 'rsc';

/** A source snapshot belonging to one active build. */
export interface CompilerInput {
  /** Stable logical module identifier used to track edits within the target. */
  sourceId: string;
  /** Runtime for which the module is being analyzed. */
  environment: CompilerEnvironment;
  /** Nonnegative integer increasing when this module's contents change. */
  sourceRevision: number;
  /** Opaque token returned by the most recent beginBuild call. */
  buildGeneration: string;
  /** Complete source text encoded as UTF-8 across the native boundary. */
  source: string;
}

/** Measurements returned by the iteration 1.0 native analyzer. */
export interface SourceMetrics {
  /** Number of bytes occupied by the source after UTF-8 encoding. */
  utf8Bytes: number;
  /** Line count including a final unterminated line, excluding a trailing empty line. */
  lines: number;
  /** Native session that served this snapshot, renewed when the process restarts. */
  sessionId: string;
}

/** Native compiler process and resource limits for a single host. */
export interface CompilerOptions {
  /** Path to a built joinbud-compiler; defaults to the workspace debug build. */
  binary?: string;
  /** Deadline in milliseconds for each protocol operation, including the handshake. */
  timeoutMs?: number;
  /** Maximum number of source analyses admitted concurrently. */
  maxPending?: number;
}

/** Owns one lazy native compiler process and a single current build generation. */
export interface CompilerHost {
  /**
   * Start a build, superseding outstanding work from earlier builds.
   * @returns The generation token required by analyze.
   */
  beginBuild(): string;
  /**
   * Measure a source using the persistent native analyzer.
   * @param input - Current build, source revision and complete module contents.
   * @returns Metrics for this snapshot after checking request and session identity.
   */
  analyze(input: CompilerInput): Promise<SourceMetrics>;
  /** Terminate the process and reject any pending work. Idempotent. */
  close(): void;
}

const defaultBinary = fileURLToPath(
  new URL(
    `../../../target/debug/joinbud-compiler${process.platform === 'win32' ? '.exe' : ''}`,
    import.meta.url,
  ),
);
const optionsHash = digest('{}');

/**
 * Create a compiler host. The first admitted analysis launches the executable.
 * @param options - Native executable path, deadline and concurrency limits.
 * @returns A build owner that must be closed when its workspace is disposed.
 */
export function createCompilerHost(options: CompilerOptions = {}): CompilerHost {
  const binary = options.binary ?? defaultBinary;
  const timeoutMs = options.timeoutMs ?? 5000;
  const maxPending = options.maxPending ?? 32;
  for (const limit of [timeoutMs, maxPending]) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 2_147_483_647)
      throw new Error('Invalid compiler resource limit');
  }

  let generation = '';
  let active: Transport | undefined;
  let closed = false;
  let pending = 0;
  const revisions = new Map<string, { revision: number; hash: string }>();
  return {
    beginBuild() {
      if (closed) throw new Error('Compiler host is closed');
      generation = randomUUID();
      revisions.clear();
      return generation;
    },
    async analyze({ sourceId, environment, sourceRevision, buildGeneration, source }) {
      if (closed) throw new Error('Compiler host is closed');
      if (!generation || generation !== buildGeneration)
        throw new Error('Obsolete build generation');
      if (
        typeof sourceId !== 'string' ||
        !sourceId ||
        /[\uD800-\uDFFF]/u.test(sourceId) ||
        !['client', 'ssr', 'rsc'].includes(environment) ||
        Buffer.byteLength(sourceId) > 4096 ||
        !Number.isSafeInteger(sourceRevision) ||
        sourceRevision < 0
      ) {
        throw new Error('Invalid compiler source identity');
      }
      if (typeof source !== 'string' || source.length > 1_048_576)
        throw new Error('Compiler source exceeds frame limit');
      if (/[\uD800-\uDFFF]/u.test(source))
        throw new Error('Compiler source requires valid Unicode');
      if (pending >= maxPending) throw new Error('Compiler concurrency limit reached');
      const key = JSON.stringify([sourceId, environment]);
      const contentHash = digest(source);
      const previous = revisions.get(key);
      if (
        previous &&
        (sourceRevision < previous.revision ||
          (sourceRevision === previous.revision && contentHash !== previous.hash))
      ) {
        throw new Error('Obsolete or conflicting source revision');
      }
      const sessionId = active?.sessionId ?? randomUUID();
      const request = prepareRequest(
        sessionId,
        'analyze',
        { sourceId, environment, sourceRevision, buildGeneration, contentHash, optionsHash },
        { source },
      );
      if (!active) {
        const transport = new Transport(binary, timeoutMs, sessionId, () => {
          if (active === transport) active = undefined;
        });
        active = transport;
      }
      const transport = active;
      revisions.set(key, { revision: sourceRevision, hash: contentHash });
      pending++;
      try {
        await transport.ready;
        const result = await transport.send(request);
        if (generation !== buildGeneration || revisions.get(key)?.revision !== sourceRevision)
          throw new Error('Obsolete compiler response');
        const { utf8Bytes, lines } = result;
        if (
          typeof utf8Bytes !== 'number' ||
          !Number.isSafeInteger(utf8Bytes) ||
          utf8Bytes < 0 ||
          typeof lines !== 'number' ||
          !Number.isSafeInteger(lines) ||
          lines < 0
        ) {
          const error = new Error('Malformed compiler measurements');
          transport.stop(error);
          throw error;
        }
        return { utf8Bytes, lines, sessionId: transport.sessionId };
      } finally {
        pending--;
      }
    },
    close() {
      closed = true;
      revisions.clear();
      active?.stop(new Error('Compiler host is closed'));
    },
  };
}
