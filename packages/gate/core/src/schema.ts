import {
  type FeatureConfig,
  type TenantConfig,
  type Validation,
  validateConfig,
  validateTenantConfig,
} from './config.js';
import { checkManifest, type FeatureManifest } from './definitions.js';
import { type Issue, limits, utf8Length } from './json.js';

export { validateConfig, validateTenantConfig };

const reject = (code: Issue['code']): { ok: false; issues: readonly Issue[] } => ({
  ok: false,
  issues: Object.freeze([{ path: '', code }]),
});

/** Whether an object in valid JSON text repeats a field. `JSON.parse` silently keeps the last. */
function repeatedKey(text: string): boolean {
  const open: (Set<string> | undefined)[] = [];
  let key = '';
  // Not a regular expression: engines give up on long strings, and one of them does so silently.
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      const start = i++;
      while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      key = text.slice(start, i + 1);
    } else if (char === '{') open.push(new Set());
    else if (char === '[') open.push(undefined);
    else if (char === '}' || char === ']') open.pop();
    else if (char === ':') {
      const names = open.at(-1);
      const name = JSON.parse(key) as string;
      if (names?.has(name)) return true;
      names?.add(name);
    }
  }
  return false;
}

/**
 * Parse strict JSON text. Rejects oversized documents and repeated object fields, which
 * `JSON.parse` accepts.
 * @param text - Untrusted JSON text.
 * @returns The parsed value, or the problem found.
 */
export function parseJson(text: string): Validation<unknown> {
  if (text.length > limits.documentBytes || utf8Length(text) > limits.documentBytes)
    return reject('limit');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return reject('unsafe-json');
  }
  if (repeatedKey(text)) return reject('duplicate-key');
  return { ok: true, value };
}

/**
 * Parse and validate a manifest from JSON text.
 * @param text - Untrusted JSON text.
 * @returns A frozen manifest, or every problem found.
 */
export function parseManifest(text: string): Validation<FeatureManifest> {
  const parsed = parseJson(text);
  return parsed.ok ? validateManifest(parsed.value) : parsed;
}

/**
 * Validate a manifest that is already parsed.
 * @param input - Untrusted manifest.
 * @returns A frozen manifest, or every problem found.
 */
export function validateManifest(input: unknown): Validation<FeatureManifest> {
  const { manifest, check } = checkManifest(input);
  return manifest
    ? { ok: true, value: manifest }
    : { ok: false, issues: Object.freeze(check.issues) };
}

/**
 * Parse and validate project configuration from JSON text.
 * @param manifest - Definitions the configuration is for.
 * @param text - Untrusted JSON text.
 * @returns A frozen configuration, or every problem found.
 */
export function parseConfig(manifest: FeatureManifest, text: string): Validation<FeatureConfig> {
  const parsed = parseJson(text);
  return parsed.ok ? validateConfig(manifest, parsed.value) : parsed;
}

/**
 * Parse and validate tenant configuration from JSON text.
 * @param manifest - Definitions the configuration is for.
 * @param text - Untrusted JSON text.
 * @returns A frozen configuration, or every problem found.
 */
export function parseTenantConfig(
  manifest: FeatureManifest,
  text: string,
): Validation<TenantConfig> {
  const parsed = parseJson(text);
  return parsed.ok ? validateTenantConfig(manifest, parsed.value) : parsed;
}

/**
 * Serialize a manifest or configuration in a canonical form: fields sorted by name, no
 * whitespace. Equal documents produce equal text, so it can be hashed and compared.
 * @param value - Validated document.
 * @returns JSON text.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );
}
