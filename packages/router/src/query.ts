import type { QueryCodec } from './model.js';

/** Retain field names and their individual input and output contracts.
 * @typeParam Fields - Named codecs for a route or shared group of routes.
 * @param fields - One codec per decoded URL key.
 * @returns A frozen table preserving the supplied codec identities.
 */
export function defineQuery<
  const Fields extends Readonly<Record<string, QueryCodec<never, unknown>>>,
>(fields: Fields): Readonly<Fields> {
  return Object.freeze({ ...fields });
}

function scalar<T>(
  decode: (field: string) => T,
  encode: (value: T) => string,
  fallback: T,
): QueryCodec<T, T> {
  const canonical = encode(fallback);
  return Object.freeze({
    parse(fields: readonly string[]) {
      if (fields.length > 1) throw Error('Repeated scalar');
      return fields.length ? decode(fields[0]) : fallback;
    },
    serialize(value: T) {
      const text = encode(value);
      return text === canonical ? [] : [text];
    },
  });
}

/** Standard URL codecs for scalar and repeated fields. */
export const query = Object.freeze({
  /** Encode bounded decimal safe integers and omit the selected default.
   * @param options - Required default and optional inclusive bounds.
   */
  integer(options: {
    readonly default: number;
    readonly min?: number;
    readonly max?: number;
  }): QueryCodec<number, number> {
    const { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = options;
    function check(n: number) {
      if (!Number.isSafeInteger(n) || n < min || n > max)
        throw Error('Expected bounded safe integer');
      return n;
    }
    check(min);
    check(max);
    return scalar(
      (text) => {
        if (!/^-?(0|[1-9]\d*)$/.test(text)) throw Error('Expected decimal integer');
        return check(Number(text));
      },
      (value) => String(check(value)),
      options.default,
    );
  },
  /** Restrict URL and application values to the same literal set.
   * @typeParam Value - Allowed literal string union.
   * @param choices - Accepted values in the URL.
   * @param options - Default used when the key is absent.
   */
  enum<const Value extends string>(
    choices: readonly Value[],
    options: { readonly default: NoInfer<Value> },
  ): QueryCodec<Value, Value> {
    const allowed = new Set<string>(choices);
    function check(text: string): Value {
      if (!allowed.has(text)) throw Error('Unknown query choice');
      return text as Value;
    }
    return scalar<Value>(check, check, options.default);
  },
  /** Preserve repeated string values in URL order, including empty entries.
   * @returns An immutable list codec with an empty-list default.
   */
  repeated(): QueryCodec<readonly string[], readonly string[]> {
    function copy(values: readonly string[]) {
      if (!Array.isArray(values) || Array.from(values).some((value) => typeof value !== 'string'))
        throw Error('Expected strings');
      return Object.freeze([...values]);
    }
    return Object.freeze({ parse: copy, serialize: copy });
  },
});
