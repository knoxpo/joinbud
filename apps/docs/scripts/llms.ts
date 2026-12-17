import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { markdownPath, type ReferencePage, type SyntaxToken } from '../src/model';
import { root } from './program';

/** Where the documentation is published. Links in a new project's `AGENTS.md` point here. */
export const publicSite = 'https://joinbud.knoxpo.com';

/**
 * Address of the site being built, without a trailing slash: `DOCS_URL` in the Pages workflow.
 * A published address is always written as https, whatever scheme the host reported. Local
 * builds fall back to the base path, which leaves every link root-relative.
 */
export const site = (process.env.DOCS_URL || process.env.DOCS_BASE || '')
  .replace(/\/$/, '')
  .replace(/^http:\/\/(?!localhost|127\.0\.0\.1)/, 'https://');

/** Largest full-text file, in bytes, so one file fits in an agent's context with room to work. */
export const fileLimit = 100_000;

/** The page agents should read first, and the `AGENTS.md` that `joinbud create` writes from it. */
const agentGuide = '/docs/agents';
const agentsTemplate = join(root, 'crates/joinbud-cli/templates/app/AGENTS.md');

const summary =
  'Joinbud is an application suite for TypeScript: signals, scoped dependency injection, recursive forms, cancellable resources, a typed router, streaming SSR and a native compiler, CLI and language server. The core packages are framework-agnostic and run on Node.js 20+ and Bun; React is the first renderer they support.';

/** Sections an agent can skip when it only needs to use Joinbud. */
const optional = new Set(['Contributing', 'Releases']);

const text = (tokens: SyntaxToken[]) => tokens.map((token) => token.text).join('');
const fence = (code: string, lang = 'ts') => `\`\`\`${lang}\n${code.trimEnd()}\n\`\`\``;
const link = (url: string, base = site) => `${base}${markdownPath(url.replace(/\/$/, ''))}`;
const list = (title: string, items: Array<{ name: string; description: string }> = []) =>
  items.length
    ? [`## ${title}`, items.map((item) => `- \`${item.name}\`: ${item.description}`).join('\n')]
    : [];
const entry = (page: ReferencePage) => `- [${page.title}](${link(page.url)}): ${page.description}`;

