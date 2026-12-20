import type { ApiMember } from '../src/model';

interface LinkEntry extends ApiMember {
  packageName: string;
  members: ApiMember[];
}

/** Resolve TSDoc links against package-local names, qualified exports and their members. */
export function checkLinks(entries: LinkEntry[]) {
  const symbols = new Set<string>();
  for (const entry of entries) {
    const id = `${entry.packageName}!${entry.name}`;
    symbols.add(id);
    for (const member of entry.members) symbols.add(`${id}.${member.name}`);
  }
  for (const entry of entries) {
    for (const item of [entry, ...entry.members]) {
      const text = [item.description, ...item.notes].join('\n');
      for (const match of text.matchAll(/\{@link\s+([^\s|}]+)/g)) {
        const target = match[1];
        if (/^https?:\/\//.test(target)) continue;
        const qualified = target.includes('!') ? target : `${entry.packageName}!${target}`;
        if (!symbols.has(qualified))
          throw new Error(`Unresolved API link ${target} on ${entry.name}`);
      }
    }
  }
}
