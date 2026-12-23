import { readFileSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { ReferencePage, TocEntry } from '../src/model';
import { describeBlocks, embedBlocks, extractBlocks } from './blocks';
import { describeDiagram } from './diagram-text';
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
const contributing = new Set(['development', 'releasing']);

interface Module {
  /** Loader group folder: keeps guide URLs at `/docs/<slug>` while forming one root folder. */
  folder: string;
  title: string;
  description: string;
  /** The folder's `meta.json` page order, with `---Section---` separators. */
  order: string[];
}

async function sources() {
  const meta: {
    modules: Array<{
      title: string;
      description: string;
      sections: Array<{ title: string; pages: string[] }>;
    }>;
  } = JSON.parse(await readFile(join(userContent, 'meta.json'), 'utf8'));
  const list: Source[] = [];
  const modules: Module[] = [];
  /** `meta.json` of the concepts that have their own pages. */
  const folders: Array<{
    path: string;
    data: { title: string; defaultOpen: boolean; pages: string[] };
  }> = [];
  for (const { title: moduleTitle, description, sections } of meta.modules) {
    const folder = `(${moduleTitle.toLowerCase()})`;
    const order: string[] = [];
    for (const { title, pages } of sections) {
      order.push(`---${title}---`);
      for (const slug of pages) {
        order.push(slug);
        const directory = join(userContent, slug);
        if (!(await stat(directory).catch(() => null))?.isDirectory()) {
          list.push({
            path: join(userContent, `${slug}.md`),
            page: `${folder}/${slug}.md`,
            section: title,
          });
          continue;
        }
        // A concept with its own pages: `<slug>/index.md` is the overview that opens the folder,
        // and `<slug>/meta.json` orders the pages under it, with optional `---Group---` labels.
        const nested: { pages: string[] } = JSON.parse(
          await readFile(join(directory, 'meta.json'), 'utf8'),
        );
        const listed = new Set(nested.pages);
        const missing = (await readdir(directory)).filter(
          (name) =>
            name.endsWith('.md') && name !== 'index.md' && !listed.has(basename(name, '.md')),
        );
        if (missing.length)
          throw new Error(`Add ${missing.join(', ')} to content/docs/${slug}/meta.json`);
        const overview = await readFile(join(directory, 'index.md'), 'utf8');
        const conceptTitle = overview.match(/^# (.+)$/m)?.[1];
        if (!conceptTitle)
          throw new Error(`Expected Markdown title in content/docs/${slug}/index.md`);
        list.push({
          path: join(directory, 'index.md'),
          page: `${folder}/${slug}/index.md`,
          section: title,
        });
        for (const page of nested.pages.filter((entry) => !entry.startsWith('---')))
          list.push({
            path: join(directory, `${page}.md`),
            page: `${folder}/${slug}/${page}.md`,
            section: conceptTitle,
          });
        folders.push({
          path: `${folder}/${slug}/meta.json`,
          data: { title: conceptTitle, defaultOpen: false, pages: nested.pages },
        });
      }
      if (moduleTitle === 'Framework' && title === 'Concepts') {
        list.push({
          path: join(content, 'architecture.md'),
          page: `${folder}/architecture.md`,
          section: title,
        });
        order.push('architecture');
      }
    }
    modules.push({ folder, title: moduleTitle, description, order });
  }
  const authored = new Set(
    list.flatMap((source) =>
      dirname(source.path) === userContent ? [basename(source.path, '.md')] : [],
    ),
  );
  const unlisted = (await readdir(userContent)).filter(
    (name) => name.endsWith('.md') && !authored.has(basename(name, '.md')),
  );
  if (unlisted.length) throw new Error(`Add ${unlisted.join(', ')} to content/docs/meta.json`);
  list.push({
    path: join(root, 'CONTRIBUTING.md'),
    page: 'contributing/index.md',
    section: 'Contributing',
  });
  // Design notes, decision records and reviews stay in the repository for maintainers; only the
  // contributor guides are published. Guide links to the other records point to GitHub.
  for (const slug of contributing)
    list.push({
      path: join(root, 'docs', `${slug}.md`),
      page: `contributing/${slug}.md`,
      section: 'Contributing',
    });
  // The release history, rendered from the CHANGELOG.md that release notes are cut from.
  list.push({
    path: join(root, 'CHANGELOG.md'),
    page: '(changelog)/changelog.md',
    section: 'Releases',
  });
  return { list, modules, folders };
}

const url = (page: string) =>
  `/docs/${page
    .replace(/\([^/]+\)\//g, '')
    .replace(/\.md$/, '')
    .replace(/(^|\/)index$/, '')}`.replace(/\/$/, '');

/**
 * The size of a diagram, so that its place is kept before it loads and the text below does not
 * move. The style adds the padding and border that style.css gives it.
 */
function figureSize(file: string) {
  const svg = /^<svg[^>]*>/.exec(readFileSync(join(content, file), 'utf8'))?.[0] ?? '';
  const [width, height] = ['width', 'height'].map(
    (name) => new RegExp(` ${name}="(\\d+)"`).exec(svg)?.[1],
  );
  if (!width || !height) throw new Error(`${file} has no size`);
  return `width="${width}" height="${height}" style="width: calc(${width}px + 2.5rem + 2px)"`;
}

/** Pair each light diagram with its dark rendering; CSS shows the one matching the theme. */
function themedFigures(html: string) {
  return html.replace(
    /<img src="(\/figures\/figure-[0-9a-f]+)\.svg" alt="([^"]*)"\s*\/?>/g,
    (_, src: string, alt: string) =>
      `<img class="jb-figure-light" src="${src}.svg" alt="${alt}" ${figureSize(`${src}.svg`)} />` +
      `<img class="jb-figure-dark" src="${src}.dark.svg" alt="${alt}" ${figureSize(`${src}.dark.svg`)} />`,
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

const packageManagers = ['npm', 'pnpm', 'Yarn', 'Bun'] as const;
type PackageManager = (typeof packageManagers)[number];

/** One command written for each package manager, keyed by the `::pm` verb. */
const pmCommands: Record<string, (args: string, pm: PackageManager) => string> = {
  // Add dependencies; `-D` adds dev dependencies and `-g` installs globally.
  add: (args, pm) => {
    const dev = /(^|\s)-D(\s|$)/.test(args);
    const global = /(^|\s)-g(\s|$)/.test(args);
    const names = args.replace(/(^|\s)-[Dg](?=\s|$)/g, ' ').trim();
    if (global)
      return {
        npm: `npm install -g ${names}`,
        pnpm: `pnpm add -g ${names}`,
        Yarn: `yarn global add ${names}`,
        Bun: `bun add -g ${names}`,
      }[pm];
    const flag = dev ? (pm === 'Bun' ? ' -d' : ' -D') : '';
    return `${{ npm: 'npm install', pnpm: 'pnpm add', Yarn: 'yarn add', Bun: 'bun add' }[pm]}${flag} ${names}`;
  },
  install: (_, pm) =>
    ({ npm: 'npm install', pnpm: 'pnpm install', Yarn: 'yarn', Bun: 'bun install' })[pm],
  run: (args, pm) =>
    `${{ npm: 'npm run', pnpm: 'pnpm', Yarn: 'yarn', Bun: 'bun run' }[pm]} ${args}`,
  // Run a package's executable without installing it.
  x: (args, pm) => `${{ npm: 'npx', pnpm: 'pnpm dlx', Yarn: 'yarn dlx', Bun: 'bunx' }[pm]} ${args}`,
};

/**
 * Expand `::pm add|install|run|x <arguments>` into one shell command per package manager, shown
 * as a tab group whose choice the reader's browser remembers across pages.
 */
export function expandPackageManagers(body: string, path: string) {
  return body.replace(/^::pm (\w+)(?: (.+))?$/gm, (_, verb: string, args = '') => {
    const command = pmCommands[verb];
    if (!command) throw new Error(`Unknown ::pm command "${verb}" in ${path}`);
    if (verb !== 'install' && !args.trim())
      throw new Error(`::pm ${verb} needs arguments in ${path}`);
    const panels = packageManagers.map(
      (pm) => `::jb-tab ${pm}\n\n\x60\x60\x60sh\n${command(args.trim(), pm)}\n\x60\x60\x60`,
    );
    return ['::jb-tabs package-manager', ...panels, '::jb-end-tabs'].join('\n\n');
  });
}

/** Replace the tab markers rendered as paragraphs with HTML comments the page splits on. */
export function codeTabs(html: string) {
  return (
    html
      .replaceAll('<p>::jb-tabs</p>', '<!--jb-tabs-->')
      .replace(/<p>::jb-tabs ([\w-]+)<\/p>/g, (_, group: string) => `<!--jb-tabs:${group}-->`)
      .replaceAll('<p>::jb-end-tabs</p>', '<!--jb-end-tabs-->')
      // The live re-render playground from the homepage.
      .replaceAll('<p>::playground</p>', '<!--jb-playground-->')
      .replace(/<p>::jb-tab ([^<]+)<\/p>/g, (_, label: string) => `<!--jb-tab:${label.trim()}-->`)
  );
}

/**
 * Wrap each table in a horizontal scroller, as Fumadocs does for MDX tables, so a wide table
 * scrolls inside the page on a phone instead of running off the screen.
 */
export function scrollableTables(html: string) {
  return html
    .replace(/<table>/g, '<div class="jb-table-scroll"><table>')
    .replace(/<\/table>/g, '</table></div>');
}

/** Replace `::example slug` or `::example slug#region` with checked example source. */
export async function embedExamples(
  body: string,
  path: string,
  examples = join(docsDir, 'examples'),
) {
  body = expandPackageManagers(expandTabs(body, path), path);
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

/** Each guide as published Markdown, keyed by its repository path, for `llms.txt`. */
export const guideMarkdown = new Map<string, string>();

/** Authored guides, contributor docs and the changelog as Fumadocs loader files. */
export async function guideFiles(): Promise<GuideFile[]> {
  const { list, modules, folders } = await sources();
  const links = new Map(list.map((source) => [source.path, url(source.page)]));
  const index: Record<string, string> = JSON.parse(
    await readFile(join(content, 'figures/index.json'), 'utf8'),
  );
  const { version } = JSON.parse(
    await readFile(join(root, 'packages/delta/package.json'), 'utf8'),
  ) as { version: string };
  const output = join(docsDir, '.source/figures');
  await mkdir(output, { recursive: true });
  const files: GuideFile[] = [
    {
      type: 'meta',
      path: 'meta.json',
      data: {
        pages: [
          ...modules.map((module) => module.folder),
          '(changelog)',
          'api',
          'examples',
          'contributing',
        ],
      },
    },
    // Each module of the Docs section is a root folder, picked from the sidebar's module menu.
    ...modules.map(
      ({ folder, title, description, order }): GuideFile => ({
        type: 'meta',
        path: `${folder}/meta.json`,
        data: { title, description, root: true, pages: order },
      }),
    ),
    ...folders.map((folder): GuideFile => ({ type: 'meta', ...folder })),
    {
      type: 'meta',
      path: '(changelog)/meta.json',
      data: { title: 'Changelog', description: 'Every release', root: true, pages: ['changelog'] },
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
  ];
  for (const { path, page, section } of list) {
    const markdown = await readFile(path, 'utf8');
    const [heading, ...rest] = markdown.trim().split('\n');
    if (!heading.startsWith('# ')) throw new Error(`Expected Markdown title in ${path}`);
    const title = heading.slice(2);
    // `::version` stamps a page with the release it describes.
    let body = rest.join('\n').replace(/^::version$/m, `Written for Joinbud ${version}.`);
    /** Each drawing's file and the text that replaces its image for readers without images. */
    const drawings: Array<[file: string, text: string]> = [];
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
      drawings.push([file, describeDiagram(source)]);
      body = body.replace(block, `![${caption}](/figures/${file})`);
    }
    // Embed checked example sources so guides cannot drift from the code CI runs.
    body = await embedExamples(body, path);
    body = await publishLinks(body, path, links);
    const { text: marked, blocks } = extractBlocks(body, path);
    body = marked;
    guideMarkdown.set(
      relative(root, path),
      drawings
        .reduce(
          // The caption repeats the sentence above the drawing, so only the description is kept.
          (text, [file, description]) =>
            text.replace(new RegExp(`!\\[.*\\]\\(/figures/${file}\\)`), () => description),
          `# ${title}\n${describeBlocks(body, blocks)}`,
        )
        .replace(/^::jb-(?:tabs|end-tabs)[^\n]*\n+/gm, '')
        // The playground is interactive only; Markdown readers get the code examples instead.
        .replace(/^::playground\n+/gm, '')
        .replace(/^::jb-tab (.+)$/gm, '**$1**'),
    );
    const rendered = scrollableTables(
      codeTabs(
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
      ),
    );
    const html = embedBlocks(rendered, blocks);
    const text = Bun.markdown.render(describeBlocks(body, blocks).replace(/^::jb-[^\n]*$/gm, ''), {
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
        toc: tableOfContents(rendered),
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
