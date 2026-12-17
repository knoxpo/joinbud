/** Stable failure categories for a compute call. */
export type ComputeErrorCode =
  | 'INPUT_INVALID'
  | 'DOMAIN_ERROR'
  | 'CANCELLED'
  | 'TIMEOUT'
  | 'BACKEND_UNAVAILABLE'
  | 'TRANSPORT_ERROR'
  | 'MODULE_TRAP';

/** The rejection of a failed compute call. Branch on `code`, never on the message. */
export class ComputeError extends Error {
  /** What kind of failure this is. */
  readonly code: ComputeErrorCode;
  /** Identity of the binding that was called, `<module>#<rust path>`. */
  readonly exportId: string;
  /** For `DOMAIN_ERROR`, the function's own error value when it is not a string. */
  readonly details?: unknown;
  /** In development, the module generation the call ran on. Unset in a built application. */
  generation?: number;
  /**
   * @param code - Failure category.
   * @param exportId - Binding that was called.
   * @param message - Human-readable description.
   * @param details - Decoded error value of the function, when it has one.
   */
  constructor(code: ComputeErrorCode, exportId: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ComputeError';
    this.code = code;
    this.exportId = exportId;
    this.details = details;
  }
}

/**
 * Tell a compute failure from any other caught value. Checks the shape as well as the class,
 * so it also recognises an error from another copy of this package.
 * @param value - Anything caught.
 * @returns Whether it is a {@link ComputeError}.
 */
export function isComputeError(value: unknown): value is ComputeError {
  return (
    value instanceof ComputeError ||
    (value instanceof Error &&
      value.name === 'ComputeError' &&
      typeof (value as ComputeError).code === 'string' &&
      typeof (value as ComputeError).exportId === 'string')
  );
}

/**
 * Layout of one value on the wire. A scalar is named by its Rust type; `option`, `list` and
 * `record` wrap other shapes, a record listing its fields in order. An `enum` lists its
 * variants in order, each with its fields; a value is an object whose `kind` names the variant.
 * A `buffer` is a typed array of the named number type, and `max` limits the length of the
 * string, bytes, list or buffer it wraps.
 */
export type ComputeShape =
  | 'bool'
  | 'string'
  | 'bytes'
  | 'u8'
  | 'u16'
  | 'u32'
  | 'i8'
  | 'i16'
  | 'i32'
  | 'u64'
  | 'i64'
  | 'f32'
  | 'f64'
  | readonly ['option', ComputeShape]
  | readonly ['list', ComputeShape]
  | readonly ['buffer', 'u16' | 'u32' | 'i8' | 'i16' | 'i32' | 'u64' | 'i64' | 'f32' | 'f64']
  | readonly [
      'max',
      number,
      // Only what begins with its length on the wire.
      (
        | 'string'
        | 'bytes'
        | readonly ['list', ComputeShape]
        | readonly ['buffer', keyof typeof TYPED]
      ),
    ]
  | readonly ['record', readonly (readonly [string, ComputeShape])[]]
  | readonly ['enum', readonly (readonly [string, readonly (readonly [string, ComputeShape])[]])[]];

/** Wire layout of one binding: its parameters, its result and its error value, if any. */
export type ComputeSignature = readonly [
  params: readonly ComputeShape[],
  result: ComputeShape,
  error: ComputeShape | null,
];

/** Per-call controls. */
export interface ComputeCallOptions {
  /**
   * Cancels the call. A queued call never starts; a running background call is stopped; a call
   * running on this thread finishes but its result is dropped.
   */
  signal?: AbortSignal;
  /**
   * Run in the shared compute worker so this thread stays responsive. When left out, a call
   * with a `signal` or a `timeoutMs` runs there too, because running WebAssembly can only be
   * stopped from another thread. `false` keeps the call on this thread, where it cannot be
   * stopped: a cancelled call finishes and its result is dropped, and `timeoutMs` is ignored.
   */
  background?: boolean;
  /** Stop the call and reject with `TIMEOUT` after this many milliseconds. */
  timeoutMs?: number;
}

/** Where the compiled compute module comes from. */
export type ComputeSource = BufferSource | WebAssembly.Module | Response;

const MAX_MESSAGE_BYTES = 16 << 20;
const INTEGERS = {
  u8: [0, 255],
  u16: [0, 65535],
  u32: [0, 4294967295],
  i8: [-128, 127],
  i16: [-32768, 32767],
  i32: [-2147483648, 2147483647],
} as const;
const BIG = {
  u64: [0n, 18446744073709551615n],
  i64: [-9223372036854775808n, 9223372036854775807n],
} as const;

// Typed arrays whose elements have the wire layout of a list of that type on a little-endian
// host, which every WebAssembly host is in practice; the check keeps the others correct.
const TYPED = {
  u16: Uint16Array,
  u32: Uint32Array,
  i8: Int8Array,
  i16: Int16Array,
  i32: Int32Array,
  u64: BigUint64Array,
  i64: BigInt64Array,
  f32: Float32Array,
  f64: Float64Array,
} as const;
const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

class Invalid extends Error {}
const describe = (value: unknown) => (value === null ? 'null' : typeof value);

// Whether part of an array holds anything but numbers. It is called once per block, not once
// per array, on purpose: an engine fully optimises a function that is called often, while one
// long loop in a function called rarely ran three times slower here, in a lower tier.
function holdsOther(values: readonly unknown[], from: number, to: number) {
  for (let i = from; i < to; i++) if (typeof values[i] !== 'number') return true;
  return false;
}
function allNumbers(values: readonly unknown[]) {
  for (let from = 0; from < values.length; from += 4096)
    if (holdsOther(values, from, Math.min(values.length, from + 4096))) return false;
  return true;
}

