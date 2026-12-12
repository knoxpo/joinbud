/** Versioned application opt-in for a single transferred field.
 * @typeParam T - Plain immutable domain data, optionally containing a codec-decoded bigint.
 */
export interface TransferSlot<T> {
  /** Stable field identifier within one scoped instance. */
  readonly id: string;
  /** Schema revision shared by the producer and consumer. */
  readonly version: number;
  /** Convert approved data into finite, plain JSON values. */
  readonly encode: (value: T) => unknown;
  /** Validate and decode untrusted JSON before the value is used. */
  readonly decode: (input: unknown) => T;
}

/** A bounded set of fields allowed in one application's hydration payload. */
export interface TransferSchema {
  /** Stable root shared by the server and its hydration host. */
  readonly root: string;
  /** Field definitions allowed across the wire. */
  readonly slots: readonly Pick<TransferSlot<unknown>, 'id' | 'version' | 'decode'>[];
  /** Maximum UTF-8 bytes of escaped script data. Defaults to 256 KiB. */
  readonly maxBytes?: number;
  /** Maximum nesting level in encoded and decoded field values. Defaults to 32. */
  readonly maxDepth?: number;
}

/** A request's write-once set of captured scoped fields. */
export interface TransferWriter {
  /** Capture an independent immutable encoding before rendering.
   * @typeParam T - Value described by the registered codec.
   * @param scope - Stable application-supplied service or form instance identity.
   * @param slot - Registered field definition.
   * @param value - Approved request-local value to encode.
   */
  capture<T>(scope: string, slot: TransferSlot<T>, value: T): void;
  /** Seal one logical rendering version and return safe text for an inert JSON script element.
   * @param boundaries - Complete list of boundary identities that need this payload.
   */
  seal(boundaries: readonly string[]): string;
}

/** Initial values retained until this generation's last boundary completes or is abandoned. */
export interface HydrationSnapshot {
  /** Decode a captured scoped field, holding its identity stable while hydration is pending.
   * @typeParam T - Value returned by the registered codec.
   * @param scope - Stable application-supplied service or form instance identity.
   * @param slot - Exact definition listed in the receiving schema.
   */
  read<T>(scope: string, slot: TransferSlot<T>): T;
  /** Complete or abandon one boundary, releasing the entries after the last boundary.
   * @param boundary - Expected boundary identity. Repeated completion is harmless.
   */
  complete(boundary: string): void;
  /** Number of boundary completions still outstanding. */
  readonly pending: number;
}

/** Receive complete logical snapshots for one root and retire superseded generations. */
export interface HydrationRegistry {
  /** Load, validate and install a complete new generation atomically.
   * @param generation - Unique expected generation supplied by the host.
   * @param payload - Contents of the inert snapshot script or a fetched response.
   */
  open(generation: string, payload: string): HydrationSnapshot;
  /** Dispose all retained values on unmount or abandonment. Idempotent. */
  dispose(): void;
}

function id(value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024)
    throw new Error('Invalid snapshot identity');
}
function schemaParts(schema: TransferSchema) {
  id(schema.root);
  const byId = new Map<string, TransferSchema['slots'][number]>();
  for (const slot of schema.slots) {
    id(slot.id);
    if (byId.has(slot.id) || !Number.isSafeInteger(slot.version) || slot.version < 1)
      throw new Error('Invalid snapshot schema');
    byId.set(slot.id, slot);
  }
  const bytes = schema.maxBytes ?? 262144,
    depth = schema.maxDepth ?? 32;
  if (
    !Number.isSafeInteger(bytes) ||
    bytes < 1 ||
    !Number.isSafeInteger(depth) ||
    depth < 0 ||
    depth > 128
  )
    throw new Error('Invalid snapshot limits');
  return { byId, bytes, depth };
}
function copyValue(
  input: unknown,
  depth: number,
  bigint: boolean,
  budget: { left: number },
): unknown {
  if (--budget.left < 0 || depth < 0) throw new Error('Snapshot field exceeds limits');
  if (typeof input === 'string') budget.left -= input.length;
  if (budget.left < 0) throw new Error('Snapshot field exceeds limits');
  if (
    input === null ||
    ['string', 'boolean'].includes(typeof input) ||
    (typeof input === 'number' && Number.isFinite(input)) ||
    (bigint && typeof input === 'bigint')
  )
    return input;
  if (!input || typeof input !== 'object') throw new Error('Invalid snapshot field value');
  if (Array.isArray(input)) {
    if (input.length > budget.left) throw new Error('Snapshot field exceeds limits');
    return Object.freeze(
      Array.from({ length: input.length }, (_, i) => {
        const desc = Object.getOwnPropertyDescriptor(input, i);
        if (!desc || !('value' in desc)) throw new Error('Invalid snapshot array');
        return copyValue(desc.value, depth - 1, bigint, budget);
      }),
    );
  }
  const proto = Object.getPrototypeOf(input);
  if (proto !== null && proto !== Object.prototype) throw new Error('Opaque snapshot field');
  const result: Record<string, unknown> = Object.create(null);
  for (const key of Object.keys(input)) {
    budget.left -= key.length;
    const desc = Object.getOwnPropertyDescriptor(input, key);
    if (['__proto__', 'constructor', 'prototype'].includes(key) || !desc || !('value' in desc))
      throw new Error('Invalid snapshot field property');
    result[key] = copyValue(desc.value, depth - 1, bigint, budget);
  }
  return Object.freeze(result);
}
function boundaryIds(input: unknown) {
  if (!Array.isArray(input) || !input.length) throw new Error('Missing snapshot boundaries');
  const result = new Set<string>();
  for (const item of input) {
    id(item);
    if (result.has(item)) throw new Error('Duplicate snapshot boundary');
    result.add(item);
  }
  return result;
}
function checkBytes(text: string, max: number) {
  if (text.length > max || new TextEncoder().encode(text).length > max)
    throw new Error('Snapshot exceeds size limit');
}
/** Capture approved fields before rendering a stable logical version.
 * @param schema - Root identity, allowlist and transfer bounds.
 * @param generation - Unique identity for this request's rendering version.
 * @returns A writer scoped to this generation.
 */
