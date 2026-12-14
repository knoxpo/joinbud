const marker = /^[ \t]*\/\/ #(region|endregion)\b[ \t]*([\w-]*)[ \t]*$/;

function dedent(lines: string[]) {
  const indent = Math.min(
    ...lines.filter((line) => line.trim()).map((line) => /^[ \t]*/.exec(line)?.[0].length ?? 0),
  );
  return lines
    .map((line) => line.slice(Number.isFinite(indent) ? indent : 0))
    .join('\n')
    .trim();
}

/**
 * Named teaching regions of a checked example, marked with `// #region name` and `// #endregion`.
 * Verification code stays outside the regions, so guides show only what a reader needs.
 */
export function exampleRegions(code: string, file = 'example') {
  const regions = new Map<string, string>();
  let open: { name: string; lines: string[] } | undefined;
  for (const [index, line] of code.split('\n').entries()) {
    const match = marker.exec(line);
    if (!match) {
      open?.lines.push(line);
      continue;
    }
    const [, kind, name] = match;
    if (kind === 'region') {
      if (open) throw new Error(`Nested region ${name} at ${file}:${index + 1}`);
      if (!name) throw new Error(`Unnamed region at ${file}:${index + 1}`);
      if (regions.has(name)) throw new Error(`Duplicate region ${name} in ${file}`);
      open = { name, lines: [] };
    } else {
      if (!open) throw new Error(`Unmatched #endregion at ${file}:${index + 1}`);
      regions.set(open.name, dedent(open.lines));
      open = undefined;
    }
  }
  if (open) throw new Error(`Unclosed region ${open.name} in ${file}`);
  return regions;
}

/** The example source without region markers, as shown on its own page. */
export function withoutMarkers(code: string) {
  return code
    .split('\n')
    .filter((line) => !marker.test(line))
    .join('\n');
}

/** The first region that uses `name` as an identifier, for "Usage" on API pages. */
export function regionUsing(regions: ReadonlyMap<string, string>, name: string) {
  const word = new RegExp(`(?<![\\w$])${name.replace(/[$]/g, '\\$')}(?![\\w$])`);
  for (const [region, code] of regions) if (word.test(code)) return { region, code };
  return undefined;
}