// The small buffer of the last finished Writer, so a call does not allocate one.
let spareBytes: Uint8Array | undefined;
let spareView: DataView | undefined;

class Writer {
  private bytes: Uint8Array;
  private view: DataView;
  length = 0;
  // Large blocks are not copied in here: each is remembered with the place it belongs, and
  // copied once, straight to where the message is going. A plain array of doubles is kept as
  // it is and converted by the engine as it is copied.
  private blocks: [at: number, source: Uint8Array | number[]][] | undefined;
  private blocked = 0;
  /**
   * Where the first large block of numbers starts in the message. A host that places this
   * offset on an 8-byte boundary lets plain arrays be written, and `&[T]` parameters be read,
   * with no copy in between.
   */
  align = 0;
  private placed = false;
  constructor() {
    // Taken, not shared: a getter that makes another call while this one is being encoded
    // finds none and allocates its own.
    this.bytes = spareBytes ?? new Uint8Array(64);
    this.view = spareView ?? new DataView(this.bytes.buffer);
    spareBytes = spareView = undefined;
  }
  /** Give the buffer back once the message has been copied out. The writer is finished. */
  release() {
    if (this.bytes.length > 4096) return;
    spareBytes = this.bytes;
    spareView = this.view;
  }
  private block(source: Uint8Array | number[], size: number, numbers: boolean) {
    if (this.total + size > MAX_MESSAGE_BYTES) throw new Invalid('arguments exceed 16 MiB');
    if (numbers && !this.placed) {
      this.placed = true;
      this.align = this.total;
    }
    this.blocks ??= [];
    this.blocks.push([this.length, source]);
    this.blocked += size;
  }
  /** Size of the whole message. */
  get total() {
    return this.length + this.blocked;
  }
  private room(count: number) {
    const needed = this.length + count;
    if (needed + this.blocked > MAX_MESSAGE_BYTES) throw new Invalid('arguments exceed 16 MiB');
    if (needed > this.bytes.length) {
      const grown = new Uint8Array(Math.max(needed, this.bytes.length * 2));
      grown.set(this.bytes);
      this.bytes = grown;
      this.view = new DataView(grown.buffer);
    }
    const at = this.length;
    this.length = needed;
    return at;
  }
  // `room` may replace the buffer, so it always runs before `bytes` or `view` is read.
  private byte(value: number) {
    const at = this.room(1);
    this.bytes[at] = value;
  }
  private count(value: number) {
    const at = this.room(4);
    this.view.setUint32(at, value, true);
  }
  raw(source: Uint8Array, numbers = false) {
    if (source.length >= 1024) return this.block(source, source.length, numbers);
    const at = this.room(source.length);
    this.bytes.set(source, at);
  }
  /** Write the message into `target` from `to` on, where there is room for {@link total} bytes. */
  copyTo(target: Uint8Array, to: number) {
    let from = 0;
    if (this.blocks)
      for (const [at, block] of this.blocks) {
        target.set(this.bytes.subarray(from, at), to);
        to += at - from;
        from = at;
        if (block instanceof Uint8Array) {
          target.set(block, to);
          to += block.length;
        } else {
          const start = target.byteOffset + to;
          // Straight from the caller's array into place when that place is aligned.
          if (start % 8 === 0) new Float64Array(target.buffer, start, block.length).set(block);
          else target.set(new Uint8Array(new Float64Array(block).buffer), to);
          to += block.length * 8;
        }
      }
    // A short tail is cheaper byte by byte than through a view of it.
    if (this.length - from > 64) target.set(this.bytes.subarray(from, this.length), to);
    else for (let i = from; i < this.length; i++) target[to++] = this.bytes[i];
  }
  /** The message as bytes of its own, which nothing the caller holds can change. */
  owned() {
    const all = new Uint8Array(this.total);
    this.copyTo(all, 0);
    return all;
  }
  // A list of numbers given as the matching typed array is copied whole, and a plain array
  // of doubles is converted to one by the engine. Both are several times faster than going
  // through `put` for each element. Returns false when neither applies.
  private numbers(inner: ComputeShape, value: unknown, path?: string): boolean {
    if (typeof inner !== 'string') return false;
    const typed = TYPED[inner as keyof typeof TYPED];
    if (typed && value instanceof typed && LITTLE_ENDIAN) {
      this.count(value.length);
      this.raw(new Uint8Array(value.buffer, value.byteOffset, value.byteLength), true);
      return true;
    }
    // With a path, a failure is being diagnosed: the slow path below names the element.
    if (inner === 'f64' && Array.isArray(value) && !path && LITTLE_ENDIAN) {
      // Checked first, because the conversion below would turn anything into a number.
      if (!allNumbers(value)) throw new Invalid('expected a number');
      this.count(value.length);
      if (value.length >= 128) this.block(value as number[], value.length * 8, true);
      else this.raw(new Uint8Array(new Float64Array(value).buffer));
      return true;
    }
    return false;
  }
  // `path` is only passed when diagnosing a failure: building it for every element of a
  // large array costs far more than the encoding itself.
  put(shape: ComputeShape, value: unknown, path?: string): void {
    if (typeof shape !== 'string') {
      if (shape[0] === 'max') {
        // A string, bytes, list and buffer all begin with their length, so the limit is
        // checked against what was written: UTF-8 bytes for a string, as Rust counts them.
        const at = this.length;
        this.put(shape[2], value, path);
        if (this.view.getUint32(at, true) > shape[1])
          throw new Invalid(`${path}: longer than ${shape[1]}`);
        return;
      }
      if (shape[0] === 'buffer') {
        const typed = TYPED[shape[1]];
        if (!(value instanceof typed)) throw new Invalid(`${path}: expected a ${typed.name}`);
        if (this.numbers(shape[1], value)) return;
        this.count(value.length);
        for (const item of value) this.put(shape[1], item, path);
        return;
      }
      const [kind, inner] = shape;
      if (kind === 'option') {
        if (value === null || value === undefined) this.byte(0);
        else {
          this.byte(1);
          this.put(inner, value, path);
        }
      } else if (kind === 'list') {
        if (this.numbers(inner, value, path)) return;
        if (!Array.isArray(value)) throw new Invalid(`${path}: expected an array`);
        this.count(value.length);
        for (let i = 0; i < value.length; i++) this.put(inner, value[i], path && `${path}[${i}]`);
      } else if (kind === 'enum') {
        const name = (value as { kind?: unknown } | null)?.kind;
        const tag = inner.findIndex((variant) => variant[0] === name);
        if (tag < 0)
          throw new Invalid(
            `${path}: expected an object whose kind is one of ${inner.map((v) => v[0]).join(', ')}`,
          );
        this.byte(tag);
        for (const [field, shape] of inner[tag][1])
          this.put(shape, (value as Record<string, unknown>)[field], path && `${path}.${field}`);
      } else {
        if (value === null || typeof value !== 'object')
          throw new Invalid(`${path}: expected an object, got ${describe(value)}`);
        // Indexed: this loop runs for every record of every call.
        for (let i = 0; i < inner.length; i++) {
          const name = inner[i][0];
          this.put(
            inner[i][1],
            (value as Record<string, unknown>)[name],
            path && `${path}.${name}`,
          );
        }
      }
      return;
    }
    switch (shape) {
      case 'bool':
        if (typeof value !== 'boolean') throw new Invalid(`${path}: expected a boolean`);
        this.byte(value ? 1 : 0);
        return;
      case 'string': {
        if (typeof value !== 'string') throw new Invalid(`${path}: expected a string`);
        const text = new TextEncoder().encode(value);
        this.count(text.length);
        this.raw(text);
        return;
      }
      case 'bytes':
        if (!(value instanceof Uint8Array)) throw new Invalid(`${path}: expected a Uint8Array`);
        this.count(value.length);
        this.raw(value);
        return;
      case 'f32':
      case 'f64':
        if (typeof value !== 'number') throw new Invalid(`${path}: expected a number`);
        if (shape === 'f32') {
          const at = this.room(4);
          this.view.setFloat32(at, value, true);
        } else {
          const at = this.room(8);
          this.view.setFloat64(at, value, true);
        }
        return;
      case 'u64':
      case 'i64': {
        const [low, high] = BIG[shape];
        if (typeof value !== 'bigint' || value < low || value > high)
          throw new Invalid(`${path}: expected a bigint in the ${shape} range`);
        const at = this.room(8);
        if (shape === 'u64') this.view.setBigUint64(at, value, true);
        else this.view.setBigInt64(at, value, true);
        return;
      }
      default: {
        const [low, high] = INTEGERS[shape];
        if (typeof value !== 'number' || !Number.isInteger(value) || value < low || value > high)
          throw new Invalid(`${path}: expected an integer in the ${shape} range`);
        const size =
          shape === 'u8' || shape === 'i8' ? 1 : shape === 'u16' || shape === 'i16' ? 2 : 4;
        const at = this.room(size);
        if (size === 1) this.view.setUint8(at, value & 0xff);
        else if (size === 2) this.view.setUint16(at, value & 0xffff, true);
        else this.view.setUint32(at, value >>> 0, true);
      }
    }
  }
}

