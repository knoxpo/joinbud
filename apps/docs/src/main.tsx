import type * as PageTree from 'fumadocs-core/page-tree';
import { experimental_useSearch as useSearch } from 'fumadocs-core/search/client';
import { CodeBlock, Pre } from 'fumadocs-ui/components/codeblock';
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
import { type CSSProperties, type MouseEvent, StrictMode, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import {
  createBrowserRouter,
  Link,
  Route,
  RouterProvider,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router';
import logo from '../../../assets/logo.svg';
import { Home } from './home';
import type { ReferencePage, SyntaxToken } from './model';
import { restoreSearch } from './search';
import './style.css';

interface ReferenceData {
  pages: ReferencePage[];
  search: Record<string, string>;
  tree: PageTree.Root;
}

/** Deployment base path, for example `/joinbud/` on GitHub Pages. */
const base = import.meta.env.BASE_URL;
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
  pages: ReferencePage[];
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
    <CodeBlock>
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
  if (page.cards || isExample(page)) return [];
  const entry = (title: string, id: string) => ({ title, url: `#${id}`, depth: 2 });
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
  return (
    <div className="not-prose grid gap-3 sm:grid-cols-2">
      {cards.map((card) => (
        <Link
          key={card.url}
          to={card.url}
          className="group rounded-xl border bg-fd-card p-4 transition-colors hover:border-fd-primary/50 hover:bg-fd-accent/40"
        >
          <span className="flex items-baseline justify-between gap-3">
            <span className="font-medium group-hover:text-fd-primary">{card.title}</span>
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
    </>
  );
}

function ApiBody({ page, pages }: { page: ReferencePage; pages: ReferencePage[] }) {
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
        </>
      )}
      {page.usage && (
        <>
          <h2 id="usage">Usage</h2>
          <Code tokens={page.usage.code} page={page} pages={pages} />
          <p>
            <Link to={page.usage.example}>See the complete, checked example</Link>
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

function Article({ page, pages }: { page: ReferencePage; pages: ReferencePage[] }) {
  const onClick = useInternalLinks();
  return (
    <DocsPage toc={toc(page)} breadcrumb={{ includeSeparator: true }}>
      <DocsTitle>{page.title}</DocsTitle>
      {!page.html && <DocsDescription>{page.description}</DocsDescription>}
      <DocsBody onClick={onClick}>
        {page.html ? (
          // biome-ignore lint/security/noDangerouslySetInnerHtml: Static repository Markdown, rendered with raw HTML disabled during the build.
          <div dangerouslySetInnerHTML={{ __html: withBase(page.html) }} />
        ) : page.cards ? (
          <Cards cards={page.cards} />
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

function NotFound() {
  return (
    <DocsPage>
      <DocsTitle>Page not found</DocsTitle>
      <DocsDescription>
        This page does not exist. Use search or the sidebar to find what you need.
      </DocsDescription>
    </DocsPage>
  );
}

function Search({ data, ...props }: SharedProps & { data: ReferenceData }) {
  const index = useMemo(() => restoreSearch(data.search), [data]);
  const search = useSearch((query) =>
    index.search(query.trim(), { limit: 20 }).map((id) => {
      const page = data.pages[Number(id)];
      return {
        id: page.url,
        url: page.url,
        type: 'page' as const,
        content: page.title,
        breadcrumbs: [page.section],
      };
    }),
  );
  return (
    <SearchDialog {...search} {...props}>
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput aria-label="Search documentation" />
          <SearchDialogClose />
        </SearchDialogHeader>
        <SearchDialogList Empty={() => <p className="p-4 text-sm">No matching pages.</p>} />
      </SearchDialogContent>
    </SearchDialog>
  );
}

function Documentation({ data }: { data: ReferenceData }) {
  const { pathname } = useLocation();
  const page = data.pages.find((entry) => entry.url === pathname.replace(/\/$/, ''));
  return (
    <DocsLayout
      tree={data.tree}
      nav={{
        title: (
          <span className="inline-flex items-center gap-2 font-semibold">
            <img src={logo} alt="" className="size-7" />
            Joinbud
          </span>
        ),
        url: '/',
        mode: 'top',
      }}
      tabMode="navbar"
      githubUrl={repository}
    >
      {page ? <Article key={page.url} page={page} pages={data.pages} /> : <NotFound />}
    </DocsLayout>
  );
}

function App({ data }: { data: ReferenceData }) {
  const SearchDialogWithData = useMemo(
    () => (props: SharedProps) => <Search {...props} data={data} />,
    [data],
  );
  return (
    <RootProvider search={{ SearchDialog: SearchDialogWithData }}>
      <Routes>
        <Route path="/" element={<Home pages={data.pages} />} />
        <Route path="*" element={<Documentation data={data} />} />
      </Routes>
    </RootProvider>
  );
}

const container = document.getElementById('root');
if (!container) throw new Error('Missing documentation root');
const root = createRoot(container);
try {
  const response = await fetch(`${base}reference.json`);
  if (!response.ok) throw new Error(`Could not load documentation (HTTP ${response.status})`);
  const data: ReferenceData = await response.json();
  // Fumadocs' React Router provider revalidates through the data router APIs.
  const router = createBrowserRouter([{ path: '*', element: <App data={data} /> }], {
    basename: base.replace(/\/$/, ''),
  });
  root.render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
} catch (error) {
  root.render(<main role="alert">{String(error)}</main>);
}
