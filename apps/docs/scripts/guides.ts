import { copyFile, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { ReferencePage, TocEntry } from '../src/model';
import { content, figures, hash } from './figures';
import { highlightHtml } from './highlight';
import { docsDir, root } from './program';
import { exampleRegions, teachingCode } from './regions';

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
      data: {
        title?: string;
        description?: string;
        pages?: string[];
        defaultOpen?: boolean;
        /** A root folder is one sidebar tab with its own navigation tree. */
        root?: boolean;
      };
    };

interface Source {
  /** Absolute Markdown path. */
  path: string;
  /** Loader path, which decides the URL. */
  page: string;
  section: string;
}

const userContent = join(content, 'docs');
/** Loader group folder: keeps guide URLs at `/docs/<slug>` while forming the Documentation tab. */
const guidesFolder = '(guides)';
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
      list.push({
        path: join(userContent, `${slug}.md`),
        page: `${guidesFolder}/${slug}.md`,
        section: title,
      });
      order.push(slug);
    }
    if (title === 'Concepts') {
      list.push({
        path: join(content, 'architecture.md'),
        page: `${guidesFolder}/architecture.md`,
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
  return { list, order };
}

const url = (page: string) =>
  `/docs/${page
    .replace(/\([^/]+\)\//g, '')
    .replace(/\.md$/, '')
    .replace(/(^|\/)index$/, '')}`.replace(/\/$/, '');

/** Pair each light diagram with its dark rendering; CSS shows the one matching the theme. */
function themedFigures(html: string) {
  return html.replace(
    /<img src="(\/figures\/figure-[0-9a-f]+)\.svg" alt="([^"]*)"\s*\/?>/g,
    (_, src: string, alt: string) =>
      `<img class="jb-figure-light" src="${src}.svg" alt="${alt}" />` +
      `<img class="jb-figure-dark" src="${src}.dark.svg" alt="${alt}" />`,
  );
}

/**
 * Expand `::tabs React=slug#region | Without React=slug#region` into one `::example` per tab,
 * between markers that `codeTabs` turns into a tab group after Markdown rendering.
 */
export function expandTabs(body: string, path: string) {
  return body.replace(/^::tabs (.+)$/gm, (_, spec: string) => {
    const tabs = spec.split('|').map((part) => {
      const match = /^\s*([^=|]+?)\s*=\s*([\w-]+(?:#[\w-]+)?)\s*$/.exec(part);
      if (!match) throw new Error(`Malformed ::tabs entry "${part.trim()}" in ${path}`);
      return { label: match[1], example: match[2] };
    });
    if (tabs.length < 2) throw new Error(`::tabs needs at least two tabs in ${path}`);
    const panels = tabs.map((tab) => `::jb-tab ${tab.label}\n\n::example ${tab.example}`);
    return ['::jb-tabs', ...panels, '::jb-end-tabs'].join('\n\n');
  });
}

/** Replace the tab markers rendered as paragraphs with HTML comments the page splits on. */
export function codeTabs(html: string) {
  return html
    .replaceAll('<p>::jb-tabs</p>', '<!--jb-tabs-->')
    .replaceAll('<p>::jb-end-tabs</p>', '<!--jb-end-tabs-->')
    .replace(/<p>::jb-tab ([^<]+)<\/p>/g, (_, label: string) => `<!--jb-tab:${label.trim()}-->`);
}

/** Replace `::example slug` or `::example slug#region` with checked example source. */
export async function embedExamples(
  body: string,
  path: string,
  examples = join(docsDir, 'examples'),
) {
  body = expandTabs(body, path);
  for (const [line, slug, region] of body.matchAll(/^::example ([\w-]+)(?:#([\w-]+))?$/gm)) {
    const file = await readFile(join(examples, `${slug}.tsx`), 'utf8')
      .then((code) => ({ code, lang: 'tsx' }))
      .catch(() =>
        readFile(join(examples, `${slug}.ts`), 'utf8').then((code) => ({ code, lang: 'ts' })),
      )
      .catch(() => {
        throw new Error(`Unknown example ${slug} in ${path}`);
      });
    const regions = exampleRegions(file.code, slug);
    const code = region ? regions.get(region) : teachingCode(file.code, slug);
    if (code === undefined) throw new Error(`Unknown region ${slug}#${region} in ${path}`);
    const link = region
      ? `[See the complete example](/docs/examples/${slug})`
      : `[Open the ${slug} example](/docs/examples/${slug})`;
    body = body.replace(line, `\x60\x60\x60${file.lang}\n${code}\n\x60\x60\x60\n\n${link}`);
  }
  return body;
}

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
    {
      type: 'meta',
      path: 'meta.json',
      data: { pages: [guidesFolder, 'api', 'examples', 'contributing', 'records'] },
    },
    {
      type: 'meta',
      path: `${guidesFolder}/meta.json`,
      data: {
        title: 'Documentation',
        description: 'Guides and concepts',
        root: true,
        pages: order,
      },
    },
    {
      type: 'meta',
      path: 'contributing/meta.json',
      data: {
        title: 'Contributing',
        description: 'Develop and release Joinbud',
        root: true,
        pages: ['index', 'development', 'releasing'],
      },
    },
    {
      type: 'meta',
      path: 'records/meta.json',
      data: {
        title: 'Project records',
        description: 'Designs, decisions and reviews',
        root: true,
        pages: ['index', '...'],
      },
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
      const dark = join(content, 'figures', `${id}.dark.svg`);
      if (hash(await readFile(dark, 'utf8')) !== index[`${id}.dark`])
        throw new Error(`Stale architecture figure ${id}.dark.svg`);
      await copyFile(asset, join(output, file));
      await copyFile(dark, join(output, `${id}.dark.svg`));
      body = body.replace(block, `![${caption}](/figures/${file})`);
    }
    // Embed checked example sources so guides cannot drift from the code CI runs.
    body = await embedExamples(body, path);
    body = await publishLinks(body, path, links);
    const html = codeTabs(
      themedFigures(
        highlightHtml(
          Bun.markdown.html(body, {
            headings: { ids: true },
            noHtmlBlocks: true,
            noHtmlSpans: true,
            tagFilter: true,
          }),
        ),
      ),
    );
    const text = Bun.markdown.render(body.replace(/^::jb-[^\n]*$/gm, ''), {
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
  files.push(recordsIndex(files));
  return files;
}

/** Landing page of the Project records tab: every record with its one-line summary. */
function recordsIndex(files: GuideFile[]): GuideFile {
  const records = files.flatMap((file) =>
    file.type === 'page' && file.path.startsWith('records/') ? [file] : [],
  );
  const escapeHtml = (text: string) =>
    text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const items = records
    .map(
      ({ path, data }) =>
        `<li><a href="${url(path)}">${escapeHtml(data.title)}</a> — ${escapeHtml(data.description)}</li>`,
    )
    .join('');
  const intro =
    'Design notes, decision records, reviews and verification reports kept with the source. ' +
    'They explain why Joinbud works the way it does; the Documentation tab explains how to use it.';
  return {
    type: 'page',
    path: 'records/index.md',
    data: {
      title: 'Project records',
      description: intro,
      section: 'Project records',
      html: `<p>${intro}</p><ul>${items}</ul>`,
      searchText: intro,
      toc: [],
      code: [],
      members: [],
      examples: [],
      notes: [],
    },
  };
}