class Reader {
  private readonly view: DataView;
  /** Reads `bytes` from `at` up to `end`. `view` is a view of all of `bytes`, if one exists. */
  constructor(
    private readonly bytes: Uint8Array,
    private at = 0,
    private readonly end = bytes.length,
    view?: DataView,
  ) {
    this.view = view ?? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  private take(count: number) {
    const at = this.at;
    if (at + count > this.end) throw new Invalid('reply ended early');
    this.at = at + count;
    return at;
  }
  get finished() {
    return this.at === this.end;
  }
  read(shape: ComputeShape): unknown {
    if (typeof shape !== 'string') {
      if (shape[0] === 'max') return this.read(shape[2]);
      if (shape[0] === 'buffer') {
        const typed = TYPED[shape[1]];
        const count = this.view.getUint32(this.take(4), true);
        if (count > MAX_MESSAGE_BYTES) throw new Invalid('reply has an invalid length');
        if (LITTLE_ENDIAN) {
          const at = this.take(count * typed.BYTES_PER_ELEMENT);
          // A copy with its own aligned buffer: the caller owns it, and nothing refers to
          // the module's memory afterwards.
          return new typed(this.bytes.slice(at, at + count * typed.BYTES_PER_ELEMENT).buffer);
        }
        const items = new typed(count);
        for (let i = 0; i < count; i++) items[i] = this.read(shape[1]) as never;
        return items;
      }
      const [kind, inner] = shape;
      if (kind === 'option') {
        const tag = this.bytes[this.take(1)];
        if (tag > 1) throw new Invalid('reply has an invalid option tag');
        return tag ? this.read(inner) : null;
      }
      if (kind === 'list') {
        const count = this.view.getUint32(this.take(4), true);
        // No reply can hold more elements than its size limit, even of an empty record.
        if (count > MAX_MESSAGE_BYTES) throw new Invalid('reply has an invalid length');
        const items: unknown[] = [];
        for (let i = 0; i < count; i++) items.push(this.read(inner));
        return items;
      }
      const record: Record<string, unknown> = {};
      if (kind === 'enum') {
        const variant = inner[this.bytes[this.take(1)]];
        if (!variant) throw new Invalid('reply has an invalid enum variant');
        record.kind = variant[0];
        for (const [name, field] of variant[1]) record[name] = this.read(field);
        return record;
      }
      for (let i = 0; i < inner.length; i++) record[inner[i][0]] = this.read(inner[i][1]);
      return record;
    }
    switch (shape) {
      case 'bool': {
        const byte = this.bytes[this.take(1)];
        if (byte > 1) throw new Invalid('reply has an invalid boolean');
        return byte === 1;
      }
      case 'string':
      case 'bytes': {
        const length = this.view.getUint32(this.take(4), true);
        const at = this.take(length);
        const slice = this.bytes.slice(at, at + length);
        return shape === 'bytes' ? slice : new TextDecoder('utf-8', { fatal: true }).decode(slice);
      }
      case 'f32':
        return this.view.getFloat32(this.take(4), true);
      case 'f64':
        return this.view.getFloat64(this.take(8), true);
      case 'u64':
        return this.view.getBigUint64(this.take(8), true);
      case 'i64':
        return this.view.getBigInt64(this.take(8), true);
      case 'u8':
        return this.view.getUint8(this.take(1));
      case 'i8':
        return this.view.getInt8(this.take(1));
      case 'u16':
        return this.view.getUint16(this.take(2), true);
      case 'i16':
        return this.view.getInt16(this.take(2), true);
      case 'u32':
        return this.view.getUint32(this.take(4), true);
      case 'i32':
        return this.view.getInt32(this.take(4), true);
    }
  }
}

interface Entry {
  memory: WebAssembly.Memory;
  jb_alloc(length: number): number;
  jb_free(pointer: number, length: number): void;
  [exportId: string]: unknown;
}
type Loader = () => ComputeSource | Promise<ComputeSource>;

/**
 * Carries one call to a backend that is not a WebAssembly module in this process, such as a
 * native server process: argument bytes in, reply bytes out.
 */
export type ComputeTransport = (
  exportId: string,
  input: Uint8Array,
  options?: ComputeCallOptions,
) => Promise<Uint8Array>;

interface Backend {
  load: Loader;
  transport?: ComputeTransport;
  // COMPUTE-03: one compiled module, shared; one instance per thread that runs it.
  module?: Promise<WebAssembly.Module>;
  entry?: Promise<Entry>;
  /** The instance once it exists, so a later call reaches it without waiting a turn. */
  ready?: Entry;
  lane?: Lane;
  /** Whether this backend's worker has answered (`true`) or could not be started (`false`). */
  worker?: boolean;
}
let provided: Backend | undefined;
// Built applications pass each binding the loader of their own compiled module.
// Development state is shared by every copy of this module in the page. A bundler's hot
// update may evaluate the runtime again; functions the application already holds belong to
// the first copy and must still see generations registered through a later one.
interface Shared {
  generated: WeakMap<Loader, Backend>;
  registry: Map<string, Registration>;
  watchers: Set<(module: string, generation: number) => void>;
}
const SHARED = Symbol.for('joinbud.compute.development');
const scope = globalThis as { [SHARED]?: Shared };
scope[SHARED] ??= { generated: new WeakMap(), registry: new Map(), watchers: new Set() };
const { generated, registry, watchers } = scope[SHARED];

/**
 * Say where the compiled compute module comes from, instead of the module a build generated.
 * Nothing is fetched or instantiated until the first call, and concurrent first calls share
 * one instantiation. Calling this again replaces the module for later calls. Use it on a
 * server, in tests, or to host the module yourself.
 * @param load - Returns the WebAssembly bytes, a compiled module, or a fetch response.
 */
export function provideCompute(load: () => ComputeSource | Promise<ComputeSource>): void {
  provided?.lane?.abandon();
  provided = { load };
}

/**
 * Route every compute call through a transport instead of a WebAssembly module in this
 * process. `@joinbud/compute/process` uses it for a native server process.
 * @param send - Delivers one call and resolves with the reply bytes. A rejection that is not
 * a {@link ComputeError} is reported as `TRANSPORT_ERROR`.
 */
export function provideComputeTransport(send: ComputeTransport): void {
  provided?.lane?.abandon();
  provided = {
    load: () => {
      throw new Error('This backend has no module');
    },
    transport: send,
  };
}

// A failed start must not be cached, but only if it is still this attempt that is stored.
function once<K extends 'module' | 'entry'>(
  backend: Backend,
  key: K,
  start: () => NonNullable<Backend[K]>,
): NonNullable<Backend[K]> {
  backend[key] ??= start();
  const attempt = backend[key] as NonNullable<Backend[K]>;
  (attempt as Promise<unknown>).catch(() => {
    if (backend[key] === attempt) backend[key] = undefined;
  });
  return attempt;
}

const compiled = (backend: Backend) =>
  once(backend, 'module', async () => {
    const source = await backend.load();
    if (source instanceof WebAssembly.Module) return source;
    if (!(source instanceof Response)) return WebAssembly.compile(source);
    // Compile while the bytes arrive, where the host can and the server labels them.
    if (
      typeof WebAssembly.compileStreaming === 'function' &&
      source.headers.get('content-type')?.startsWith('application/wasm')
    )
      return WebAssembly.compileStreaming(source);
    return WebAssembly.compile(await source.arrayBuffer());
  });

const instantiated = (backend: Backend) =>
  once(backend, 'entry', async () => {
    const instance = await WebAssembly.instantiate(await compiled(backend), {});
    return instance.exports as unknown as Entry;
  });

interface Registration {
  generation: number;
  source: Loader;
  signatures: Readonly<Record<string, ComputeSignature>>;
}

/**
 * Publish one generation of a compute module during development. Bindings are stable
 * proxies: functions imported before an edit keep working and reach the newest generation.
 * A generation that is not newer than the current one is ignored, so a slow rebuild cannot
 * replace a later one. Replacing a module stops the work running on the old one.
 * @param module - Module name, as in `virtual:joinbud/compute/<module>`.
 * @param generation - Increases with each successful rebuild.
 * @param source - Loader of that generation's compiled module.
 * @param signatures - Wire layout of every binding, by export id.
 */
export function registerCompute(
  module: string,
  generation: number,
  source: () => ComputeSource | Promise<ComputeSource>,
  signatures: Readonly<Record<string, ComputeSignature>>,
): void {
  const current = registry.get(module);
  if (current && current.generation >= generation) return;
  registry.set(module, { generation, source, signatures });
  if (current) generated.get(current.source)?.lane?.abandon();
  for (const watcher of [...watchers]) watcher(module, generation);
}

/**
 * Hear about each newly published compute generation, for example to compute a query again.
 * @param listener - Called with the module name and its new generation.
 * @returns Stops listening.
 */
export function onComputeGeneration(
  listener: (module: string, generation: number) => void,
): () => void {
  watchers.add(listener);
  return () => {
    watchers.delete(listener);
  };
}

/**
 * Call a binding of a registered module through its newest generation. Development bindings
 * call this. A call that was in flight when a newer generation arrived is rejected with
 * `CANCELLED` and is not run again: a result from replaced code is never delivered, and a
 * call with side effects is never replayed.
 * @param module - Module name given to {@link registerCompute}.
 * @param exportId - Identity of the binding.
 * @param args - Arguments in parameter order, checked against the newest signature.
 * @param options - Per-call controls.
 * @returns The decoded result. Rejects with a {@link ComputeError}.
 */
export async function invoke(
  module: string,
  exportId: string,
  args: readonly unknown[],
  options?: ComputeCallOptions,
): Promise<unknown> {
  const current = registry.get(module);
  const signature = current?.signatures[exportId];
  if (!current || !signature)
    throw new ComputeError(
      'BACKEND_UNAVAILABLE',
      exportId,
      current
        ? 'The current compute module no longer has this function'
        : 'No compute module has been registered',
    );
  const stamped = (error: ComputeError) => Object.assign(error, { generation: current.generation });
  const superseded = () =>
    stamped(new ComputeError('CANCELLED', exportId, 'A newer compute module replaced this call'));
  let value: unknown;
  try {
    // Always this generation's own module, even if `provideCompute` installed another one.
    value = await perform(exportId, signature, args, options, current.source, false);
  } catch (error) {
    // Work stopped by the replacement reports as that, whatever the worker said.
    if (registry.get(module) !== current) throw superseded();
    throw isComputeError(error) ? stamped(error) : error;
  }
  if (registry.get(module) !== current) throw superseded();
  return value;
}

/**
 * {@link callSync} for a registered module: through its newest generation, once that
 * generation is loaded on this thread. Development bindings call this.
 * @param module - Module name given to {@link registerCompute}.
 * @param exportId - Identity of the binding.
 * @param args - Arguments in parameter order.
 * @returns The decoded result. Throws a {@link ComputeError}.
 */
export function invokeSync(module: string, exportId: string, args: readonly unknown[]): unknown {
  const current = registry.get(module);
  const signature = current?.signatures[exportId];
  if (!current || !signature)
    throw new ComputeError(
      'BACKEND_UNAVAILABLE',
      exportId,
      current
        ? 'The current compute module no longer has this function'
        : 'No compute module has been registered',
    );
  return performSync(exportId, signature, args, backendOf(current.source, false));
}

/**
 * Load the newest generation of a registered module on this thread, for {@link invokeSync}.
 * A later generation has to be loaded again.
 * @param module - Module name given to {@link registerCompute}.
 * @returns Resolves once it is instantiated.
 */
export async function loadRegistered(module: string): Promise<void> {
  const current = registry.get(module);
  if (!current)
    throw new ComputeError('BACKEND_UNAVAILABLE', 'ready', 'No compute module has been registered');
  const backend = backendOf(current.source, false) as Backend;
  if (!backend.ready) await enter(backend, 'ready');
}

/** Most background calls that may wait for the worker at once. */
const MAX_QUEUED = 256;

type Outcome =
  // The reply is all of `reply`, or `at` to `end` of the module's memory, which `view` also
  // covers. `free` is set in that case: call it after decoding.
  | { reply: Uint8Array; at?: number; end?: number; view?: DataView; free?: () => void }
  | { trap: string }
  | { missing: true }
  | { tooLarge: true }
  | { halted: 'CANCELLED' | 'TIMEOUT' };
interface Job {
  /** Removes the listener that watches for cancellation while the job is queued. */
  unqueue?: () => void;
  exportId: string;
  input: Uint8Array;
  /** Offset in `input` that the worker places on an 8-byte boundary. */
  align: number;
  settle(outcome: Outcome): void;
  options?: ComputeCallOptions;
}

// One worker, one call at a time. The queue lives on this thread, so a queued call that is
// cancelled is never sent, and stopping the worker to interrupt the running call disturbs
// nothing else: the next call starts a fresh worker with a fresh instance.
class Lane {
  private worker: Worker | undefined;
  private readonly waiting: Job[] = [];
  private running: { job: Job; id: number; release(): void } | undefined;
  private sequence = 0;
  constructor(private readonly backend: Backend) {}

