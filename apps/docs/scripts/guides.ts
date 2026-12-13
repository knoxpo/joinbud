import { copyFile, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { ReferencePage, TocEntry } from '../src/model';
import { content, figures, hash } from './figures';
import { highlightHtml } from './highlight';
import { docsDir, root } from './program';

const githubBlob = 'https://github.com/knoxpo/joinbud/blob/main';

const headingIds = (markdown: string) =>
  new Set(
    [
      ...Bun.markdown.html(markdown, { headings: { ids: true } }).matchAll(/<h[1-6] id="([^"]+)"/g),
    ].map((match) => match[1]),
  );

/** Validate local files, published guide routes and heading anchors, then rewrite each link to its
 * published URL. Raw rewriting happens at build time while the original checkout is available. */
export async function publishLinks(
  body: string,
  path: string,
  links: ReadonlyMap<string, string>,
  base = root,
) {
  const routes = new Map([...links].map(([source, url]) => [url, source]));
  const broken = (destination: string) => new Error(`Broken guide link in ${path}: ${destination}`);
  for (const [whole, destination] of body.matchAll(/\]\(([^\s)]+)\)/g)) {
    if (/^(?:https?:\/\/|\/figures\/)/.test(destination)) continue;
    // Generated API and example pages are checked against the built routes in generate.ts.
    if (/^\/docs\/(?:api|examples)\//.test(destination)) continue;
    const [name, fragment] = destination.split('#');
    const route = routes.get(name);
    const target = name ? (route ?? resolve(dirname(path), name)) : path;
    if (
      !route &&
      (!target.startsWith(`${base}/`) || !(await stat(target).catch(() => null))?.isFile())
    )
      throw broken(destination);
    if (fragment && target.endsWith('.md')) {
      const markdown = target === path ? body : await readFile(target, 'utf8');
      if (!headingIds(markdown).has(fragment)) throw broken(destination);
    }
    if (!name || route) continue;
    const published = links.get(target) ?? `${githubBlob}/${relative(base, target)}`;
    body = body.replaceAll(whole, `](${published}${fragment ? `#${fragment}` : ''})`);
  }
  return body;
}

/** A loader file: a page with its data or a folder's `meta.json`. */
export type GuideFile =
  | { type: 'page'; path: string; data: Omit<ReferencePage, 'url'> }
  | {
      type: 'meta';
      path: string;
      data: { title?: string; pages?: string[]; defaultOpen?: boolean };
    };

interface Source {
  /** Absolute Markdown path. */
  path: string;
  /** Loader path, which decides the URL. */
  page: string;
  section: string;
}

const userContent = join(content, 'docs');
const contributing = new Set(['development', 'releasing']);

async function sources() {
  const meta: { sections: Array<{ title: string; pages: string[] }> } = JSON.parse(
    await readFile(join(userContent, 'meta.json'), 'utf8'),
  );
  const list: Source[] = [];
  const order: string[] = [];
  for (const { title, pages } of meta.sections) {
    order.push(`---${title}---`);
    for (const slug of pages) {
      list.push({ path: join(userContent, `${slug}.md`), page: `${slug}.md`, section: title });
      order.push(slug);
    }
    if (title === 'Concepts') {
      list.push({
        path: join(content, 'architecture.md'),
        page: 'architecture.md',
        section: title,
      });
      order.push('architecture');
    }
  }
  const authored = new Set(list.map((source) => basename(source.path, '.md')));
  const unlisted = (await readdir(userContent)).filter(
    (name) => name.endsWith('.md') && !authored.has(basename(name, '.md')),
  );
  if (unlisted.length) throw new Error(`Add ${unlisted.join(', ')} to content/docs/meta.json`);
  list.push({
    path: join(root, 'CONTRIBUTING.md'),
    page: 'contributing/index.md',
    section: 'Contributing',
  });
  const records = (await readdir(join(root, 'docs')))
    .filter((name) => name.endsWith('.md') && name !== 'status.md')
    .sort();
  for (const name of records) {
    const slug = basename(name, '.md');
    const group = contributing.has(slug) ? 'contributing' : 'records';
    list.push({
      path: join(root, 'docs', name),
      page: `${group}/${slug}.md`,
      section: group === 'contributing' ? 'Contributing' : 'Project records',
    });
  }
  order.push('---Reference---', 'api', 'examples', '---Project---', 'contributing', 'records');
  return { list, order };
}

const url = (page: string) =>
  `/docs/${page.replace(/\.md$/, '').replace(/(^|\/)index$/, '')}`.replace(/\/$/, '');

function tableOfContents(html: string): TocEntry[] {
  return Array.from(html.matchAll(/<h([23]) id="([^"]+)">([\s\S]*?)<\/h\1>/g), (match) => ({
    depth: Number(match[1]),
    url: `#${match[2]}`,
    title: match[3].replace(/<[^>]+>/g, '').replaceAll('&amp;', '&'),
  }));
}

