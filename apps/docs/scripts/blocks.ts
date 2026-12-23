import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Block, BlockGroup } from '../src/model';
import { docsDir } from './program';

/**
 * Illustrations of a guide, written in its Markdown:
 *
 * - A `layers` or `steps` code fence with a title. `# Name | note` starts a group, `# * Name`
 *   highlights it, and `- [Part](guide.md): text` or `- Part: text` adds a part to it.
 * - `::demo name Caption.` shows `src/demos/<name>.tsx`. The caption says what the reader can
 *   learn from it, because readers of the Markdown twin get only the caption.
 */
const pattern = /^\x60{3}(layers|steps) (.+)\n([\s\S]+?)\n\x60{3}$|^::demo ([\w-]+) (.+)$/gm;

function groups(source: string, title: string, path: string): BlockGroup[] {
  const out: BlockGroup[] = [];
  for (const line of source.split('\n').filter((text) => text.trim())) {
    const group = /^# (\* )?([^|]+?)(?: \| (.+))?$/.exec(line);
    const part = /^- (?:\[([^\]]+)\]\(([^)\s]+)\)|([^:]+))(?:: (.+))?$/.exec(line);
    if (group) out.push({ name: group[2], note: group[3], primary: !!group[1], parts: [] });
    else if (part && out.length)
      out.at(-1)?.parts.push({ name: part[1] ?? part[3], href: part[2], text: part[4] ?? '' });
    else throw new Error(`Malformed line "${line}" in block "${title}" of ${path}`);
  }
  return out;
}

/** Take the illustrations out of a guide, leaving `::jb-block <index>` where each one stood. */
export function extractBlocks(body: string, path: string) {
  const blocks: Block[] = [];
  const text = body.replace(pattern, (_, kind, title, source, demo, caption) => {
    if (demo && !existsSync(join(docsDir, 'src/demos', `${demo}.tsx`)))
      throw new Error(`Unknown demo ${demo} in ${path}`);
    blocks.push(
      demo
        ? { kind: 'demo', name: demo, title: caption }
        : { kind, title, groups: groups(source, title, path) },
    );
    return `::jb-block ${blocks.length - 1}`;
  });
  const malformed = /^(?:::demo|\x60{3}(?:layers|steps)\b).*$/m.exec(text);
  if (malformed) throw new Error(`Malformed illustration "${malformed[0]}" in ${path}`);
  return { text, blocks };
}

/** One illustration as Markdown, for agents, search and readers without the site. */
export function describeBlock(block: Block) {
  if (block.kind === 'demo') return `Interactive on the website: ${block.title}`;
  const lines = block.groups.flatMap((group, index) => [
    `${block.kind === 'steps' ? `${index + 1}.` : '-'} **${group.name}**${group.note ? `: ${group.note}` : ''}`,
    ...group.parts.map(
      (part) =>
        `   - ${part.href ? `[${part.name}](${part.href})` : part.name}${part.text ? `: ${part.text}` : ''}`,
    ),
  ]);
  const order = block.kind === 'layers' ? ', from top to bottom' : '';
  return `${block.title}${order}:\n\n${lines.join('\n')}`;
}

/** Put descriptions where {@link extractBlocks} left its markers. */
export const describeBlocks = (body: string, blocks: Block[]) =>
  body.replace(/^::jb-block (\d+)$/gm, (_, index) => describeBlock(blocks[index]));

/** Turn the rendered markers into comments that the page splits on, as `codeTabs` does. */
export const embedBlocks = (html: string, blocks: Block[]) =>
  html.replace(
    /<p>::jb-block (\d+)<\/p>/g,
    // Encoding leaves no `>`, so the data cannot end the comment.
    (_, index) => `<!--jb-block:${encodeURIComponent(JSON.stringify(blocks[index]))}-->`,
  );
