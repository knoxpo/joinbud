/**
 * Describe a Mermaid flowchart, sequence diagram or state diagram as a Markdown list, for readers
 * that cannot see the drawing. A line the parser does not recognise is kept as written, so no
 * statement of the diagram is dropped.
 */
export function describeDiagram(source: string) {
  const [kind = '', ...lines] = source
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const sequence = kind.startsWith('sequenceDiagram');
  const state = kind.startsWith('stateDiagram');
  const labels = new Map<string, string>();
  const clean = (text: string) =>
    text
      .replace(/<br\s*\/?>/g, ' ')
      .replace(/^["'\s]+|["'\s]+$/g, '')
      .replace(/\s+/g, ' ');
  /** `id[Label]`, `id(Label)` or `id{Label}` names a node once; later lines use the bare id. */
  const node = (text: string, end: 'start' | 'end') => {
    const raw = text.trim();
    if (raw === '[*]') return end;
    const shaped = raw.match(/^([\w.-]+)\s*[[({>]+\s*(.+?)\s*[\])}]+$/s);
    if (shaped) labels.set(shaped[1], clean(shaped[2]));
    const id = shaped?.[1] ?? raw;
    return labels.get(id) ?? clean(id);
  };
  const edge =
    /^(.+?)\s*(?:--\s*([^->|][^>|]*?)\s*-->|-\.\s*(.+?)\s*\.->|(?:-->|---|==>|-\.->)\s*(?:\|(.+?)\|)?)\s*(.+)$/;
  /** One flowchart or state line, which may chain several edges and fan out with `&`. */
  function edges(line: string): string[] {
    const match = line.match(edge);
    if (!match) return [];
    const [, from, before, dotted, piped, rest] = match;
    const next = rest.match(edge)?.[1] ?? rest;
    // A state transition carries its event after the target: `Idle --> Loading: fetch`.
    const [target, event] = state ? next.split(/:\s*(.*)/s) : [next];
    const label = clean(before ?? dotted ?? piped ?? event ?? '');
    const out = from
      .split(' & ')
      .flatMap((a) =>
        target
          .split(' & ')
          .map((b) => `${node(a, 'start')} → ${node(b, 'end')}${label ? ` (${label})` : ''}`),
      );
    return rest.match(edge) ? [...out, ...edges(rest)] : out;
  }
  const out: string[] = [];
  // Names declared anywhere in the diagram apply to every line, so collect them first.
  for (const line of lines) {
    const participant = line.match(/^(?:participant|actor)\s+(\S+)\s+as\s+(.+)$/);
    const named = line.match(/^state\s+"(.+)"\s+as\s+(\S+)$/);
    if (participant) labels.set(participant[1], clean(participant[2]));
    if (named) labels.set(named[2], clean(named[1]));
    if (!sequence)
      for (const [, id, label] of line.matchAll(/([\w.-]+)\s*[[({]+\s*"?([^\])}"|]+)"?\s*[\])}]+/g))
        labels.set(id, clean(label));
  }
  for (const line of lines) {
    if (
      /^(?:participant|actor|direction|end|autonumber|activate|deactivate|rect|classDef|class|style|linkStyle|state\s+".+"\s+as)\b/.test(
        line,
      )
    )
      continue;
    const message = sequence && line.match(/^(\S+?)\s*(--?)(?:>>|>|x|\))\s*(\S+?)\s*:\s*(.+)$/);
    const note = line.match(/^[Nn]ote\s+(?:over|left of|right of)\s+([^:]+):\s*(.+)$/);
    const group = line.match(/^(subgraph|alt|else|opt|loop|par|and|critical|break)\b\s*(.*)$/);
    const described = !sequence && line.match(/^([\w.-]+)\s*:\s*(.+)$/);
    if (message) {
      const [, from, dashes, to, text] = message;
      const name = (id: string) => labels.get(id) ?? id;
      out.push(`${name(from)} → ${name(to)}${dashes === '--' ? ' (reply)' : ''}: ${clean(text)}`);
    } else if (note) {
      const about = note[1].split(',').map((id) => labels.get(id.trim()) ?? id.trim());
      out.push(`Note on ${about.join(' and ')}: ${clean(note[2])}`);
    } else if (group) {
      const name = clean(group[2].replace(/^[\w.-]+\s*\[(.+)\]$/, '$1'));
      out.push(`${group[1] === 'subgraph' ? 'Group' : group[1]}${name ? `: ${name}` : ''}`);
    } else if (edge.test(line)) out.push(...edges(line));
    else if (described)
      out.push(`${labels.get(described[1]) ?? described[1]}: ${clean(described[2])}`);
    else if (/^[\w.-]+\s*[[({>]/.test(line)) node(line, 'start');
    else out.push(line);
  }
  const title = sequence ? 'Sequence' : state ? 'States' : 'Diagram';
  return `${title}:\n\n${out.map((line, index) => (sequence ? `${index + 1}. ` : '- ') + line).join('\n')}`;
}