export function createTransferWriter(schema: TransferSchema, generation: string): TransferWriter {
  id(generation);
  const { byId, bytes, depth } = schemaParts(schema);
  const root = schema.root,
    values = new Map<string, readonly unknown[]>(),
    budget = { left: bytes };
  let sealed = false;
  return {
    capture(scope, slot, value) {
      if (sealed) throw new Error('Snapshot is sealed');
      id(scope);
      if (byId.get(slot.id) !== slot) throw new Error('Unregistered snapshot field');
      const key = JSON.stringify([scope, slot.id]);
      if (values.has(key)) throw new Error('Duplicate scoped snapshot field');
      const remaining = { left: budget.left - key.length };
      const encoded = copyValue(slot.encode(value), depth, false, remaining);
      budget.left = remaining.left;
      values.set(key, [scope, slot.id, slot.version, encoded]);
    },
    seal(boundaries) {
      if (sealed) throw new Error('Snapshot is sealed');
      const names = [...boundaryIds(boundaries)];
      const payload = JSON.stringify([1, root, generation, names, [...values.values()]]).replace(
        /[<>&\u2028\u2029]/g,
        (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
      );
      checkBytes(payload, bytes);
      sealed = true;
      values.clear();
      return payload;
    },
  };
}
/** Create a client or server-render registry with a single current generation.
 * @param schema - Root identity, allowed codecs and size/depth bounds.
 * @returns An explicitly disposable registry.
 */
export function createHydrationRegistry(schema: TransferSchema): HydrationRegistry {
  const { byId, bytes, depth } = schemaParts(schema);
  const root = schema.root;
  let active: { generation: string; clear: () => void } | undefined,
    disposed = false;
  return {
    open(generation, payload) {
      if (disposed || active?.generation === generation)
        throw new Error('Inactive or repeated snapshot generation');
      id(generation);
      if (typeof payload !== 'string' || !payload.length)
        throw new Error('Missing snapshot payload');
      checkBytes(payload, bytes);
      const parsed: unknown = JSON.parse(payload);
      if (
        !Array.isArray(parsed) ||
        parsed.length !== 5 ||
        parsed[0] !== 1 ||
        parsed[1] !== root ||
        parsed[2] !== generation ||
        !Array.isArray(parsed[4])
      )
        throw new Error('Snapshot identity mismatch');
      const pending = boundaryIds(parsed[3]),
        values = new Map<string, unknown>(),
        budget = { left: bytes };
      for (const row of parsed[4]) {
        if (!Array.isArray(row) || row.length !== 4) throw new Error('Invalid snapshot row');
        const [scope, field, version, encoded] = row;
        id(scope);
        id(field);
        const slot = byId.get(field),
          key = JSON.stringify([scope, field]);
        if (!slot || slot.version !== version || values.has(key))
          throw new Error('Invalid snapshot field identity');
        const value = copyValue(encoded, depth, false, budget);
        values.set(key, copyValue(slot.decode(value), depth, true, { left: bytes }));
      }
      const clear = () => {
        pending.clear();
        values.clear();
      };
      active?.clear();
      active = { generation, clear };
      return {
        read<T>(scope: string, slot: TransferSlot<T>) {
          const key = JSON.stringify([scope, slot.id]);
          if (byId.get(slot.id) !== slot || !values.has(key))
            throw new Error('Missing scoped snapshot field');
          return values.get(key) as T;
        },
        complete(boundary) {
          if (pending.delete(boundary) && !pending.size) clear();
        },
        get pending() {
          return pending.size;
        },
      };
    },
    dispose() {
      disposed = true;
      active?.clear();
      active = undefined;
    },
  };
}
/** Approved arbitrary-precision integer field using a tagged, canonical decimal representation.
 * @param field - Stable scoped field identifier.
 * @returns A codec that validates the tag and decimal grammar before constructing a bigint.
 */
export function bigintSlot(field: string): TransferSlot<bigint> {
  id(field);
  return Object.freeze({
    id: field,
    version: 1,
    encode(value: bigint) {
      if (typeof value !== 'bigint') throw new Error('Expected bigint');
      return ['bigint', value.toString()];
    },
    decode(input: unknown) {
      if (
        !Array.isArray(input) ||
        input.length !== 2 ||
        input[0] !== 'bigint' ||
        typeof input[1] !== 'string' ||
        !/^(?:0|-?[1-9]\d*)$/.test(input[1])
      )
        throw new Error('Invalid tagged bigint');
      return BigInt(input[1]);
    },
  });
}
