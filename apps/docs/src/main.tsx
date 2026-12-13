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
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  EditOnGitHub,
} from 'fumadocs-ui/layouts/docs/page';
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
  return (
    <CodeBlock>
      <Pre className="shiki">
        <code>
          {tokens.map((token) => {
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
                <Link
                  key={position}
                  to={target.url}
                  style={style}
                  className="underline decoration-dotted"
                >
                  {token.text}
                </Link>
              );
            return (
              <span key={position} style={style}>
                {token.text}
              </span>
            );
          })}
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

function toc(page: ReferencePage) {
  if (page.toc) return page.toc;
  return [
    { title: 'Signature', url: '#signature', depth: 2 },
    ...(page.members.length ? [{ title: 'Members', url: '#members', depth: 2 }] : []),
    ...(page.examples.length ? [{ title: 'Examples', url: '#examples', depth: 2 }] : []),
  ];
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
        ) : (
          <>
            <h2 id="signature">Signature</h2>
            <Code tokens={page.code} page={page} pages={pages} />
            {page.notes.map((note) => (
              <p key={note}>{note}</p>
            ))}
            {page.members.length > 0 && (
              <>
                <h2 id="members">Members</h2>
                <table>
                  <thead>
                    <tr>
                      <th>Signature</th>
                      <th>Behavior</th>
                    </tr>
                  </thead>
                  <tbody>
                    {page.members.map((member) => (
                      <tr key={member.signature}>
                        <td>
                          <code>{member.signature}</code>
                          {page.properties?.find((prop) => prop.name === member.name)?.required ===
                            false && (
                            <small className="ms-2 text-fd-muted-foreground">Optional</small>
                          )}
                        </td>
                        <td>
                          {member.description}
                          {member.notes.map((note) => (
                            <p key={note}>{note}</p>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            {page.examples.length > 0 && (
              <>
                <h2 id="examples">Examples</h2>
                <ul>
                  {page.examples.map((url) => (
                    <li key={url}>
                      <Link to={url}>{pages.find((entry) => entry.url === url)?.title}</Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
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
        url: '/docs',
      }}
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
