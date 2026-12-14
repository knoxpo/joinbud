/** One decoded query field. Repeated keys preserve their relative value order. */
export type QueryPair = readonly [name: string, value: string];

/** Placement and stable ID of every matched ancestor, including pathless ancestors. */
export type OwnerTrail = readonly (readonly [edge: string | null, id: string])[];

/** One named outlet's owning route trail, local name, and decoded relative path. */
export type OutletBranch = readonly [owner: OwnerTrail, name: string, segments: readonly string[]];

/** Fully decoded root-relative URL state for one application router. */
export interface RouteUrl {
  /** Decoded primary segments. Encoded slashes inside a segment remain data. */
  readonly primary: readonly string[];
  /** Ordinary application query fields, excluding the reserved outlet envelope. */
  readonly queryPairs: readonly QueryPair[];
  /** Independently addressed named branches, in canonical ancestor-first order after parsing. */
  readonly outlets: readonly OutletBranch[];
  /** Decoded anchor or null. Servers never receive browser fragments in HTTP requests. */
  readonly fragment: string | null;
}

/** A rejected URL, route declaration or target with a stable machine-readable reason. */
export class RouteError extends Error {
  /** Creates a routing error.
   * @param code - Stable classification used by callers.
   * @param details - Optional location or route information for diagnostics.
   */
  constructor(
    readonly code: string,
    details = '',
  ) {
    super(details ? `${code}: ${details}` : code);
    this.name = 'RouteError';
  }
}

export function reject(code: string, details?: string): never {
  throw new RouteError(code, details);
}

export const reserved = '__jb_outlet';
/** Longest accepted raw or canonical root-relative URL, in UTF-16 code units. */
export const maxUrlLength = 8192;
/** Deepest accepted named-branch owner trail. */
export const maxOwnerDepth = 32;

function scalar(value: unknown): asserts value is string {
  if (typeof value !== 'string') reject('invalid-character');
  for (const c of value) {
    const n = c.codePointAt(0) as number;
    if (n < 32 || n === 127 || (n >= 0xd800 && n <= 0xdfff)) reject('invalid-character');
  }
}

export function checkSegment(value: unknown): asserts value is string {
  scalar(value);
  if (!value) reject('empty-path-segment');
  if (value === '.' || value === '..') reject('dot-segment');
  if (value.includes('\\')) reject('invalid-character');
}

function encode(value: string) {
  scalar(value);
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function decode(raw: string, form = false) {
  if (/%(?![\da-fA-F]{2})/.test(raw)) reject('invalid-escape');
  let value: string;
  try {
    value = decodeURIComponent(form ? raw.replaceAll('+', ' ') : raw);
  } catch {
    return reject('invalid-utf8');
  }
  scalar(value);
  return value;
}

function split(text: string, delimiter: string): [string, string] {
  const index = text.indexOf(delimiter);
  return index < 0 ? [text, ''] : [text.slice(0, index), text.slice(index + 1)];
}

// For well-formed scalar strings, code-point order equals unsigned UTF-8 byte order.
function compare(a: string, b: string) {
  let i = 0;
  while (i < a.length && i < b.length) {
    const x = a.codePointAt(i) as number,
      y = b.codePointAt(i) as number;
    if (x !== y) return x - y;
    i += x > 0xffff ? 2 : 1;
  }
  return a.length - b.length;
}

function verifyBranch(raw: unknown): asserts raw is OutletBranch {
  if (!Array.isArray(raw) || raw.length !== 3) reject('invalid-outlet-record');
  const [trail, name, parts] = raw;
  if (!Array.isArray(trail) || typeof name !== 'string' || !name || !Array.isArray(parts))
    reject('invalid-outlet-record');
  scalar(name);
  for (const entry of trail) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 2 ||
      typeof entry[1] !== 'string' ||
      !entry[1] ||
      (entry[0] !== null && (typeof entry[0] !== 'string' || !entry[0]))
    )
      reject('invalid-outlet-record');
    scalar(entry[1]);
    if (entry[0] !== null) scalar(entry[0]);
  }
  for (const p of parts) checkSegment(p);
}

