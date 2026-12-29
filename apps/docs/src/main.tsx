import type * as PageTree from 'fumadocs-core/page-tree';
import { experimental_useSearch as useSearch } from 'fumadocs-core/search/client';
import {
  CodeBlock,
  CodeBlockTab,
  CodeBlockTabs,
  CodeBlockTabsList,
  CodeBlockTabsTrigger,
  Pre,
} from 'fumadocs-ui/components/codeblock';
import {
  SearchDialog,
  SearchDialogClose,
  SearchDialogContent,
  SearchDialogHeader,
  SearchDialogIcon,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogOverlay,
} from 'fumadocs-ui/components/dialog/search';
import { buttonVariants } from 'fumadocs-ui/components/ui/button';
import type { SharedProps } from 'fumadocs-ui/contexts/search';
import { DocsLayout } from 'fumadocs-ui/layouts/notebook';
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  EditOnGitHub,
} from 'fumadocs-ui/layouts/notebook/page';
import { RootProvider } from 'fumadocs-ui/provider/react-router';
import {
  type CSSProperties,
  type MouseEvent,
  StrictMode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';
import {
  createBrowserRouter,
  Link,
  type LoaderFunctionArgs,
  Route,
  RouterProvider,
  Routes,
  ScrollRestoration,
  useLoaderData,
  useLocation,
  useNavigate,
} from 'react-router';
import { Illustration } from './blocks';
import { base, load, loadPage } from './data';
import { Home } from './home';
import { animateMarks, IconTile, iconNamed, JoinbudMark, moduleAt, withIcons } from './icons';
import {
  type Block,
  markdownPath,
  type PageEntry,
  type ReferencePage,
  type SyntaxToken,
} from './model';
import { Playground } from './playground';
import { restoreSearch } from './search';
import {
  Copyright,
  MobileSectionLinks,
  type Release,
  SectionLinks,
  VersionBadge,
  VersionMenu,
} from './site';
import './style.css';

/** `pages.json`: everything but the pages' content and the search index. */
interface SiteIndex {
  pages: PageEntry[];
  tree: PageTree.Root;
  /** The released version every package shares. */
  version: string;
  /** Every release in CHANGELOG.md, newest first. */
  versions: Release[];
}

/** The modules of the Docs section, picked from the menu at the top of the sidebar. */
const docsModules = new Set(['Framework', 'CLI', 'Native', 'Delta', 'Gate', 'Plugins']);

const repository = 'https://github.com/knoxpo/joinbud';

/** Prefix root-relative links in build-rendered HTML when the site is served below a base path. */
function withBase(html: string) {
  return base === '/' ? html : html.replace(/(href|src)="\//g, `$1="${base}`);
}

function Code({
  tokens,
  page,
  pages,
}: {
  tokens: SyntaxToken[];
  page: ReferencePage;
  pages: PageEntry[];
}) {
  let offset = 0;
  // One `.line` per source line, like build-highlighted guide code, so both share one layout.
  const lines: SyntaxToken[][] = [[]];
  for (const token of tokens) {
    if (token.text === '\n') lines.push([]);
    else lines[lines.length - 1].push(token);
  }
  const render = (token: SyntaxToken) => {
    const position = offset;
    offset += token.text.length;
    const style = {
      '--shiki-light': token.color,
      '--shiki-dark': token.dark,
    } as CSSProperties;
    const target = pages.find(
      (candidate) =>
        candidate.title === token.text &&
        candidate.section === page.section &&
        candidate.url !== page.url,
    );
    if (target)
      return (
        <Link key={position} to={target.url} style={style} className="underline decoration-dotted">
          {token.text}
        </Link>
      );
    return (
      <span key={position} style={style}>
        {token.text}
      </span>
    );
  };
  return (
    <CodeBlock data-line-numbers={lines.length > 1 || undefined}>
      <Pre className="shiki">
        <code>
          {lines.map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: Lines of static code never reorder.
            <span key={index} className="line">
              {line.map(render)}
            </span>
          ))}
        </code>
      </Pre>
    </CodeBlock>
  );
}

/** Every React / Without React tab group on the site switches together and remembers the choice. */
const frameworkTabs = { groupId: 'joinbud-framework', persist: true } as const;
/** Tab groups whose choice persists across pages, by the group a guide's tab marker names. */
const tabGroups: Record<string, { groupId: string; persist: true }> = {
  'package-manager': { groupId: 'joinbud-package-manager', persist: true },
};

/** React and Without React versions of an example page. */
function ExampleTabs({
  tabs,
  page,
  pages,
}: {
  tabs: NonNullable<ReferencePage['tabs']>;
  page: ReferencePage;
  pages: PageEntry[];
}) {
  return (
    <CodeBlockTabs {...frameworkTabs} defaultValue={tabs[0].label}>
      <CodeBlockTabsList>
        {tabs.map((tab) => (
          <CodeBlockTabsTrigger key={tab.label} value={tab.label}>
            {tab.label}
          </CodeBlockTabsTrigger>
        ))}
      </CodeBlockTabsList>
      {tabs.map((tab) => (
        <CodeBlockTab key={tab.label} value={tab.label}>
          <Code tokens={tab.code} page={page} pages={pages} />
        </CodeBlockTab>
      ))}
    </CodeBlockTabs>
  );
}

type GuideSegment =
  | { kind: 'html'; html: string }
  | { kind: 'code'; code: string; lines: number }
  | { kind: 'playground' }
  | { kind: 'block'; block: Block }
  | {
      kind: 'tabs';
      group?: string;
      tabs: Array<{ label: string; segments: GuideSegment[] }>;
    };

/**
 * Split build-rendered guide HTML into prose, Shiki code blocks and tab groups, so code renders
 * through the same Fumadocs code block as API pages: card, copy button and line numbers.
 */
function guideSegments(html: string): GuideSegment[] {
  const segments: GuideSegment[] = [];
  const pattern =
    /<!--jb-tabs(?::([\w-]+))?-->([\s\S]*?)<!--jb-end-tabs-->|<pre class="shiki[^"]*"[^>]*>([\s\S]*?)<\/pre>|<!--jb-playground-->|<!--jb-block:([^>]*)-->/g;
  let last = 0;
  for (const match of html.matchAll(pattern)) {
    if (match.index > last) segments.push({ kind: 'html', html: html.slice(last, match.index) });
    if (match[0] === '<!--jb-playground-->') segments.push({ kind: 'playground' });
    else if (match[4] !== undefined)
      segments.push({ kind: 'block', block: JSON.parse(decodeURIComponent(match[4])) });
    else if (match[2] !== undefined) {
      const panels = match[2].split(/<!--jb-tab:([^>]*?)-->/).slice(1);
      const tabs = [];
      for (let i = 0; i < panels.length; i += 2)
        tabs.push({ label: panels[i], segments: guideSegments(panels[i + 1]) });
      segments.push({ kind: 'tabs', group: match[1], tabs });
    } else {
      const code = match[3];
      segments.push({ kind: 'code', code, lines: code.split('class="line"').length - 1 });
    }
    last = match.index + match[0].length;
  }
  if (last < html.length) segments.push({ kind: 'html', html: html.slice(last) });
  return segments.filter((segment) => segment.kind !== 'html' || segment.html.trim());
}

function GuideCode({ code, lines }: { code: string; lines: number }) {
  return (
    <CodeBlock data-line-numbers={lines > 1 || undefined}>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: Build-time Shiki output of repository code. */}
      <Pre className="shiki" dangerouslySetInnerHTML={{ __html: code }} />
    </CodeBlock>
  );
}

function GuideBody({ segments }: { segments: GuideSegment[] }) {
  return segments.map((segment, index) => {
    if (segment.kind === 'code')
      // biome-ignore lint/suspicious/noArrayIndexKey: Segments of static HTML never reorder.
      return <GuideCode key={index} code={segment.code} lines={segment.lines} />;
    if (segment.kind === 'playground')
      return (
        // biome-ignore lint/suspicious/noArrayIndexKey: Segments of static HTML never reorder.
        <div key={index} className="not-prose my-8">
          <Playground />
        </div>
      );
    if (segment.kind === 'block')
      // biome-ignore lint/suspicious/noArrayIndexKey: Segments of static HTML never reorder.
      return <Illustration key={index} block={segment.block} />;
    if (segment.kind === 'html')
      return (
        // biome-ignore lint/security/noDangerouslySetInnerHtml: Static repository Markdown, rendered with raw HTML disabled during the build.
        // biome-ignore lint/suspicious/noArrayIndexKey: Segments of static HTML never reorder.
        <div key={index} dangerouslySetInnerHTML={{ __html: withBase(segment.html) }} />
      );
    return (
      <CodeBlockTabs
        // biome-ignore lint/suspicious/noArrayIndexKey: Segments of static HTML never reorder.
        key={index}
        {...((segment.group && tabGroups[segment.group]) || frameworkTabs)}
        defaultValue={segment.tabs[0]?.label}
      >
        <CodeBlockTabsList>
          {segment.tabs.map((tab) => (
            <CodeBlockTabsTrigger key={tab.label} value={tab.label}>
              {tab.label}
            </CodeBlockTabsTrigger>
          ))}
        </CodeBlockTabsList>
        {segment.tabs.map((tab) => (
          <CodeBlockTab key={tab.label} value={tab.label} className="jb-guide-tab">
            <GuideBody segments={tab.segments} />
          </CodeBlockTab>
        ))}
      </CodeBlockTabs>
    );
  });
}

/** Route clicks on links inside build-rendered Markdown through the client router. */
function useInternalLinks() {
  const navigate = useNavigate();
  return (event: MouseEvent<HTMLElement>) => {
    const anchor = (event.target as HTMLElement).closest('a');
    const href = anchor?.getAttribute('href');
    if (!href || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey)
      return;
    if (!href.startsWith(`${base}docs`)) return;
    event.preventDefault();
    navigate(href.slice(base.length - 1));
  };
}

const isExample = (page: ReferencePage) => page.section === 'Examples';

function toc(page: ReferencePage) {
  if (page.toc) return page.toc;
  const entry = (title: string, id: string) => ({ title, url: `#${id}`, depth: 2 });
  if (page.cards) {
    const groups = new Set(page.cards.flatMap((card) => (card.group ? [card.group] : [])));
    return [...groups].map((group) => entry(group, group.toLowerCase().replaceAll(' ', '-')));
  }
  if (isExample(page)) return [];
  return [
    entry('Signature', 'signature'),
    ...(page.typeParams?.length ? [entry('Type parameters', 'type-parameters')] : []),
    ...(page.params?.length ? [entry('Parameters', 'parameters')] : []),
    ...(page.returns ? [entry('Returns', 'returns')] : []),
    ...(page.members.length ? [entry('Members', 'members')] : []),
    ...(page.usage ? [entry('Usage', 'usage')] : []),
    ...(page.examples.length ? [entry('Examples', 'examples')] : []),
  ];
}

function Cards({ cards }: { cards: NonNullable<ReferencePage['cards']> }) {
  const groups = new Map<string, typeof cards>();
  for (const card of cards)
    groups.set(card.group ?? '', [...(groups.get(card.group ?? '') ?? []), card]);
  if (groups.size > 1)
    return (
      <>
        {[...groups].map(([group, entries]) => (
          <section key={group}>
            <h2 id={group.toLowerCase().replaceAll(' ', '-')} className="flex items-center gap-2.5">
              <CardIcon name={group} className="size-7" />
              {group}
            </h2>
            <CardGrid cards={entries} />
          </section>
        ))}
      </>
    );
  return <CardGrid cards={cards} />;
}

function CardIcon({ name, className }: { name: string; className: string }) {
  const icon = iconNamed(name);
  return icon ? (
    <span className={className}>
      <IconTile icon={icon} />
    </span>
  ) : null;
}

function CardGrid({ cards }: { cards: NonNullable<ReferencePage['cards']> }) {
  return (
    <div className="not-prose grid gap-3 sm:grid-cols-2">
      {cards.map((card) => (
        <Link
          key={card.url}
          to={card.url}
          className="group rounded-xl border bg-fd-card p-4 transition-colors hover:border-fd-primary/50 hover:bg-fd-accent/40"
        >
          <span className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2.5">
              <CardIcon name={card.title} className="size-6 shrink-0" />
              <span className="font-medium group-hover:text-fd-primary">{card.title}</span>
            </span>
            {card.meta && (
              <span className="shrink-0 text-xs text-fd-muted-foreground">{card.meta}</span>
            )}
          </span>
          <span className="mt-1 block text-sm text-fd-muted-foreground">{card.description}</span>
        </Link>
      ))}
    </div>
  );
}

/** Inline code with backticks from doc comments, as plain text otherwise. */
function Prose({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`)/).map((part, index) =>
        part.startsWith('`') && part.endsWith('`') ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: Parts of static text never reorder.
          <code key={index}>{part.slice(1, -1)}</code>
        ) : (
          part
        ),
      )}
    </>
  );
}

function NamedTable({
  id,
  title,
  rows,
}: {
  id: string;
  title: string;
  rows?: Array<{ name: string; description: string }>;
}) {
  if (!rows?.length) return null;
  return (
    <>
      <h2 id={id}>{title}</h2>
      <div className="jb-table-scroll">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Description</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <td>
                  <code>{row.name}</code>
                </td>
                <td>
                  <Prose text={row.description} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ApiBody({ page, pages }: { page: ReferencePage; pages: PageEntry[] }) {
  const property = (name: string) => page.properties?.find((prop) => prop.name === name);
  return (
    <>
      {page.packageName && (
        <p className="not-prose mb-6 flex flex-wrap items-center gap-2 text-sm text-fd-muted-foreground">
          Import from
          <code className="rounded-md border bg-fd-secondary px-2 py-0.5 font-mono text-fd-foreground">
            {`import { ${page.title} } from '${page.packageName}';`}
          </code>
        </p>
      )}
      <h2 id="signature">Signature</h2>
      <Code tokens={page.code} page={page} pages={pages} />
      <NamedTable id="type-parameters" title="Type parameters" rows={page.typeParams} />
      <NamedTable id="parameters" title="Parameters" rows={page.params} />
      {page.returns && (
        <>
          <h2 id="returns">Returns</h2>
          <p>
            <Prose text={page.returns} />
          </p>
        </>
      )}
      {page.notes.map((note) => (
        <p key={note}>
          <Prose text={note} />
        </p>
      ))}
      {page.members.length > 0 && (
        <>
          <h2 id="members">Members</h2>
          <div className="jb-table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Description</th>
                </tr>
              </thead>
              <tbody>
                {page.members.map((member) => {
                  const prop = property(member.name);
                  return (
                    <tr key={member.signature}>
                      <td className="align-top">
                        <code className="whitespace-nowrap">{member.name}</code>
                        {prop?.required === false && (
                          <small className="ms-2 text-fd-muted-foreground">optional</small>
                        )}
                        <div className="mt-1 font-mono text-xs text-fd-muted-foreground">
                          {prop?.type ?? member.signature.replace(/;$/, '')}
                        </div>
                      </td>
                      <td className="align-top">
                        <Prose text={member.description} />
                        {member.notes.map((note) => (
                          <p key={note} className="mt-1 text-sm text-fd-muted-foreground">
                            <Prose text={note} />
                          </p>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {page.usage && (
        <>
          <h2 id="usage">Usage</h2>
          <Code tokens={page.usage.code} page={page} pages={pages} />
          <p>
            <Link to={page.usage.example}>See the complete example</Link>
          </p>
        </>
      )}
      {page.examples.length > 0 && (
        <>
          <h2 id="examples">Examples</h2>
          <ul>
            {page.examples.map((url) => {
              const example = pages.find((entry) => entry.url === url);
              return (
                <li key={url}>
                  <Link to={url}>{example?.title}</Link>
                  {example && ` — ${example.description}`}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );
}

/**
 * Hand the page to an assistant: copy or open its Markdown twin, or start a chat that reads it.
 * The site is static, so answers come from the reader's own assistant, not a hosted one.
 */
function AskAi({ page }: { page: ReferencePage }) {
  const [copied, setCopied] = useState(false);
  const site = new URL(base, location.origin).href;
  const markdown = `${site}${markdownPath(page.url).slice(1)}`;
  const question = encodeURIComponent(
    `Read ${markdown} so I can ask questions about it. The index of the whole Joinbud documentation is ${site}llms.txt.`,
  );
  const button = buttonVariants({ color: 'secondary', size: 'sm' });
  const copy = async () => {
    // A promised item keeps the write inside the click, which Safari requires.
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/plain': fetch(markdown).then(async (response) => {
          if (!response.ok) throw new Error(`No Markdown for ${page.url}`);
          return new Blob([await response.text()], { type: 'text/plain' });
        }),
      }),
    ]);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  const external = { target: '_blank', rel: 'noreferrer', className: button };
  return (
    <div className="not-prose flex flex-wrap gap-2" data-ask-ai>
      <button type="button" className={button} onClick={copy}>
        {copied ? 'Copied' : 'Copy as Markdown'}
      </button>
      <a href={markdown} {...external}>
        View as Markdown
      </a>
      <a href={`https://claude.ai/new?q=${question}`} {...external}>
        Ask Claude
      </a>
      <a href={`https://chatgpt.com/?hints=search&q=${question}`} {...external}>
        Ask ChatGPT
      </a>
      <a href={`${site}llms.txt`} {...external}>
        llms.txt
      </a>
    </div>
  );
}

/** Shown after the links to the previous and next page, or at the bottom of a short page. */
function docsFooter(version: string) {
  return {
    children: (
      <footer className="mt-auto w-full pt-8">
        <Copyright version={version} />
      </footer>
    ),
  };
}

function Article({ page, data }: { page: ReferencePage; data: SiteIndex }) {
  const { pages, version } = data;
  const onClick = useInternalLinks();
  return (
    <DocsPage toc={toc(page)} breadcrumb={{ includeSeparator: true }} footer={docsFooter(version)}>
      <DocsTitle>{page.title}</DocsTitle>
      {!page.html && <DocsDescription>{page.description}</DocsDescription>}
      <AskAi page={page} />
      <DocsBody onClick={onClick}>
        {page.html ? (
          <GuideBody segments={guideSegments(page.html)} />
        ) : page.cards ? (
          <Cards cards={page.cards} />
        ) : isExample(page) && page.tabs ? (
          <ExampleTabs tabs={page.tabs} page={page} pages={pages} />
        ) : isExample(page) ? (
          <Code tokens={page.code} page={page} pages={pages} />
        ) : (
          <ApiBody page={page} pages={pages} />
        )}
      </DocsBody>

      {page.source && <EditOnGitHub href={`${repository}/blob/main/${page.source}`} />}
    </DocsPage>
  );
}

/** A page that exists but did not arrive, for example one never opened before going offline. */
function NotLoaded({ title, version }: { title: string; version: string }) {
  return (
    <DocsPage footer={docsFooter(version)}>
      <DocsTitle>{title}</DocsTitle>
      <DocsDescription>
        This page could not be loaded. Check your connection, then try again.
      </DocsDescription>
      <button
        type="button"
        className={buttonVariants({ color: 'secondary', size: 'sm', className: 'self-start' })}
        onClick={() => location.reload()}
      >
        Try again
      </button>
    </DocsPage>
  );
}

function NotFound({ version }: { version: string }) {
  return (
    <DocsPage footer={docsFooter(version)}>
      <DocsTitle>Page not found</DocsTitle>
      <DocsDescription>
        This page does not exist. Use search or the sidebar to find what you need.
      </DocsDescription>
    </DocsPage>
  );
}

type SearchIndex = (query: string) => string[];
let searchIndex: Promise<SearchIndex> | undefined;

/** The search index, loaded once, when the dialog first opens. A failed load is tried again. */
function loadSearch() {
  searchIndex ??= load<{ urls: string[]; index: Record<string, string> }>('search.json').then(
    ({ urls, index }) => {
      const restored = restoreSearch(index);
      return (query) => restored.search(query, { limit: 20 }).map((id) => urls[Number(id)]);
    },
  );
  searchIndex.catch(() => {
    searchIndex = undefined;
  });
  return searchIndex;
}

function Search({ pages, ...props }: SharedProps & { pages: PageEntry[] }) {
  // The dialog is mounted while it is closed.
  const { open } = props;
  useEffect(() => {
    if (open) loadSearch().catch(() => {});
  }, [open]);
  const run = useCallback(
    async (query: string) => {
      const find = await loadSearch();
      return find(query.trim()).flatMap((url) => {
        const page = pages.find((entry) => entry.url === url);
        if (!page) return [];
        const { title: content, section } = page;
        return { id: url, url, type: 'page' as const, content, breadcrumbs: [section] };
      });
    },
    [pages],
  );
  const search = useSearch(run);
  return (
    <SearchDialog {...search} {...props}>
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput aria-label="Search documentation" />
          <SearchDialogClose />
        </SearchDialogHeader>
        <SearchDialogList
          Empty={() => (
            <p className="p-4 text-sm">
              {search.error ? 'Search could not be loaded.' : 'No matching pages.'}
            </p>
          )}
        />
      </SearchDialogContent>
    </SearchDialog>
  );
}

function Documentation({ data, page }: { data: SiteIndex; page: ReferencePage | null }) {
  const { pathname } = useLocation();
  const entry = data.pages.find(({ url }) => url === pathname.replace(/\/$/, ''));
  const tree = useMemo(() => withIcons(data.tree), [data.tree]);
  const module = moduleAt(data.tree, pathname);
  useLayoutEffect(() => {
    document.documentElement.dataset.module = module;
    return () => {
      delete document.documentElement.dataset.module;
    };
  }, [module]);
  return (
    <DocsLayout
      tree={tree}
      nav={{
        title: (
          <span className="inline-flex items-center gap-2 font-semibold">
            <JoinbudMark className="size-7" />
            Joinbud
          </span>
        ),
        url: '/',
        mode: 'top',
        children: (
          <>
            <VersionBadge version={data.version} />
            <SectionLinks />
          </>
        ),
      }}
      tabs={{
        transform: (option, node) =>
          typeof node.name === 'string' && docsModules.has(node.name) ? option : null,
      }}
      sidebar={{
        banner: ({ children, ...props }) => (
          <div {...props} className="flex flex-col gap-2 p-4 pb-2">
            <MobileSectionLinks />
            {children}
            {/^\/docs\/(changelog|contributing)(\/|$)/.test(pathname) ? null : (
              <VersionMenu version={data.version} versions={data.versions} />
            )}
          </div>
        ),
      }}
      githubUrl={repository}
    >
      {page ? (
        <Article key={page.url} page={page} data={data} />
      ) : entry ? (
        <NotLoaded title={entry.title} version={data.version} />
      ) : (
        <NotFound version={data.version} />
      )}
    </DocsLayout>
  );
}

function App({ data }: { data: SiteIndex }) {
  const page = useLoaderData<ReferencePage | null>();
  const SearchDialogWithData = useMemo(
    () => (props: SharedProps) => <Search {...props} pages={data.pages} />,
    [data],
  );
  return (
    <RootProvider search={{ SearchDialog: SearchDialogWithData }}>
      {/* A new page starts at the top (or at its #anchor); Back and Forward restore the
          position the reader left. Data routers only manage scroll when this is rendered. */}
      <ScrollRestoration />
      <Routes>
        <Route path="/" element={<Home pages={data.pages} version={data.version} />} />
        <Route path="*" element={<Documentation data={data} page={page} />} />
      </Routes>
    </RootProvider>
  );
}

// Installable and readable offline. Only built sites register it, so the dev server never
// serves stale modules from a cache. In a browser tab the pages a reader opened stay readable;
// the installed app saves every page.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const saveAll = () =>
    navigator.serviceWorker.ready.then(({ active }) => active?.postMessage('save-all'));
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch(() => {});
    if (matchMedia('(display-mode: standalone)').matches) void saveAll();
  });
  window.addEventListener('appinstalled', () => void saveAll());
}

animateMarks();
const container = document.getElementById('root');
if (!container) throw new Error('Missing documentation root');
const root = createRoot(container);
try {
  const data = await load<SiteIndex>('pages.json');
  // The router waits for a page's content before it shows the page, so the previous page stays
  // until then and Back finds a full-height page to restore the scroll position on.
  const loader = ({ params }: LoaderFunctionArgs) => {
    const url = `/${params['*'] ?? ''}`.replace(/\/$/, '');
    // Without content, Documentation says whether the page is missing or could not be loaded.
    return data.pages.some((entry) => entry.url === url) ? loadPage(url).catch(() => null) : null;
  };
  // Fumadocs' React Router provider revalidates through the data router APIs.
  const router = createBrowserRouter(
    [{ path: '*', loader, element: <App data={data} />, hydrateFallbackElement: <></> }],
    { basename: base.replace(/\/$/, '') },
  );
  root.render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
} catch (error) {
  root.render(<main role="alert">{String(error)}</main>);
}