/** Point a guide's links at the Markdown pages of the site at `base`. */
const publish = (guide: string, base = site) =>
  guide.replace(/\]\((\/docs[^)#\s]*)/g, (_, url: string) => `](${link(url, base)}`);

/** One page as Markdown: the authored guide, or the same facts the site renders for an API entry. */
function markdown(page: ReferencePage, guide: string | undefined, titles: Map<string, string>) {
  if (guide) return publish(guide);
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

/** Pages of one topic, whose full text is published together. */
interface Topic {
  title: string;
  bodies: string[];
  pages: ReferencePage[];
}

/**
 * Write what agents read instead of the JavaScript site:
 *
 * - `llms.txt`: the agent guide, every guide and example, and the full-text files below.
 * - `llms-api.txt`: every exported symbol by package.
 * - `llms/<topic>.txt`: the full text of one topic or one package, each under {@link fileLimit}.
 * - `llms-full.txt`: every guide in one file, for tools that expect that name.
 * - one Markdown file beside each route.
 *
 * `agents` says what to do with the `AGENTS.md` template of `joinbud create`, which is the agent
 * guide with links to the published site: write it, check it is current, or leave it alone.
 */
export async function writeLlms(
  pages: ReferencePage[],
  guides: ReadonlyMap<string, string>,
  output: string,
  agents: 'write' | 'check' | 'skip',
) {
  const titles = new Map(pages.map((page) => [page.url, page.title]));
  const sections = new Map<string, ReferencePage[]>();
  const topics = new Map<string, Topic>();
  const packages = new Map<string, Topic>();
  const full: string[] = [];
  const add = (map: Map<string, Topic>, key: string, title: string) => {
    const topic = map.get(key) ?? { title, bodies: [], pages: [] };
    map.set(key, topic);
    return topic;
  };
  for (const page of pages.toSorted((a, b) => rank(a) - rank(b))) {
    const guide = page.source ? guides.get(page.source) : undefined;
    const body = markdown(page, guide, titles);
    const path = join(output, markdownPath(page.url));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${body}\n`);
    if (page.url === agentGuide && guide) await template(guide, agents);
    if (page.cards) continue;
    if (rank(page) === 2) {
      const name = page.packageName ?? page.section;
      const topic = add(
        packages,
        `api-${name.replace(/^@joinbud\//, '').replaceAll('/', '-')}`,
        name,
      );
      topic.pages.push(page);
      topic.bodies.push(body);
      continue;
    }
    const name = optional.has(page.section) ? 'Optional' : page.section;
    sections.set(name, [...(sections.get(name) ?? []), page]);
    if (rank(page) !== 0) continue;
    full.push(body);
    // A concept and its pages share one file; the pages before the concepts share another.
    const slug = page.section === 'Getting started' ? 'getting-started' : page.url.split('/')[2];
    const topic = add(topics, slug, slug === 'getting-started' ? page.section : page.title);
    topic.pages.push(page);
    topic.bodies.push(body);
  }
  const start = pages.find((page) => page.url === agentGuide);
  if (!start) throw new Error(`Missing agent guide ${agentGuide}`);
  await mkdir(join(output, 'llms'), { recursive: true });
  const files = async (map: Map<string, Topic>) => {
    const lines = new Map<string, string>();
    for (const [key, topic] of map)
      lines.set(
        key,
        (await split(output, key, topic))
          .map((file, index, all) => {
            const title = all.length > 1 ? `${topic.title}, part ${index + 1}` : topic.title;
            return `[${title}](${site}/${file})`;
          })
          .join(', '),
      );
    return lines;
  };
  const topicFiles = await files(topics);
  const packageFiles = await files(packages);
  const index = [...sections].map(
    ([title, entries]) =>
      `## ${title}\n\n${entries
        .filter((page) => page !== start)
        .map(entry)
        .join('\n')}`,
  );
  // The optional section stays last, after the full-text files.
  const last = sections.has('Optional') ? index.pop() : undefined;
  await writeFile(
    join(output, 'llms.txt'),
    `${[
      '# Joinbud',
      `> ${summary}`,
      'Every page of this documentation is also plain Markdown: add `.md` to its URL.',
      `## Start here\n\n${entry(start)}`,
      ...index,
      `## Full text\n\n${[
        ...[...topicFiles.values()].map((files) => `- ${files}: full text of the section`),
        `- [API reference](${site}/llms-api.txt): every exported symbol by package, with the full text of each package`,
        `- [Every guide in one file](${site}/llms-full.txt): large; prefer the files above`,
      ].join('\n')}`,
      ...(last ? [last] : []),
    ].join('\n\n')}\n`,
  );
  await writeFile(
    join(output, 'llms-api.txt'),
    `${[
      '# Joinbud API reference',
      `> Every symbol the @joinbud packages export. Each link is one symbol's page as Markdown. Guides and examples are listed in [llms.txt](${site}/llms.txt).`,
      ...[...packages].map(
        ([key, topic]) =>
          `## ${topic.title}\n\nFull text of this package: ${packageFiles.get(key)}\n\n${topic.pages.map(entry).join('\n')}`,
      ),
    ].join('\n\n')}\n`,
  );
  await writeFile(
    join(output, 'llms-full.txt'),
    `${[`# Joinbud\n\n> ${summary}`, ...full].join('\n\n---\n\n')}\n`,
  );
}

/** Write one topic as `llms/<key>.txt`, or as numbered parts when it passes {@link fileLimit}. */
async function split(output: string, key: string, topic: Topic) {
  const parts: string[][] = [[]];
  let size = 0;
  for (const body of topic.bodies) {
    const bytes = Buffer.byteLength(body) + 8;
    if (bytes > fileLimit) throw new Error(`A page of ${topic.title} is over ${fileLimit} bytes`);
    if (size + bytes > fileLimit) {
      parts.push([]);
      size = 0;
    }
    parts.at(-1)?.push(body);
    size += bytes;
  }
  const names = parts.map((_, index) => `llms/${key}${index ? `-${index + 1}` : ''}.txt`);
  for (const [index, part] of parts.entries())
    await writeFile(join(output, names[index]), `${part.join('\n\n---\n\n')}\n`);
  return names;
}

/**
 * The agent guide as the `AGENTS.md` of a new project: links go to the published site, and the
 * CLI fills in the version it was built for.
 */
async function template(guide: string, mode: 'write' | 'check' | 'skip') {
  if (mode === 'skip') return;
  const text = `${publish(guide, publicSite).replace(
    /^Written for Joinbud \S+\.$/m,
    'Written for Joinbud {{version}}.',
  )}\n`;
  if (mode === 'write') return writeFile(agentsTemplate, text);
  if ((await readFile(agentsTemplate, 'utf8').catch(() => '')) !== text)
    throw new Error('AGENTS.md of joinbud create is stale: run bun run docs:generate');
}
