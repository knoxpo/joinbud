import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { digest, prepareRequest, Transport } from './transport.ts';

export * from './aot.ts';
export * from './compute.ts';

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
  /**
   * Transform only: exported services of this module that the build proved closed, each with
   * the members other modules read from it. Unlisted members nothing reaches are pruned.
   */
  closed?: Readonly<Record<string, readonly string[]>>;
}
/** What a module does with one binding it imports by name. */
export interface ImportUse {
  /** The import specifier as written. */
  source: string;
  /** The imported name, or `*` for a namespace import or `export *`. */
  name: string;
  /** The members read from injected instances, when that is all the module does with it. */
  members?: readonly string[];
  /** True when the binding is used in any other way. */
  escape?: boolean;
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

/** A non-overlapping replacement in the original UTF-8 source snapshot. */
export interface SourceEdit {
  /** Inclusive start byte, or insertion point for a zero-length edit. */
  start: number;
  /** Exclusive end byte. */
  end: number;
  /** Replacement text to map into the original source. */
  text: string;
}
/** Why a descriptor can be marked pure or must retain its runtime semantics. */
export interface ProviderDecision {
  /** Package-relative module and local declaration name. */
  key: string;
  /** A proven inert descriptor allocation may be annotated for the host bundler. */
  action: 'pure-descriptor' | 'prune-member' | 'retain';
  /** Proven usage or observable condition behind this decision. */
  reason: string;
}
/** Binding-aware native edits and descriptor decisions for one source revision. */
export interface CompilerTransform {
  /** Whether this exact source, environment and build reused native transform results. */
  cached: boolean;
  /** Original-source edits in byte coordinates. */
  edits: readonly SourceEdit[];
  /** Static descriptor decisions; final bundle inclusion belongs to the host bundler. */
  providers: readonly ProviderDecision[];
  /** Uses of named imports, for the whole-program proof behind member pruning. */
  uses: readonly ImportUse[];
  /** Exported services declared here whose members that proof could prune. */
  services: readonly string[];
  /**
   * Edits that wrap constant form shapes in `formPlan` (ADR-23). Apply them together with
   * `edits` only when the forms AOT area is on; without them the module is the JIT form.
   */
  formPlans: readonly SourceEdit[];
  /** One forms AOT report unit per `group` or `variant` call in this module. */
  forms: readonly { unit: string; mode: 'aot' | 'jit'; reason: string | null }[];
}
/** Successful publication of a saved route generation. */
export interface RouteGeneration {
  /** SHA-256 identity of the compiler format and saved input graph. */
  revision: string;
  /** Package-relative files and directories to watch for regeneration. */
  watch: readonly string[];
  /** Route IDs in the generated `routeTable` (ADR-23). */
  routes: readonly string[];
}

/**
 * A value type in a compute contract, as the native compiler describes it. `kind` is one of
 * `bool`, `string`, `int`, `bigInt`, `float`, `bytes`, `option`, `list`, `buffer` or `record`.
 */
export interface ComputeValueType {
  /** Which kind of value this is. */
  kind: string;
  /** Rust type name of a number, or of a buffer's elements, such as `u32`. */
  rust?: string;
  /** Element of a list, or the present value of an option. */
  of?: ComputeValueType;
  /** Name of a record, found in the interface's `types`. */
  name?: string;
}

/** A parameter of an export, or a field of a struct or enum variant. */
export interface ComputeField {
  /** Name in TypeScript. A positional field of an enum variant is its index. */
  name: string;
  /** Its type. */
  type: ComputeValueType;
  /** Longest accepted length, from `#[compute(max = N)]` in the Rust source. */
  max?: number;
  /** A parameter written `&[T]` in Rust: a list on the wire, read in place. */
  borrowed?: boolean;
}

/** One Rust function a compute crate offers for binding. */
export interface ComputeExport {
  /** Stable identity, `<module>#<rust path>`. It names the binding in every artifact. */
  id: string;
  /** Name of the generated TypeScript function. */
  name: string;
  /** Documentation from the Rust source. */
  docs: string;
  /** Parameters in order. */
  params: readonly ComputeField[];
  /** Value the function returns on success. */
  result: ComputeValueType;
  /** Error value of a Rust `Result`, or null when the function cannot fail. */
  error: ComputeValueType | null;
}

/** The compute contract read from one Rust crate. */
export interface ComputeInterface {
  /** Version of this description and of the wrapper calling convention. */
  abi: number;
  /** Logical module name, as in `virtual:joinbud/compute/<module>`. */
  module: string;
  /** Functions marked `#[export]` with supported signatures, sorted by id. */
  exports: readonly ComputeExport[];
  /**
   * Structs and enums the exports mention. A struct has `fields` in wire order; an enum has
   * `variants` in wire order, each with its own fields.
   */
  types: readonly {
    name: string;
    fields: readonly ComputeField[];
    variants?: readonly {
      name: string;
      fields: readonly ComputeField[];
    }[];
  }[];
  /** TypeScript declarations for the module, documented from the Rust source. */
  declarations: string;
  /** Annotated items that cannot be bound, each with the reason. */
  diagnostics: readonly { file: string; item: string; message: string }[];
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
  /**
   * Derive binding-aware source changes and provider retention decisions.
   * @param input - Exact source revision and build environment.
   * @returns Non-overlapping native edits and explanations for the observed providers.
   */
  transform(input: CompilerInput): Promise<CompilerTransform>;
  /**
   * Publish the saved route model configured by the application through its native compiler.
   * @param root - Absolute application directory containing joinbud.routes.json.
   * @param buildGeneration - Current generation from beginBuild.
   * @returns The saved contract revision and inputs.
   */
  generateRoutes(root: string, buildGeneration: string): Promise<RouteGeneration>;
  /**
   * Read the compute contract of a Rust crate from its source. Nothing is compiled.
   * @param root - Absolute directory of the crate.
   * @param buildGeneration - Current generation from beginBuild.
   * @returns Eligible exports and the reasons other annotated items were rejected.
   */
  discoverCompute(root: string, buildGeneration: string): Promise<ComputeInterface>;
  /**
   * Generate the Rust entry point that exports exactly the given bindings.
   * @param roots - Absolute directory of each crate linked into the one artifact.
   * @param live - Export ids retained by the application build.
   * @param buildGeneration - Current generation from beginBuild.
   * @param kind - `wasm` for a WebAssembly module (the default), `process` for a native
   * executable that serves calls over standard input and output.
   * @returns The application's link target as a crate: Rust `source` and Cargo `manifest`.
   * Hand it to `buildComputeEntry`. Reading the crates' dependencies runs `cargo metadata`.
   */
  computeEntry(
    roots: readonly string[],
    live: readonly string[],
    buildGeneration: string,
    kind?: 'wasm' | 'process',
  ): Promise<{ source: string; manifest: string }>;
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
  const binary = options.binary ?? process.env.JOINBUD_COMPILER ?? defaultBinary;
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
  // Compute requests are not tied to one source file, so each takes the next revision.
  let computeRevision = 0;
  async function execute(
    method: 'analyze' | 'generateRoutes' | 'transform' | 'computeDiscover' | 'computeEntry',
    {
      sourceId,
      environment,
      sourceRevision,
      buildGeneration,
      source,
      closed: proven,
    }: CompilerInput,
  ) {
    if (closed) throw new Error('Compiler host is closed');
    if (!generation || generation !== buildGeneration) throw new Error('Obsolete build generation');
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
    if (/[\uD800-\uDFFF]/u.test(source)) throw new Error('Compiler source requires valid Unicode');
    if (pending >= maxPending) throw new Error('Compiler concurrency limit reached');
    const key = JSON.stringify([method, sourceId, environment]);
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
      method,
      { sourceId, environment, sourceRevision, buildGeneration, contentHash, optionsHash },
      proven && method === 'transform' ? { source, closed: proven } : { source },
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
      return { result, transport };
    } finally {
      pending--;
    }
  }
  return {
    beginBuild() {
      if (closed) throw new Error('Compiler host is closed');
      generation = randomUUID();
      revisions.clear();
      return generation;
    },
    async analyze(input) {
      const { result, transport } = await execute('analyze', input);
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
    },
    async transform(input) {
      const { result, transport } = await execute('transform', input);
      const { edits, providers, cached, uses, services, formPlans, forms } = result;
      const isEdit = (e: SourceEdit) =>
        e &&
        Number.isSafeInteger(e.start) &&
        e.start >= 0 &&
        Number.isSafeInteger(e.end) &&
        e.end >= e.start &&
        typeof e.text === 'string';
      if (
        typeof cached !== 'boolean' ||
        !Array.isArray(edits) ||
        !edits.every(isEdit) ||
        (formPlans !== undefined && (!Array.isArray(formPlans) || !formPlans.every(isEdit))) ||
        !edits.every(
          (e) =>
            e &&
            Number.isSafeInteger(e.start) &&
            e.start >= 0 &&
            Number.isSafeInteger(e.end) &&
            e.end >= e.start &&
            typeof e.text === 'string',
        ) ||
        !Array.isArray(providers) ||
        !providers.every(
          (p) =>
            p &&
            typeof p.key === 'string' &&
            typeof p.reason === 'string' &&
            ['pure-descriptor', 'prune-member', 'retain'].includes(p.action),
        )
      ) {
        const error = new Error('Malformed native transform');
        transport.stop(error);
        throw error;
      }
      return {
        edits,
        providers,
        cached,
        uses: Array.isArray(uses) ? uses : [],
        services: Array.isArray(services) ? services : [],
        formPlans: formPlans ?? [],
        forms: Array.isArray(forms) ? forms : [],
      };
    },
    async generateRoutes(root, buildGeneration) {
      const { result, transport } = await execute('generateRoutes', {
        source: root,
        sourceId: '@routes',
        environment: 'client',
        sourceRevision: 0,
        buildGeneration,
      });
      const { revision, watch, routes } = result;
      if (
        typeof revision !== 'string' ||
        !/^[0-9a-f]{64}$/.test(revision) ||
        !Array.isArray(watch) ||
        !watch.every((p) => typeof p === 'string') ||
        !Array.isArray(routes) ||
        !routes.every((id) => typeof id === 'string')
      ) {
        const error = new Error('Malformed compiler route generation');
        transport.stop(error);
        throw error;
      }
      return { revision, watch, routes };
    },
    async discoverCompute(root, buildGeneration) {
      const { result, transport } = await execute('computeDiscover', {
        source: root,
        sourceId: '@compute',
        environment: 'client',
        sourceRevision: ++computeRevision,
        buildGeneration,
      });
      const found = result as unknown as ComputeInterface;
      if (
        typeof found.abi !== 'number' ||
        typeof found.module !== 'string' ||
        !Array.isArray(found.exports) ||
        !found.exports.every((e) => typeof e.id === 'string' && typeof e.name === 'string') ||
        !Array.isArray(found.diagnostics) ||
        !Array.isArray(found.types) ||
        typeof found.declarations !== 'string'
      ) {
        const error = new Error('Malformed compute interface');
        transport.stop(error);
        throw error;
      }
      return found;
    },
    async computeEntry(roots, live, buildGeneration, kind = 'wasm') {
      const { result, transport } = await execute('computeEntry', {
        source: JSON.stringify({ roots, live, kind }),
        sourceId: '@compute-entry',
        environment: 'client',
        sourceRevision: ++computeRevision,
        buildGeneration,
      });
      if (typeof result.source !== 'string' || typeof result.manifest !== 'string') {
        const error = new Error('Malformed compute entry');
        transport.stop(error);
        throw error;
      }
      return { source: result.source, manifest: result.manifest };
    },
    close() {
      closed = true;
      revisions.clear();
      active?.stop(new Error('Compiler host is closed'));
    },
  };
}
