import { canonicalJson } from '@joinbud/features/schema';

/** SHA-256 of a document in canonical form, so that storage may reorder its fields. */
export async function hashOf(document: unknown): Promise<string> {
  const data = new TextEncoder().encode(canonicalJson(document));
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
