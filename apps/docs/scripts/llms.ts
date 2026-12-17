import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { markdownPath, type ReferencePage, type SyntaxToken } from '../src/model';

/**
 * Public address of the deployed site without a trailing slash: `DOCS_URL` in the Pages workflow.
 * Local builds fall back to the base path, which leaves every link root-relative.
 */
const site = (process.env.DOCS_URL || process.env.DOCS_BASE || '').replace(/\/$/, '');

const summary =
  'Joinbud is an application suite for TypeScript: signals, scoped dependency injection, recursive forms, cancellable resources, a typed router, streaming SSR and a native compiler, CLI and language server. The core packages are framework-agnostic and run on Node.js 20+ and Bun; React is the first renderer they support.';

/** Sections an agent can skip when it only needs to use Joinbud. */
const optional = new Set(['Contributing', 'Releases']);

const text = (tokens: SyntaxToken[]) => tokens.map((token) => token.text).join('');
const fence = (code: string, lang = 'ts') => `\`\`\`${lang}\n${code.trimEnd()}\n\`\`\``;
const link = (url: string) => `${site}${markdownPath(url.replace(/\/$/, ''))}`;
const list = (title: string, items: Array<{ name: string; description: string }> = []) =>
  items.length
    ? [`## ${title}`, items.map((item) => `- \`${item.name}\`: ${item.description}`).join('\n')]
    : [];

/** One page as Markdown: the authored guide, or the same facts the site renders for an API entry. */
function markdown(page: ReferencePage, guide: string | undefined, titles: Map<string, string>) {
  if (guide)
    return guide
      .replace(/\]\((\/docs[^)#\s]*)/g, (_, url: string) => `](${link(url)}`)
      .replace(/\]\(\/figures\//g, `](${site}/figures/`);
  const parts = [`# ${page.title}`, page.description];
  const links = (urls: string[]) =>
    urls.map((url) => `- [${titles.get(url) ?? url}](${link(url)})`).join('\n');
  if (page.cards)
    parts.push(
      page.cards
        .map((card) => `- [${card.title}](${link(card.url)}): ${card.description}`)
        .join('\n'),
    );
  else if (page.tabs)
    for (const tab of page.tabs) parts.push(`**${tab.label}**`, fence(text(tab.code), 'tsx'));
  else {
    if (page.packageName) parts.push(`Import from \`${page.packageName}\`.`);
    parts.push(fence(text(page.code), page.source?.endsWith('.tsx') ? 'tsx' : 'ts'));
  }
  parts.push(...list('Type parameters', page.typeParams), ...list('Parameters', page.params));
  if (page.returns) parts.push('## Returns', page.returns);
  parts.push(...page.notes);
  for (const member of page.members)
    parts.push(`### ${member.name}`, member.description, fence(member.signature), ...member.notes);
  if (page.usage) parts.push('## Usage', fence(text(page.usage.code), 'tsx'));
  if (page.examples.length) parts.push('## Examples', links(page.examples));
  return parts.filter(Boolean).join('\n\n');
}

/** Guides first, then examples, then the API reference; pages keep their order inside a section. */
const rank = (page: ReferencePage) =>
  optional.has(page.section) ? 3 : page.html ? 0 : page.section === 'Examples' ? 1 : 2;

/**
 * Write the files agents read instead of the JavaScript site: `llms.txt` (an index of every page),
 * `llms-full.txt` (guides and API reference in one file) and one Markdown file beside each route.
 */
export async function writeLlms(
  pages: ReferencePage[],
  guides: ReadonlyMap<string, string>,
  output: string,
) {
  const titles = new Map(pages.map((page) => [page.url, page.title]));
  const sections = new Map<string, ReferencePage[]>();
  const full: string[] = [];
  for (const page of pages.toSorted((a, b) => rank(a) - rank(b))) {
    const body = markdown(page, page.source && guides.get(page.source), titles);
    const path = join(output, markdownPath(page.url));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${body}\n`);
    const name = optional.has(page.section) ? 'Optional' : page.section;
    sections.set(name, [...(sections.get(name) ?? []), page]);
    // Example sources are already embedded in the guides that teach them; the index links the rest.
    if (rank(page) % 2 === 0 && !page.cards) full.push(body);
  }
  const intro = [
    '# Joinbud',
    `> ${summary}`,
    `Every page of this documentation is also plain Markdown: add \`.md\` to its URL. [llms-full.txt](${site}/llms-full.txt) holds every guide and the whole API reference in one file.`,
  ];
  const index = [...sections].map(
    ([title, entries]) =>
      `## ${title}\n\n${entries
        .map((page) => `- [${page.title}](${link(page.url)}): ${page.description}`)
        .join('\n')}`,
  );
  await writeFile(join(output, 'llms.txt'), `${[...intro, ...index].join('\n\n')}\n`);
  await writeFile(
    join(output, 'llms-full.txt'),
    `${[`# Joinbud\n\n> ${summary}`, ...full].join('\n\n---\n\n')}\n`,
  );
}