  submit(job: Job) {
    if (this.waiting.length >= MAX_QUEUED) return false;
    this.waiting.push(job);
    const { signal } = job.options ?? {};
    // Level one: a call still waiting is removed before it ever runs.
    const onAbort = () => {
      const at = this.waiting.indexOf(job);
      if (at >= 0) {
        this.waiting.splice(at, 1);
        job.settle({ halted: 'CANCELLED' });
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    // Removed when the job leaves the queue, so a long-lived signal does not keep every
    // job it was ever passed with.
    job.unqueue = () => signal?.removeEventListener('abort', onAbort);
    void this.next();
    return true;
  }

  stop() {
    const worker = this.worker;
    this.worker = undefined;
    // Detach first and terminate on a later turn: whoever was waiting on this lane is told
    // before the runtime spends any time tearing a busy worker down.
    if (worker) setTimeout(() => worker.terminate(), 0);
  }

  // The module behind this lane was replaced. Stop the worker and settle everything as
  // cancelled: a terminated worker never answers, so nothing may be left waiting on it.
  abandon() {
    for (const job of this.waiting.splice(0)) job.settle({ halted: 'CANCELLED' });
    const running = this.running;
    this.stop();
    running?.release();
  }

  private async next() {
    if (this.running) return;
    const job = this.waiting.shift();
    if (!job) return;
    job.unqueue?.();
    const id = ++this.sequence;
    const timers: (() => void)[] = [];
    const finish = (outcome: Outcome) => {
      if (this.running?.id !== id) return;
      for (const clear of timers) clear();
      this.running = undefined;
      job.settle(outcome);
      void this.next();
    };
    // Level three: stopping the worker is the only way to interrupt running WebAssembly.
    const halt = (reason: 'CANCELLED' | 'TIMEOUT') => {
      this.stop();
      finish({ halted: reason });
    };
    this.running = { job, id, release: () => finish({ halted: 'CANCELLED' }) };
    const { signal, timeoutMs } = job.options ?? {};
    if (signal) {
      const onAbort = () => halt('CANCELLED');
      signal.addEventListener('abort', onAbort, { once: true });
      timers.push(() => signal.removeEventListener('abort', onAbort));
    }
    if (timeoutMs !== undefined) {
      const timer = setTimeout(() => halt('TIMEOUT'), timeoutMs);
      timers.push(() => clearTimeout(timer));
    }
    try {
      const module = await compiled(this.backend);
      if (this.running?.id !== id) return;
      if (!this.worker) {
        let worker: Worker;
        try {
          worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
        } catch (cause) {
          finish({ trap: `worker:${String(cause)}` });
          return;
        }
        worker.postMessage({ module });
        this.worker = worker;
      }
      const worker = this.worker;
      worker.onmessage = ({ data }: MessageEvent<Outcome & { id: number }>) => {
        if (data.id !== id) return;
        // A trap leaves that instance unusable.
        if ('trap' in data) this.stop();
        finish(data);
      };
      worker.onerror = (event) => {
        this.stop();
        // The worker itself failed: a trap in the module is caught there and sent as a message.
        finish({ trap: `worker:${String(event.message ?? event)}` });
      };
      // The encoded arguments are this runtime's own copy, so handing the buffer over
      // detaches nothing the caller holds.
      worker.postMessage({ id, exportId: job.exportId, input: job.input, align: job.align }, [
        job.input.buffer as ArrayBuffer,
      ]);
    } catch (cause) {
      finish({ trap: `load:${String(cause)}` });
    }
  }
}

/** Instances a call trapped in. Their state is unknown, so they are never called again. */
const trapped = new WeakSet<Entry>();

// Views of the memory last called into, made again only when that memory grows or another
// instance is called. ponytail: keeps the last instance's memory alive until the next call.
let seen: ArrayBufferLike | undefined;
let seenBytes: Uint8Array;
let seenView: DataView;
function look(memory: WebAssembly.Memory) {
  const buffer = memory.buffer;
  if (buffer !== seen) {
    seen = buffer;
    seenBytes = new Uint8Array(buffer);
    seenView = new DataView(buffer);
  }
}

function direct(
  entry: Entry,
  exportId: string,
  input: { total: number; align: number; copyTo(target: Uint8Array, to: number): void },
): Outcome {
  const target = entry[exportId];
  if (typeof target !== 'function') return { missing: true };
  // Seven spare bytes, so the numbers in the message can start on an 8-byte boundary.
  const size = input.total + 7;
  const pointer = entry.jb_alloc(size);
  if (!pointer) return { tooLarge: true };
  const start = pointer + ((8 - ((pointer + input.align) & 7)) & 7);
  // Encoded straight into the module's memory: the arguments are copied once.
  look(entry.memory);
  input.copyTo(seenBytes, start);
  // The wrapper reads the arguments where they are and returns its reply as pointer and length.
  const packed = BigInt.asUintN(
    64,
    (target as (p: number, n: number) => bigint)(start, input.total),
  );
  entry.jb_free(pointer, size);
  const at = Number(packed >> 32n);
  const length = Number(packed & 0xffffffffn);
  // The call may have grown the memory. The reply is then decoded from it, not copied, and
  // released. Nothing runs in the module in between, so the memory cannot move.
  look(entry.memory);
  return {
    reply: seenBytes,
    at,
    end: at + length,
    view: seenView,
    free: () => entry.jb_free(at, length),
  };
}

// Arguments, checked and encoded. Anything wrong is `INPUT_INVALID`, naming the argument.
function encode(exportId: string, params: readonly ComputeShape[], args: readonly unknown[]) {
  const fail = (code: ComputeErrorCode, message: string) =>
    new ComputeError(code, exportId, message);
  const writer = new Writer();
  try {
    for (let index = 0; index < params.length; index++) writer.put(params[index], args[index]);
  } catch {
    // Encode again with paths, to say which argument and field was wrong.
    try {
      const diagnose = new Writer();
      params.forEach((shape, index) => {
        diagnose.put(shape, args[index], `argument ${index + 1}`);
      });
    } catch (cause) {
      throw fail('INPUT_INVALID', (cause as Error).message);
    }
    throw fail('INPUT_INVALID', 'The arguments could not be encoded');
  }
  return writer;
}

// This thread's instance of a backend's module, made on first use.
async function enter(backend: Backend, exportId: string): Promise<Entry> {
  let entry: Entry;
  for (;;) {
    const attempt = instantiated(backend);
    try {
      entry = await attempt;
    } catch (cause) {
      throw new ComputeError(
        'TRANSPORT_ERROR',
        exportId,
        `The compute module could not be loaded: ${String(cause)}`,
      );
    }
    // Another call that waited on the same instance may have trapped in it meanwhile.
    // Such an instance is neither used nor kept: start a fresh one.
    if (!trapped.has(entry)) {
      if (backend.entry === attempt) backend.ready = entry;
      return entry;
    }
    if (backend.entry === attempt) backend.entry = undefined;
  }
}

// What a call came to: its decoded value, or the error it stands for.
function settle(
  exportId: string,
  [, result, error]: ComputeSignature,
  outcome: Outcome,
  timeoutMs?: number,
): unknown {
  const fail = (code: ComputeErrorCode, message: string, details?: unknown) =>
    new ComputeError(code, exportId, message, details);
  if ('halted' in outcome)
    throw outcome.halted === 'TIMEOUT'
      ? fail('TIMEOUT', `The compute call exceeded ${timeoutMs} ms and was stopped`)
      : fail('CANCELLED', 'The compute call was cancelled');
  if ('missing' in outcome)
    throw fail('BACKEND_UNAVAILABLE', 'The compute module does not export this function');
  if ('tooLarge' in outcome) throw fail('INPUT_INVALID', 'arguments exceed the module limit');
  if ('trap' in outcome) {
    if (outcome.trap.startsWith('load:'))
      throw fail(
        'TRANSPORT_ERROR',
        `The compute module could not be loaded: ${outcome.trap.slice(5)}`,
      );
    if (outcome.trap.startsWith('queue:')) throw fail('BACKEND_UNAVAILABLE', outcome.trap.slice(6));
    if (outcome.trap.startsWith('worker:'))
      throw fail('TRANSPORT_ERROR', `The compute worker failed: ${outcome.trap.slice(7)}`);
    throw fail('MODULE_TRAP', `The compute function trapped: ${outcome.trap}`);
  }
  const { reply } = outcome;
  const from = outcome.at ?? 0;
  const end = outcome.end ?? reply.length;
  const status = reply[from];
  const reader = new Reader(reply, from + 1, end, outcome.view);
  try {
    // The same limit as for arguments, so a result is refused by its size and not by how many
    // items it happens to hold.
    if (end - from > MAX_MESSAGE_BYTES)
      throw fail('TRANSPORT_ERROR', 'The compute result exceeds 16 MiB');
    if (status === 0) {
      const value = reader.read(result);
      if (!reader.finished) throw new Invalid('reply has unexpected trailing bytes');
      if (outcome.free) {
        outcome.free();
        outcome.free = undefined;
      }
      return value;
    }
    if (status === 1 && error) {
      const details = reader.read(error);
      throw typeof details === 'string'
        ? fail('DOMAIN_ERROR', details)
        : fail('DOMAIN_ERROR', 'The compute function returned an error', details);
    }
    if (status === 2) throw fail('INPUT_INVALID', String(reader.read('string')));
    if (status === 3)
      throw fail('BACKEND_UNAVAILABLE', 'The compute backend does not serve this function');
    throw new Invalid('reply has an unknown status');
  } catch (cause) {
    if (cause instanceof ComputeError) throw cause;
    throw fail('TRANSPORT_ERROR', `The reply could not be decoded: ${(cause as Error).message}`);
  } finally {
    outcome.free?.();
  }
}

/**
 * Load the compute module on this thread, so {@link callSync} can be used. Generated bindings
 * export this as `ready`.
 * @param source - Loader of the module the bindings were built with. `provideCompute` wins.
 * @returns Resolves once the module is instantiated. Rejects with a {@link ComputeError}.
 */
export async function loadCompute(
  source?: () => ComputeSource | Promise<ComputeSource>,
): Promise<void> {
  const backend = backendOf(source, true);
  if (!backend || backend.transport)
    throw new ComputeError(
      'BACKEND_UNAVAILABLE',
      'ready',
      backend
        ? 'This compute backend only answers asynchronously'
        : 'No compute module has been provided',
    );
  if (!backend.ready) await enter(backend, 'ready');
}

/**
 * Call one compute function without a promise, on this thread. Generated bindings call this
 * from their `<name>Sync` form. The module must be loaded first, see {@link loadCompute}; the
 * call cannot be cancelled, timed out or moved to the worker.
 * @param exportId - Identity of the binding, `<module>#<rust path>`.
 * @param signature - Wire layout of its parameters, result and error value.
 * @param args - Arguments in parameter order.
 * @param source - Loader of the module this binding was built with. `provideCompute` wins.
 * @returns The decoded result. Throws a {@link ComputeError}.
 */
export function callSync(
  exportId: string,
  signature: ComputeSignature,
  args: readonly unknown[],
  source?: () => ComputeSource | Promise<ComputeSource>,
): unknown {
  return performSync(exportId, signature, args, backendOf(source, true));
}

function performSync(
  exportId: string,
  signature: ComputeSignature,
  args: readonly unknown[],
  backend: Backend | undefined,
): unknown {
  const writer = encode(exportId, signature[0], args);
  const entry = backend?.ready;
  if (!backend || !entry) {
    writer.release();
    throw new ComputeError(
      'BACKEND_UNAVAILABLE',
      exportId,
      'The compute module is not loaded on this thread yet: await ready() first',
    );
  }
  return loaded(exportId, signature, writer, backend, entry);
}

// One call into an instance that already exists, start to finish without a pause.
function loaded(
  exportId: string,
  signature: ComputeSignature,
  writer: Writer,
  backend: Backend,
  entry: Entry,
): unknown {
  let outcome: Outcome;
  try {
    outcome = direct(entry, exportId, writer);
  } catch (cause) {
    // A trap leaves the instance in an unknown state: it is never used again.
    trapped.add(entry);
    backend.ready = undefined;
    backend.entry = undefined;
    outcome = { trap: String(cause) };
  }
  writer.release();
  return settle(exportId, signature, outcome);
}

// The backend a binding uses: the provided one when allowed, else its own loader's.
function backendOf(source: Loader | undefined, allowProvided: boolean) {
  let current = allowProvided ? provided : undefined;
  if (!current && source) {
    current = generated.get(source);
    if (!current) {
      current = { load: source };
      generated.set(source, current);
    }
  }
  return current;
}

/**
 * Call one compute function. Generated bindings call this; application code imports the
 * bindings from `virtual:joinbud/compute/<crate>` instead.
 * @param exportId - Identity of the binding, `<module>#<rust path>`.
 * @param signature - Wire layout of its parameters, result and error value.
 * @param args - Arguments in parameter order. They are validated before anything is loaded.
 * @param options - Per-call controls.
 * @param source - Loader of the module this binding was built with. `provideCompute` wins.
 * @returns The decoded result. Rejects with a {@link ComputeError}.
 */
export function call(
  exportId: string,
  signature: ComputeSignature,
  args: readonly unknown[],
  options?: ComputeCallOptions,
  source?: () => ComputeSource | Promise<ComputeSource>,
): Promise<unknown> {
  return perform(exportId, signature, args, options, source, true);
}

async function perform(
  exportId: string,
  signature: ComputeSignature,
  args: readonly unknown[],
  options: ComputeCallOptions | undefined,
  source: Loader | undefined,
  allowProvided: boolean,
): Promise<unknown> {
  const [params] = signature;
  const fail = (code: ComputeErrorCode, message: string, details?: unknown) =>
    new ComputeError(code, exportId, message, details);
  const cancelled = () => {
    if (options?.signal?.aborted) throw fail('CANCELLED', 'The compute call was cancelled');
  };
  const writer = encode(exportId, params, args);
  cancelled();
  const current = backendOf(source, allowProvided);
  if (!current) throw fail('BACKEND_UNAVAILABLE', 'No compute module has been provided');
  const backend = current;
  // The usual call: loaded, on this thread, nothing to watch. It costs what the synchronous
  // form costs, plus the promise.
  if (options === undefined && backend.ready && !backend.transport)
    return loaded(exportId, signature, writer, backend, backend.ready);
  // A call that can be stopped runs where it can be stopped: one with a signal or a deadline
  // goes to the worker unless the caller chose this thread or no worker can be had.
  const auto =
    (options?.signal !== undefined || options?.timeoutMs !== undefined) &&
    typeof Worker === 'function' &&
    backend.worker !== false;
  // On this thread. `copy` is the encoded arguments when the writer no longer holds them.
  const here = async (copy?: Uint8Array): Promise<Outcome> => {
    let result: Outcome;
    let entry = backend.ready;
    let input: Parameters<typeof direct>[2] = copy
      ? { total: copy.length, align: writer.align, copyTo: (target, to) => target.set(copy, to) }
      : writer;
    if (!entry) {
      // The caller may change its arrays while the module loads, so the arguments are
      // copied now. Once the instance exists there is no wait and no such copy.
      const snapshot = writer.owned();
      input = {
        total: snapshot.length,
        align: writer.align,
        copyTo: (target, to) => target.set(snapshot, to),
      };
      entry = await enter(backend, exportId);
      cancelled();
    }
    try {
      result = direct(entry, exportId, input);
    } catch (cause) {
      // A trap leaves the instance in an unknown state. It is marked before anything is
      // awaited, so no call that is about to resume can pick it up; the next starts a fresh one.
      trapped.add(entry);
      backend.ready = undefined;
      if (backend.entry && (await backend.entry) === entry) backend.entry = undefined;
      result = { trap: String(cause) };
    }
    if (!copy) writer.release();
    // Level two: the call ran to completion on this thread, but its result is not delivered.
    if (options?.signal?.aborted && 'reply' in result) result.free?.();
    cancelled();
    return result;
  };
  let outcome: Outcome;
  if (backend.transport) {
    try {
      const input = writer.owned();
      writer.release();
      outcome = { reply: await backend.transport(exportId, input, options) };
    } catch (cause) {
      if (cause instanceof ComputeError) throw cause;
      throw fail('TRANSPORT_ERROR', `The compute backend failed: ${String(cause)}`);
    }
  } else if (options?.background ?? auto) {
    backend.lane ??= new Lane(backend);
    const lane = backend.lane;
    // A copy, because the worker takes ownership of the buffer it is sent.
    const input = writer.owned();
    const { align } = writer;
    // Until the worker has answered once, a call that was moved there by default keeps its
    // arguments, so it can still run on this thread if the worker cannot be started.
    const spare = auto && backend.worker === undefined ? input.slice() : undefined;
    outcome = await new Promise<Outcome>((settle) => {
      if (!lane.submit({ exportId, input, align, settle, options }))
        settle({ trap: 'queue:The compute queue is full' });
    });
    const failed = 'trap' in outcome && outcome.trap.startsWith('worker:');
    if (!failed) backend.worker = true;
    else if (spare) {
      backend.worker = false;
      outcome = await here(spare);
    }
    writer.release();
  } else {
    outcome = await here();
  }
  const inPlace = 'free' in outcome && outcome.free !== undefined;
  const value = settle(exportId, signature, outcome, options?.timeoutMs);
  // The call ran without a pause, so the caller has had no chance to cancel yet. Give it one
  // turn: a call aborted right after it was made still has its result dropped.
  if (inPlace && options?.signal) {
    await null;
    cancelled();
  }
  return value;
}