function ordered(url: RouteUrl): RouteUrl {
  for (const p of url.primary) checkSegment(p);
  for (const [key, value] of url.queryPairs) {
    if (!key) reject('empty-query-key');
    if (key === reserved) reject('reserved-query-key');
    scalar(key);
    scalar(value);
  }
  const used = new Set<string>();
  for (const branch of url.outlets) {
    verifyBranch(branch);
    if (branch[0].length > maxOwnerDepth) reject('outlet-too-deep');
    const address = JSON.stringify([branch[0], branch[1]]);
    if (used.has(address)) reject('duplicate-outlet');
    used.add(address);
  }
  if (url.fragment !== null) scalar(url.fragment);
  const pairs = url.queryPairs
    .map(([key, value]) => Object.freeze([key, value] as const))
    .sort((a, b) => compare(a[0], b[0]));
  const outlets = url.outlets
    .map(([owner, name, parts]) =>
      Object.freeze([
        Object.freeze(owner.map(([edge, id]) => Object.freeze([edge, id] as const))),
        name,
        Object.freeze([...parts]),
      ] as const),
    )
    .sort(
      (a, b) =>
        a[0].length - b[0].length ||
        compare(JSON.stringify(a[0]), JSON.stringify(b[0])) ||
        compare(a[1], b[1]),
    );
  return Object.freeze({
    primary: Object.freeze([...url.primary]),
    queryPairs: Object.freeze(pairs),
    outlets: Object.freeze(outlets),
    fragment: url.fragment || null,
  });
}

/** Parse and canonicalize a raw root-relative request target. Malformed input throws RouteError.
 * @param target - Raw path, query and optional fragment before forgiving URL normalization.
 * @returns Decoded URL state with ordinary fields and named branch order normalized.
 */
export function parseRouteUrl(target: string): RouteUrl {
  if (!/^\/(?!\/)/.test(target)) reject('root-relative-required');
  if (target.length > maxUrlLength) reject('url-too-long');
  scalar(target);
  if (/[ \\]/.test(target)) reject('invalid-character');
  const [pathQuery, fragment] = split(target, '#'),
    [path, query] = split(pathQuery, '?');
  const segments = path.slice(1).split('/');
  if (segments.at(-1) === '') segments.pop();
  const queryPairs: QueryPair[] = [],
    outlets: OutletBranch[] = [];
  for (const field of query ? query.split('&') : []) {
    if (!field) reject('empty-query-field');
    const [rawKey, rawValue] = split(field, '='),
      key = decode(rawKey, true),
      value = decode(rawValue, true);
    if (key !== reserved) queryPairs.push([key, value]);
    else {
      let entry: unknown;
      try {
        entry = JSON.parse(value);
      } catch {
        return reject('invalid-outlet-record');
      }
      verifyBranch(entry);
      outlets.push(entry);
    }
  }
  return ordered({
    primary: segments.map((s) => decode(s)),
    queryPairs,
    outlets,
    fragment: decode(fragment) || null,
  });
}

/** Encode a complete plan in canonical form using strict UTF-8 component escaping.
 * @param state - Decoded paths, raw application fields, branch assignments and anchor.
 * @returns A root-relative string that can be parsed back into the same canonical state.
 */
export function serializeRouteUrl(state: RouteUrl): string {
  const { primary, queryPairs, outlets, fragment } = ordered(state);
  const fields = [
    ...queryPairs.map(([k, v]) => `${encode(k)}=${encode(v)}`),
    ...outlets.map((row) => `${reserved}=${encode(JSON.stringify(row))}`),
  ];
  const href = `/${primary.map(encode).join('/')}${fields.length ? `?${fields.join('&')}` : ''}${fragment ? `#${encode(fragment)}` : ''}`;
  if (href.length > maxUrlLength) reject('url-too-long');
  return href;
}
