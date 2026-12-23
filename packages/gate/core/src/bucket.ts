import { utf8Length } from './json.js';

/** Identifier of the frozen bucketing algorithm. It is part of the hashed input. */
export const bucketAlgorithm = 'fnv1a32-fmix32-v1';

/** Kind of identity a rollout is assigned by. */
export type IdentityKind = 'subjectId' | 'anonymousId' | 'tenantId';

const step = (hash: number, byte: number) => Math.imul(hash ^ byte, 0x01000193);

/** Hash one length-prefixed UTF-8 field. TextEncoder is a host API, so encoding is done here. */
function field(start: number, text: string): number {
  const length = utf8Length(text);
  let hash = start;
  for (const shift of [24, 16, 8, 0]) hash = step(hash, (length >>> shift) & 0xff);
  for (let i = 0; i < text.length; i++) {
    const point = text.codePointAt(i) as number;
    if (point < 0x80) {
      hash = step(hash, point);
      continue;
    }
    if (point < 0x800) hash = step(hash, 0xc0 | (point >> 6));
    else {
      if (point < 0x10000) hash = step(hash, 0xe0 | (point >> 12));
      else {
        hash = step(hash, 0xf0 | (point >> 18));
        hash = step(hash, 0x80 | ((point >> 12) & 0x3f));
        i++;
      }
      hash = step(hash, 0x80 | ((point >> 6) & 0x3f));
    }
    hash = step(hash, 0x80 | (point & 0x3f));
  }
  return hash;
}

/**
 * Map an identity to a stable bucket in 0..9999.
 *
 * FNV-1a alone correlates across rollout keys for sequential identifiers, so the murmur3
 * finalizer mixes its result (ADR-36). Not cryptographic and not a security boundary.
 */
export function bucket(
  project: string,
  environment: string,
  key: string,
  salt: string,
  kind: IdentityKind,
  identity: string,
): number {
  let hash = 0x811c9dc5;
  for (const text of [bucketAlgorithm, project, environment, key, salt, kind, identity])
    hash = field(hash, text);
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return Math.floor(((hash >>> 0) * 10_000) / 2 ** 32);
}
