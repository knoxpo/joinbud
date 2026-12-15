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
 * Layout of one value on the wire. A scalar is named by its Rust type; `option`, `list` and
 * `record` wrap other shapes, a record listing its fields in order.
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
  | readonly ['record', readonly (readonly [string, ComputeShape])[]];

/** Wire layout of one binding: its parameters, its result and its error value, if any. */
export type ComputeSignature = readonly [
  params: readonly ComputeShape[],
  result: ComputeShape,
  error: ComputeShape | null,
];

/** Per-call controls. */
export interface ComputeCallOptions {
  /** Cancels delivery of the result. Work already running is not interrupted. */
  signal?: AbortSignal;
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

class Invalid extends Error {}
const describe = (value: unknown) => (value === null ? 'null' : typeof value);

class Writer {
  private bytes = new Uint8Array(64);
  private view = new DataView(this.bytes.buffer);
  length = 0;
  private room(count: number) {
    const needed = this.length + count;
    if (needed > MAX_MESSAGE_BYTES) throw new Invalid('arguments exceed 16 MiB');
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
  raw(source: Uint8Array) {
    const at = this.room(source.length);
    this.bytes.set(source, at);
  }
  done() {
    return this.bytes.subarray(0, this.length);
  }
  put(shape: ComputeShape, value: unknown, path: string): void {
    if (typeof shape !== 'string') {
      const [kind, inner] = shape;
      if (kind === 'option') {
        if (value === null || value === undefined) this.byte(0);
        else {
          this.byte(1);
          this.put(inner, value, path);
        }
      } else if (kind === 'list') {
        if (!Array.isArray(value)) throw new Invalid(`${path}: expected an array`);
        this.count(value.length);
        for (let i = 0; i < value.length; i++) this.put(inner, value[i], `${path}[${i}]`);
      } else {
        if (value === null || typeof value !== 'object')
          throw new Invalid(`${path}: expected an object, got ${describe(value)}`);
        for (const [name, field] of inner)
          this.put(field, (value as Record<string, unknown>)[name], `${path}.${name}`);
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
        const size = shape.endsWith('8') ? 1 : shape.endsWith('16') ? 2 : 4;
        const at = this.room(size);
        if (size === 1) this.view.setUint8(at, value & 0xff);
        else if (size === 2) this.view.setUint16(at, value & 0xffff, true);
        else this.view.setUint32(at, value >>> 0, true);
      }
    }
  }
}

class Reader {
  private at = 0;
  private readonly view: DataView;
  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  private take(count: number) {
    const at = this.at;
    if (at + count > this.bytes.length) throw new Invalid('reply ended early');
    this.at = at + count;
    return at;
  }
  get finished() {
    return this.at === this.bytes.length;
  }
  read(shape: ComputeShape): unknown {
    if (typeof shape !== 'string') {
      const [kind, inner] = shape;
      if (kind === 'option') return this.bytes[this.take(1)] ? this.read(inner) : null;
      if (kind === 'list') {
        const count = this.view.getUint32(this.take(4), true);
        const items: unknown[] = [];
        for (let i = 0; i < count; i++) items.push(this.read(inner));
        return items;
      }
      const record: Record<string, unknown> = {};
      for (const [name, field] of inner) record[name] = this.read(field);
      return record;
    }
    switch (shape) {
      case 'bool':
        return this.bytes[this.take(1)] === 1;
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
interface Backend {
  load: () => ComputeSource | Promise<ComputeSource>;
  entry?: Promise<Entry>;
}
let provided: Backend | undefined;
// Built applications pass each binding the loader of their own compiled module.
const generated = new WeakMap<() => ComputeSource | Promise<ComputeSource>, Backend>();

/**
 * Say where the compiled compute module comes from, instead of the module a build generated.
 * Nothing is fetched or instantiated until the first call, and concurrent first calls share
 * one instantiation. Calling this again replaces the module for later calls. Use it on a
 * server, in tests, or to host the module yourself.
 * @param load - Returns the WebAssembly bytes, a compiled module, or a fetch response.
 */
export function provideCompute(load: () => ComputeSource | Promise<ComputeSource>): void {
  provided = { load };
}

function instantiate(current: Backend): Promise<Entry> {
  current.entry ??= (async () => {
    const source = await current.load();
    const module =
      source instanceof WebAssembly.Module
        ? source
        : await WebAssembly.compile(
            source instanceof Response ? await source.arrayBuffer() : source,
          );
    const instance = await WebAssembly.instantiate(module, {});
    return instance.exports as unknown as Entry;
  })();
  // A failed start must not be cached, but only if it is still this attempt that is stored.
  const attempt = current.entry;
  attempt.catch(() => {
    if (current.entry === attempt) current.entry = undefined;
  });
  return attempt;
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
export async function call(
  exportId: string,
  signature: ComputeSignature,
  args: readonly unknown[],
  options?: ComputeCallOptions,
  source?: () => ComputeSource | Promise<ComputeSource>,
): Promise<unknown> {
  const [params, result, error] = signature;
  const fail = (code: ComputeErrorCode, message: string, details?: unknown) =>
    new ComputeError(code, exportId, message, details);
  const cancelled = () => {
    if (options?.signal?.aborted) throw fail('CANCELLED', 'The compute call was cancelled');
  };
  const writer = new Writer();
  try {
    params.forEach((shape, index) => {
      writer.put(shape, args[index], `argument ${index + 1}`);
    });
  } catch (cause) {
    throw fail('INPUT_INVALID', (cause as Error).message);
  }
  cancelled();
  let current = provided;
  if (!current && source) {
    current = generated.get(source);
    if (!current) {
      current = { load: source };
      generated.set(source, current);
    }
  }
  if (!current) throw fail('BACKEND_UNAVAILABLE', 'No compute module has been provided');
  let entry: Entry;
  try {
    entry = await instantiate(current);
  } catch (cause) {
    throw fail('TRANSPORT_ERROR', `The compute module could not be loaded: ${String(cause)}`);
  }
  cancelled();
  const target = entry[exportId];
  if (typeof target !== 'function')
    throw fail('BACKEND_UNAVAILABLE', 'The compute module does not export this function');
  const input = writer.done();
  let reply: Uint8Array;
  try {
    const pointer = entry.jb_alloc(input.length);
    if (!pointer) throw new Invalid('arguments exceed the module limit');
    new Uint8Array(entry.memory.buffer, pointer, input.length).set(input);
    // The wrapper takes the argument buffer and returns its reply as pointer and length.
    const packed = BigInt.asUintN(
      64,
      (target as (p: number, n: number) => bigint)(pointer, input.length),
    );
    const at = Number(packed >> 32n);
    const length = Number(packed & 0xffffffffn);
    reply = new Uint8Array(entry.memory.buffer, at, length).slice();
    entry.jb_free(at, length);
  } catch (cause) {
    if (cause instanceof Invalid) throw fail('INPUT_INVALID', cause.message);
    // A trap leaves the instance in an unknown state. The next call starts a fresh one.
    if (current.entry && (await current.entry) === entry) current.entry = undefined;
    throw fail('MODULE_TRAP', `The compute function trapped: ${String(cause)}`);
  }
  cancelled();
  const reader = new Reader(reply.subarray(1));
  try {
    if (reply[0] === 0) {
      const value = reader.read(result);
      if (!reader.finished) throw new Invalid('reply has unexpected trailing bytes');
      return value;
    }
    if (reply[0] === 1 && error) {
      const details = reader.read(error);
      throw typeof details === 'string'
        ? fail('DOMAIN_ERROR', details)
        : fail('DOMAIN_ERROR', 'The compute function returned an error', details);
    }
    if (reply[0] === 2) throw fail('INPUT_INVALID', String(reader.read('string')));
    throw new Invalid('reply has an unknown status');
  } catch (cause) {
    if (cause instanceof ComputeError) throw cause;
    throw fail('TRANSPORT_ERROR', `The reply could not be decoded: ${(cause as Error).message}`);
  }
}
