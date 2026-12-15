import {
  type Resource,
  type ResourcePolicy,
  type ResourceTransferPolicy,
  resource,
} from '@joinbud/resource';
import type { ReactiveScope } from '@joinbud/signals';
import { type ComputeCallOptions, onComputeGeneration } from './index.js';

/**
 * A compute result as a resource: recomputed when its parameters change.
 * @typeParam P - Argument the function takes.
 * @typeParam V - Value it resolves with.
 */
export interface ComputeResourceOptions<P, V> {
  /** Synchronous read of the arguments. Signals read here decide when to compute again. */
  params: () => P;
  /** A generated compute binding, or any function with its shape. */
  compute: (params: P, options?: ComputeCallOptions) => Promise<V>;
  /** Owner that activates and releases the resource. */
  owner?: ReactiveScope;
  /** Timing, retry and cache settings, as for any resource. */
  policy?: ResourcePolicy<P, V>;
  /** Run each computation in the shared compute worker. */
  background?: boolean;
  /**
   * Send the server's result to the browser so it is not computed again there. The value is
   * encoded with {@link encodeComputeValue} unless `encode` and `decode` are given.
   */
  transfer?: Omit<ResourceTransferPolicy<P, V>, 'encode' | 'decode'> &
    Partial<Pick<ResourceTransferPolicy<P, V>, 'encode' | 'decode'>>;
}

/**
 * Bind a compute function to the resource lifecycle. A compute call is asynchronous, so it
 * cannot be the body of a `computed`; this gives it status, the last value, cancellation of
 * superseded runs and server-to-browser transfer instead.
 * @typeParam P - Argument the function takes.
 * @typeParam V - Value it resolves with.
 * @param options - Parameters, the function, and optional owner, policy and transfer.
 * @returns A resource whose value is the latest result.
 */
export function computeResource<P, V>(options: ComputeResourceOptions<P, V>): Resource<V> {
  const { transfer, background } = options;
  const created = resource({
    owner: options.owner,
    params: options.params,
    policy: options.policy,
    // A newer run or a release aborts the signal, which stops a queued or background call.
    loader: ({ params, abortSignal }) =>
      options.compute(params, { signal: abortSignal, background }),
    transfer: transfer && {
      encode: encodeComputeValue,
      decode: decodeComputeValue as (payload: unknown) => V,
      ...transfer,
    },
  });
  // Development: when the compute module is rebuilt, a query is computed again with the new
  // code. It needs an owner so the subscription has an end.
  const { owner } = options;
  if (owner) {
    const stop = onComputeGeneration(() => {
      try {
        void created.refresh();
      } catch {
        // Not active: the next activation computes with the new module anyway.
      }
    });
    owner.onDispose(stop);
  }
  return created;
}

const TAG = '$joinbud';
const MAX_DEPTH = 64;

/**
 * Turn a compute value into plain JSON without losing anything: a bigint, bytes, NaN, an
 * infinity or negative zero becomes a tagged record that {@link decodeComputeValue} restores.
 * @param value - A value a compute function returned.
 * @returns JSON-safe data.
 */
export function encodeComputeValue(value: unknown): unknown {
  if (typeof value === 'bigint') return { [TAG]: 'bigint', value: value.toString() };
  if (typeof value === 'number')
    return Number.isFinite(value) && !Object.is(value, -0)
      ? value
      : { [TAG]: 'number', value: Object.is(value, -0) ? '-0' : String(value) };
  if (value instanceof Uint8Array) {
    // In pieces: spreading a large array into one call exceeds the engine's argument limit.
    let binary = '';
    for (let at = 0; at < value.length; at += 0x8000)
      binary += String.fromCharCode(...value.subarray(at, at + 0x8000));
    return { [TAG]: 'bytes', value: btoa(binary) };
  }
  if (Array.isArray(value)) return value.map(encodeComputeValue);
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encodeComputeValue(v)]));
  return value;
}

/**
 * Restore a value encoded by {@link encodeComputeValue}. The input is treated as untrusted:
 * anything that is not plain data, an unknown tag or excessive nesting is rejected.
 * @param payload - Parsed JSON from a transfer.
 * @returns The original compute value.
 */
export function decodeComputeValue(payload: unknown): unknown {
  const invalid = () => new TypeError('Invalid transferred compute value');
  function restore(value: unknown, depth: number): unknown {
    if (depth > MAX_DEPTH) throw invalid();
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw invalid();
      return value;
    }
    if (Array.isArray(value)) return value.map((item) => restore(item, depth + 1));
    if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype)
      throw invalid();
    const record = value as Record<string, unknown>;
    if (!Object.hasOwn(record, TAG))
      return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, restore(v, depth + 1)]));
    const text = record.value;
    if (typeof text !== 'string' || Object.keys(record).length !== 2) throw invalid();
    if (record[TAG] === 'bigint' && /^-?\d{1,20}$/.test(text)) return BigInt(text);
    if (record[TAG] === 'number' && ['NaN', 'Infinity', '-Infinity', '-0'].includes(text))
      return text === '-0' ? -0 : Number(text);
    if (record[TAG] === 'bytes' && /^[A-Za-z0-9+/]*={0,2}$/.test(text))
      return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    throw invalid();
  }
  return restore(payload, 0);
}
