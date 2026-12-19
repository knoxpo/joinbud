const blockStart =
  /^(?: {4}|\t| {0,3}(?:#{1,6}(?:\s|$)|>|`{3,}|~{3,}|-+\s*$|=+\s*$|\d{1,9}\)\s|(?:\*\s*){3,}$|(?:-\s*){3,}$|(?:_\s*){3,}$))/;
const listItem = /^(?:([-+*])|(\d{1,9})\.) (.*)$/;
const escapable = /[!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~]/;

/** Text and the semantic tags supported by both editor and Markdown. */
export type MarkdownNode =
  | string
  | {
      tag: 'p' | 'br' | 'strong' | 'em' | 'ol' | 'ul' | 'li';
      children: MarkdownNode[];
      start?: number;
    };

function closingMarker(text: string, marker: string, from: number): number {
  for (
    let index = text.indexOf(marker, from);
    index !== -1;
    index = text.indexOf(marker, index + 1)
  ) {
    let start = index;
    while (start > from && text[start - 1] === '\\') start--;
    if ((index - start) % 2 === 0 && index > from && !/\s/.test(text[index - 1])) return index;
  }
  return -1;
}

function parseInline(text: string, depth = 0): MarkdownNode[] | undefined {
  if (depth > 12) return undefined;
  const result: MarkdownNode[] = [];
  let literal = '';
  const flush = () => {
    if (literal) result.push(literal);
    literal = '';
  };
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '\\' && escapable.test(text[index + 1] ?? '')) {
      literal += text[++index];
      continue;
    }
    // Leave syntax the visual editor cannot round-trip in Markdown mode.
    if ('[]`<>|'.includes(char) || text.startsWith('~~', index)) return undefined;
    if (char === '&' && /^&(?:#[xX]?[\da-fA-F]+|[a-zA-Z][a-zA-Z\d]+);/.test(text.slice(index)))
      return undefined;
    if ((char === '*' || char === '_') && !/\s/.test(text[index + 1] ?? ' ')) {
      let length = 1;
      while (text[index + length] === char) length++;
      if (length > 3) return undefined;
      const marker = char.repeat(length);
      const end = closingMarker(text, marker, index + length);
      if (end !== -1) {
        const word = /[\p{L}\p{N}]/u;
        if (
          char === '_' &&
          (word.test(text[index - 1] ?? '') || word.test(text[end + length] ?? ''))
        )
          return undefined;
        const nested = parseInline(text.slice(index + length, end), depth + 1);
        if (nested === undefined) return undefined;
        flush();
        if (length === 1) result.push({ tag: 'em', children: nested });
        else if (length === 2) result.push({ tag: 'strong', children: nested });
        else result.push({ tag: 'strong', children: [{ tag: 'em', children: nested }] });
        index = end + length - 1;
        continue;
      }
    }
    literal += char;
  }
  flush();
  return result;
}

/** Convert supported Markdown to text and semantic nodes for the editor. */
export function parseMarkdown(source: string): MarkdownNode[] | undefined {
  const lines = source.split(/\r\n?|\n/);
  const blocks: MarkdownNode[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index++;
      continue;
    }
    if (blockStart.test(line) || /^\s+\S/.test(line)) return undefined;

    const first = listItem.exec(line);
    if (first) {
      const ordered = first[2] !== undefined;
      const kind = ordered ? 'ol' : 'ul';
      const start = ordered && Number(first[2]) !== 1 ? Number(first[2]) : undefined;
      const items: MarkdownNode[] = [];
      while (index < lines.length) {
        const entry = listItem.exec(lines[index]);
        if (!entry || (entry[2] !== undefined) !== ordered) break;
        if (/^\[[ xX]\]/.test(entry[3])) return undefined;
        const item = parseInline(entry[3]);
        if (item === undefined) return undefined;
        items.push({ tag: 'li', children: item });
        index++;
      }
      if (lines[index]?.trim()) return undefined;
      blocks.push({ tag: kind, children: items, start });
      continue;
    }

    const paragraph: MarkdownNode[] = [];
    while (index < lines.length && lines[index].trim()) {
      if (
        blockStart.test(lines[index]) ||
        listItem.test(lines[index]) ||
        /^\s+\S/.test(lines[index])
      )
        return undefined;
      const content = parseInline(lines[index]);
      if (content === undefined) return undefined;
      if (paragraph.length) paragraph.push({ tag: 'br', children: [] });
      paragraph.push(...content);
      index++;
    }
    blocks.push({ tag: 'p', children: paragraph });
  }
  return blocks;
}

function escapeMarkdown(text: string): string {
  return text
    .replace(/[\\`*_[\]<>|~]/g, '\\$&')
    .replace(/&(?=(?:#[xX]?[\da-fA-F]+|[a-zA-Z][a-zA-Z\d]+);)/g, '\\&');
}

function literalBlockStarts(text: string): string {
  return text
    .replace(/(^|\n)(#{1,6}(?=\s)|[+-](?=\s)|-+(?=\s|$)|=+(?=\s|$))/g, '$1\\$2')
    .replace(/(^|\n)(\d{1,9})([.)])(?=\s)/g, '$1$2\\$3');
}

function inlineMarkdown(node: ChildNode): string {
  if (node.nodeType === 3) return escapeMarkdown(node.textContent ?? '');
  if (node.nodeType !== 1) return '';
  const element = node as HTMLElement;
  if (element.tagName === 'BR') return '\n';

  const content = Array.from(element.childNodes, inlineMarkdown).join('');
  const bold = element.tagName === 'B' || element.tagName === 'STRONG';
  const italic = element.tagName === 'I' || element.tagName === 'EM';
  if ((!bold && !italic) || !content.trim()) return content;
  const start = content.match(/^\s*/)?.[0] ?? '';
  const end = content.match(/\s*$/)?.[0] ?? '';
  const marker = bold ? '**' : '_';
  return `${start}${marker}${content.trim()}${marker}${end}`;
}

/** Serialize browser-created paragraphs, lists, and emphasis, ignoring presentation markup. */
export function htmlToMarkdown(editor: HTMLElement): string {
  const blocks: string[] = [];
  let inline = '';
  const flush = () => {
    if (inline.trim()) blocks.push(literalBlockStarts(inline.trim()));
    inline = '';
  };

  function append(node: ChildNode) {
    const element = node.nodeType === 1 ? (node as HTMLElement) : undefined;
    if (element?.tagName === 'P' || element?.tagName === 'DIV') {
      flush();
      // Browser list commands can insert semantic blocks inside an editing paragraph.
      Array.from(element.childNodes).forEach(append);
      flush();
    } else if (element?.tagName === 'UL' || element?.tagName === 'OL') {
      flush();
      const ordered = element.tagName === 'OL';
      const start = ordered ? ((element as HTMLOListElement).start ?? 1) : 0;
      const items = Array.from(element.children).filter(({ tagName }) => tagName === 'LI');
      if (items.length)
        blocks.push(
          items
            .map(
              (item, index) =>
                `${ordered ? `${start + index}.` : '-'} ${inlineMarkdown(item).trim().replaceAll('\n', ' ')}`,
            )
            .join('\n'),
        );
    } else {
      inline += inlineMarkdown(node);
    }
  }

  Array.from(editor.childNodes).forEach(append);
  flush();
  return blocks.join('\n\n');
}
