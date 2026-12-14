import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router';
import type { ReferencePage, SyntaxToken } from './model';
import { restoreSearch } from './search';
import './style.css';

interface ReferenceData {
  pages: ReferencePage[];
  search: Record<string, string>;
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
  const [copyStatus, setCopyStatus] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(tokens.map((token) => token.text).join(''));
      setCopyStatus('Copied');
    } catch {
      setCopyStatus('Select the code to copy it.');
    }
  }
  return (
    <div className="code-block">
      <button type="button" onClick={copy}>
        Copy code
      </button>
      <span role="status">{copyStatus}</span>
      <pre>
        <code>
          {tokens.map((token) => {
            const position = offset;
            offset += token.text.length;
            const target = pages.find(
              (candidate) =>
                candidate.title === token.text &&
                candidate.section === page.section &&
                candidate.url !== page.url,
            );
            if (target)
              return (
                <Link key={position} to={target.url} style={{ color: token.color }}>
                  {token.text}
                </Link>
              );
            return (
              <span key={position} style={{ color: token.color }}>
                {token.text}
              </span>
            );
          })}
        </code>
      </pre>
    </div>
  );
}

function Article({ page, pages }: { page: ReferencePage; pages: ReferencePage[] }) {
  if (page.html)
    return (
      <article>
        <p className="section">{page.section}</p>
        <h1>{page.title}</h1>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: Static repository Markdown, rendered with raw HTML disabled during the build. */}
        <div dangerouslySetInnerHTML={{ __html: page.html }} />
      </article>
    );
  return (
    <article>
      <p className="section">{page.section}</p>
      <h1>{page.title}</h1>
      <p>{page.description}</p>
      <Code tokens={page.code} page={page} pages={pages} />
      {page.notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
      {page.members.length > 0 && (
        <>
          <h2>Members</h2>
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
                      false && <small>Optional</small>}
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
          <h2>Examples</h2>
          <ul>
            {page.examples.map((url) => (
              <li key={url}>
                <Link to={url}>{pages.find((entry) => entry.url === url)?.title}</Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </article>
  );
}

function Reference({ data }: { data: ReferenceData }) {
  const { pathname } = useLocation();
  const [query, setQuery] = useState('');
  const [index] = useState(() => restoreSearch(data.search));
  const results = query.trim()
    ? index.search(query.trim()).map((id) => data.pages[Number(id)])
    : data.pages;
  const page = data.pages.find((entry) => entry.url === pathname.replace(/\/$/, ''));
  return (
    <>
      <header>
        <Link to="/">Joinbud</Link>
        <span>Documentation</span>
      </header>
      <div className="columns">
        <aside>
          <label htmlFor="search">Search documentation</label>
          <input
            id="search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <nav aria-label="Documentation">
            {Array.from(new Set(results.map((p) => p.section))).map((section) => (
              <section key={section}>
                <h2>{section}</h2>
                <ul>
                  {results
                    .filter((p) => p.section === section)
                    .map((p) => (
                      <li key={p.url}>
                        <NavLink to={p.url}>{p.title}</NavLink>
                      </li>
                    ))}
                </ul>
              </section>
            ))}
            {results.length === 0 && <p>No matching pages.</p>}
          </nav>
        </aside>
        <main>
          <Routes>
            <Route path="/" element={<Guide pages={data.pages} />} />
            <Route path="/docs" element={<Guide pages={data.pages} />} />
            <Route
              path="*"
              element={
                page ? (
                  <Article key={page.url} page={page} pages={data.pages} />
                ) : (
                  <h1>Page not found</h1>
                )
              }
            />
          </Routes>
        </main>
      </div>
    </>
  );
}

function Guide({ pages }: { pages: ReferencePage[] }) {
  return (
    <article>
      <h1>Joinbud documentation</h1>
      <p>
        Run the counter example to observe a signal, update its value and dispose of its
        subscription. Use the native analysis example from a contributor checkout with the compiler
        built.
      </p>
      <h2>Guides</h2>
      <ul>
        {pages
          .filter((p) => p.section === 'Guides')
          .map((p) => (
            <li key={p.url}>
              <Link to={p.url}>{p.title}</Link>
            </li>
          ))}
      </ul>
      <h2>Examples</h2>
      <ul>
        {pages
          .filter((p) => p.section === 'Examples')
          .map((p) => (
            <li key={p.url}>
              <Link to={p.url}>{p.title}</Link> — {p.description}
            </li>
          ))}
      </ul>
    </article>
  );
}

const container = document.getElementById('root');
if (!container) throw new Error('Missing documentation root');
const root = createRoot(container);
try {
  const response = await fetch('/reference.json');
  if (!response.ok) throw new Error(`Could not load documentation (HTTP ${response.status})`);
  const data: ReferenceData = await response.json();
  root.render(
    <StrictMode>
      <BrowserRouter>
        <Reference data={data} />
      </BrowserRouter>
    </StrictMode>,
  );
} catch (error) {
  root.render(<main role="alert">{String(error)}</main>);
}
