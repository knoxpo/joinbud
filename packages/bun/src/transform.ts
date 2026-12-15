/** Source rewriting shared by the Bun plugin. Internal: not part of the package's public API. */

import type { SourceEdit } from '@joinbud/compiler';

/**
 * Splice native edits, whose offsets count UTF-8 bytes, into JavaScript source text.
 * @param source - The source the compiler analyzed.
 * @param edits - Non-overlapping edits from a transform result.
 * @returns The edited source. Throws if an offset falls inside a multi-byte character.
 */
export function applyEdits(source: string, edits: readonly SourceEdit[]): string {
  if (!edits.length) return source;
  const targets = new Set(edits.flatMap((e) => [e.start, e.end]));
  const offsets = new Map<number, number>();
  let byte = 0;
  let index = 0;
  for (const char of source) {
    if (targets.has(byte)) offsets.set(byte, index);
    byte += Buffer.byteLength(char);
    index += char.length;
  }
  offsets.set(byte, index);
  const spans = edits.map((e) => {
    const start = offsets.get(e.start);
    const end = offsets.get(e.end);
    if (start === undefined || end === undefined)
      throw new Error('Native edit crosses a UTF-8 boundary');
    return { start, end, text: e.text };
  });
  // Apply from the end so earlier offsets stay valid; insertions at one point keep their order.
  let result = source;
  for (const span of spans
    .map((span, order) => ({ ...span, order }))
    .sort((a, b) => b.start - a.start || b.end - a.end || b.order - a.order))
    result = result.slice(0, span.start) + span.text + result.slice(span.end);
  return result;
}

/**
 * Pick the target's route policy module in the generated route file. Vite does the same per
 * environment, so client bundles never import server-only guards or resolvers.
 * @param code - The text of `.joinbud/routes.ts`.
 * @param environment - The environment being bundled.
 * @returns The route file with the target's policy import, or `code` unchanged without a marker.
 */
export function selectRoutePolicies(code: string, environment: 'client' | 'ssr'): string {
  const marker =
    /^\/\/ Joinbud target policies (.+)\nconst requiresRouteData = false;\nconst targetPolicies: [^\n]+$/m.exec(
      code,
    );
  if (!marker) return code;
  const client = environment === 'client';
  const target = client ? 'client' : 'server';
  const modules = JSON.parse(marker[1]);
  const path = modules[target];
  if (
    path !== undefined &&
    (typeof path !== 'string' || !path.startsWith('../') || !path.endsWith(`.${target}.ts`))
  )
    throw Error('Invalid generated policy module');
  return (
    code.slice(0, marker.index) +
    `const requiresRouteData = ${client && Boolean(modules.server)};\n` +
    (path
      ? `import {policies as targetPolicies} from ${JSON.stringify(path)};`
      : 'const targetPolicies = {};') +
    code.slice(marker.index + marker[0].length)
  );
}

const inspectFlag = /\bimport\.meta\.env\??\.JOINBUD_INSPECT\b/g;

/**
 * Replace `import.meta.env.JOINBUD_INSPECT` with a constant. Vite substitutes `import.meta.env`
 * at build time; Bun does not, so without this the inspection branches stay in the bundle.
 * @param code - JavaScript or TypeScript source.
 * @param inspect - Whether inspection hooks stay enabled.
 * @returns The source with each flag read replaced by `true` or `false`.
 */
export function setInspectFlag(code: string, inspect: boolean): string {
  return code.replace(inspectFlag, String(inspect));
}
