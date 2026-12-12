import { copyFile, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { ReferencePage } from '../src/model';
import { content, figures, hash } from './figures';
import { docsDir, root } from './program';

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
    const published =
      links.get(target) ??
      `https://github.com/knoxpo/joinbud/blob/phase/1-foundation/${relative(base, target)}`;
    body = body.replaceAll(whole, `](${published}${fragment ? `#${fragment}` : ''})`);
  }
  return body;
}

export async function guidePages(): Promise<Array<Omit<ReferencePage, 'url'> & { slug: string }>> {
  const directory = join(root, 'docs');
  const sources = [
    ...(await readdir(directory))
      .filter((name) => name.endsWith('.md') && name !== 'status.md')
      .sort()
      .map((name) => join(directory, name)),
    join(content, 'architecture.md'),
  ];
  const links = new Map(sources.map((path) => [path, `/docs/guides/${basename(path, '.md')}`]));
  const index: Record<string, string> = JSON.parse(
    await readFile(join(content, 'figures/index.json'), 'utf8'),
  );
  const output = join(docsDir, '.source/figures');
  await mkdir(output, { recursive: true });
  const pages = [];
  for (const path of sources) {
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
    body = await publishLinks(body, path, links);
    const html = Bun.markdown.html(body, {
      headings: { ids: true },
      noHtmlBlocks: true,
      noHtmlSpans: true,
      tagFilter: true,
    });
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
    pages.push({
      slug: basename(path, '.md'),
      title,
      description,
      section: 'Guides',
      html,
      searchText: text,
      code: [],
      members: [],
      examples: [],
      notes: [],
    });
  }
  return pages;
}
