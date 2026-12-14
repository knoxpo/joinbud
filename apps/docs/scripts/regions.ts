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

const identifiers = (code: string) => new Set(code.match(/[A-Za-z_$][\w$]*/g));

/** Keeps only the import specifiers the teaching code uses, so verification imports such as `node:assert` disappear. */
function usedImports(code: string, used: ReadonlySet<string>) {
  const kept: string[] = [];
  for (const [, clause, from] of code.matchAll(/^import\s+([\s\S]*?)\s+from\s+'([^']+)';$/gm)) {
    const typeOnly = clause.startsWith('type ');
    const rest = typeOnly ? clause.slice(5) : clause;
    const braces = /\{([\s\S]*)\}/.exec(rest);
    const named = (braces?.[1] ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .filter((part) =>
        used.has(
          part
            .split(/\s+as\s+/)
            .at(-1)
            ?.replace(/^type\s+/, '') ?? '',
        ),
      );
    const head = rest
      .replace(/\{[\s\S]*\}/, '')
      .replace(/,\s*$/, '')
      .trim();
    const local = head.replace(/^\*\s+as\s+/, '');
    const parts = [
      head && used.has(local) ? head : '',
      named.length ? `{ ${named.join(', ')} }` : '',
    ]
      .filter(Boolean)
      .join(', ');
    if (!parts) continue;
    const line = `import ${typeOnly ? 'type ' : ''}${parts} from '${from}';`;
    kept.push(
      line.length <= 100 || !named.length
        ? line
        : `import ${typeOnly ? 'type ' : ''}${head && used.has(local) ? `${head}, ` : ''}{\n${named.map((name) => `  ${name},`).join('\n')}\n} from '${from}';`,
    );
  }
  return kept;
}

/**
 * What an example page shows: the imports its teaching regions use, then the regions in order.
 * The verification below the regions stays in the file for CI and never reaches readers.
 */
export function teachingCode(code: string, file = 'example') {
  const regions = exampleRegions(code, file);
  if (!regions.size) throw new Error(`Example ${file} has no #region teaching code`);
  const body = [...regions.values()].join('\n\n');
  const imports = usedImports(code, identifiers(body));
  return imports.length ? `${imports.join('\n')}\n\n${body}` : body;
}

/** The first region that uses `name` as an identifier, for "Usage" on API pages. */
export function regionUsing(regions: ReadonlyMap<string, string>, name: string) {
  const word = new RegExp(`(?<![\\w$])${name.replace(/[$]/g, '\\$')}(?![\\w$])`);
  for (const [region, code] of regions) if (word.test(code)) return { region, code };
  return undefined;
}