/** Authored guides, contributor docs and project records as Fumadocs loader files. */
export async function guideFiles(): Promise<GuideFile[]> {
  const { list, order } = await sources();
  const links = new Map(list.map((source) => [source.path, url(source.page)]));
  const index: Record<string, string> = JSON.parse(
    await readFile(join(content, 'figures/index.json'), 'utf8'),
  );
  const output = join(docsDir, '.source/figures');
  await mkdir(output, { recursive: true });
  const files: GuideFile[] = [
    { type: 'meta', path: 'meta.json', data: { pages: order } },
    {
      type: 'meta',
      path: 'contributing/meta.json',
      data: { title: 'Contributing', pages: ['index', 'development', 'releasing'] },
    },
    {
      type: 'meta',
      path: 'records/meta.json',
      data: { title: 'Project records', defaultOpen: false },
    },
  ];
  for (const { path, page, section } of list) {
    const markdown = await readFile(path, 'utf8');
    const [heading, ...rest] = markdown.trim().split('\n');
    if (!heading.startsWith('# ')) throw new Error(`Expected Markdown title in ${path}`);
    const title = heading.slice(2);
    let body = rest.join('\n');
    for (const [block, source] of body.matchAll(figures)) {
      const id = `figure-${hash(source).slice(0, 12)}`;
      const file = `${id}.svg`,
        asset = join(content, 'figures', file);
      if (hash(await readFile(asset, 'utf8')) !== index[id])
        throw new Error(`Stale architecture figure ${file}`);
      const caption =
        body.slice(0, body.indexOf(block)).trimEnd().split('\n').at(-1)?.replace(/^## /, '') ??
        title;
      await copyFile(asset, join(output, file));
      body = body.replace(block, `![${caption}](/figures/${file})`);
    }
    // Embed checked example sources so guides cannot drift from the code CI runs.
    for (const [line, slug] of body.matchAll(/^::example ([\w-]+)$/gm)) {
      const example = join(docsDir, 'examples', `${slug}.ts`);
      const code = await readFile(example, 'utf8').catch(() => {
        throw new Error(`Unknown example ${slug} in ${path}`);
      });
      body = body.replace(
        line,
        `\x60\x60\x60ts\n${code.trimEnd()}\n\x60\x60\x60\n\n[Open the ${slug} example](/docs/examples/${slug})`,
      );
    }
    body = await publishLinks(body, path, links);
    const html = highlightHtml(
      Bun.markdown.html(body, {
        headings: { ids: true },
        noHtmlBlocks: true,
        noHtmlSpans: true,
        tagFilter: true,
      }),
    );
    const text = Bun.markdown.render(body, {
      paragraph: (children) => `${children}\n`,
      heading: (children) => `${children}\n`,
    });
    const description =
      text
        .trim()
        .split('\n')
        .find((line) => line.length > 65)
        ?.split(/(?<=\.)\s/)[0] ?? title;
    files.push({
      type: 'page',
      path: page,
      data: {
        title,
        description,
        section,
        source: relative(root, path),
        toc: tableOfContents(html),
        html,
        searchText: text,
        code: [],
        members: [],
        examples: [],
        notes: [],
      },
    });
  }
  return files;
}
