import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { type CSSProperties, useEffect, useState } from 'react';
import { Link } from 'react-router';
import logo from '../../../assets/logo.svg';
import type { ReferencePage } from './model';
import { siteLinks, VersionBadge } from './site';

const repository = 'https://github.com/knoxpo/joinbud';
/** The CLI's global install command per package manager, in the order the docs' tabs use. */
const installs = [
  { manager: 'npm', command: 'npm install -g @joinbud/cli' },
  { manager: 'pnpm', command: 'pnpm add -g @joinbud/cli' },
  { manager: 'Yarn', command: 'yarn global add @joinbud/cli' },
  { manager: 'Bun', command: 'bun add -g @joinbud/cli' },
] as const;
type Manager = (typeof installs)[number]['manager'];
/** The key the docs' package-manager tabs save their choice under, so both stay in step. */
const managerKey = 'joinbud-package-manager';

const features = [
  {
    title: 'Fine-grained signals',
    body: 'Dynamic dependency tracking, custom equality and deterministic cleanup. Update one value and only its readers run.',
    href: '/docs/signals',
    glyph: 'M4 12h4l3-7 4 14 3-7h2',
  },
  {
    title: 'Scoped dependency injection',
    body: 'Typed tokens and injectors with owner-bound lifetimes, so services are created and disposed with the React tree that owns them.',
    href: '/docs/dependency-injection',
    glyph: 'M5 5h5v5H5zM14 14h5v5h-5zM10 7.5h4.5V14',
  },
  {
    title: 'Recursive forms',
    body: 'Nested groups and arrays backed by signals, with dirty state, reset and Standard Schema validation.',
    href: '/docs/forms',
    glyph: 'M5 5h14M5 10h9M5 15h14M5 20h6',
  },
  {
    title: 'Typed first-party router',
    body: 'One route model for matching, guarded navigation, named outlets and authoritative server data.',
    href: '/docs/routing',
    glyph: 'M6 18a3 3 0 1 0 0-.01M18 6a3 3 0 1 0 0-.01M6 15V9a3 3 0 0 1 3-3h6',
  },
  {
    title: 'Streaming SSR and RSC',
    body: 'Per-request rendering on Bun and Node, safe state transfer, selective hydration and a Flight host.',
    href: '/docs/rendering',
    glyph: 'M4 7h16M4 12h10M4 17h6M17 14l3 3-3 3',
  },
  {
    title: 'Native compiler and LSP',
    body: 'A Rust compiler, analyzer, CLI and language server share one analysis, from the build to your editor.',
    href: '/docs/compiler',
    glyph: 'M8 6l-5 6 5 6M16 6l5 6-5 6M13.5 4l-3 16',
  },
];

const commands: Array<[string, string]> = [
  ['create', 'Scaffold an app wired to the framework packages'],
  ['dev', 'Vite dev server with compiler-aware hot reload'],
  ['build', 'Production build with a manifest'],
  ['test', 'Run the project tests'],
  ['analyze', 'Report routes and modules from the native analyzer'],
  ['package', 'Bundle a deployable Bun server'],
  ['doctor', 'Explain what is missing on this machine'],
  ['lsp', 'Language server for any editor over stdio'],
];

function SignalGraph() {
  const nodes = [
    [80, 70],
    [250, 40],
    [420, 90],
    [160, 190],
    [340, 210],
    [500, 200],
    [250, 300],
    [440, 320],
  ];
  const edges = [
    [0, 1],
    [1, 2],
    [0, 3],
    [1, 4],
    [2, 5],
    [3, 6],
    [4, 6],
    [4, 7],
    [5, 7],
  ];
  return (
    <svg
      viewBox="0 0 580 380"
      aria-hidden="true"
      className="jb-graph pointer-events-none absolute inset-0 h-full w-full"
    >
      <defs>
        <linearGradient id="jb-edge" x1="0" x2="1">
          <stop offset="0" stopColor="var(--color-fd-primary)" stopOpacity="0" />
          <stop offset="0.5" stopColor="var(--color-fd-primary)" stopOpacity="0.9" />
          <stop offset="1" stopColor="var(--color-fd-primary)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {edges.map(([from, to], index) => {
        const [x1, y1] = nodes[from];
        const [x2, y2] = nodes[to];
        return (
          <g key={`${from}-${to}`}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} className="stroke-fd-border" strokeWidth="1.5" />
            <line
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="url(#jb-edge)"
              strokeWidth="2.5"
              className="jb-pulse"
              style={{ animationDelay: `${index * 0.45}s` } as CSSProperties}
            />
          </g>
        );
      })}
      {nodes.map(([x, y], index) => (
        <g key={`${x}-${y}`}>
          <circle
            cx={x}
            cy={y}
            r="16"
            className="jb-halo fill-fd-primary/15"
            style={{ animationDelay: `${index * 0.3}s` } as CSSProperties}
          />
          <circle cx={x} cy={y} r="6" className="fill-fd-primary" />
        </g>
      ))}
    </svg>
  );
}

function savedManager(): Manager {
  try {
    const saved = sessionStorage.getItem(managerKey) ?? localStorage.getItem(managerKey);
    return installs.find((entry) => entry.manager === saved)?.manager ?? 'npm';
  } catch {
    return 'npm';
  }
}

function InstallCommand() {
  const [manager, setManager] = useState<Manager>('npm');
  const [copied, setCopied] = useState(false);
  // Read the saved choice after the first render, so the prerendered page and the client agree.
  useEffect(() => setManager(savedManager()), []);
  const command = installs.find((entry) => entry.manager === manager)?.command ?? '';
  const choose = (next: Manager) => {
    setManager(next);
    setCopied(false);
    try {
      sessionStorage.setItem(managerKey, next);
      localStorage.setItem(managerKey, next);
    } catch {}
  };
  return (
    <div className="w-full max-w-md overflow-hidden rounded-xl border bg-fd-card/80 text-sm shadow-sm backdrop-blur">
      <div role="tablist" aria-label="Package manager" className="flex border-b">
        {installs.map((entry) => (
          <button
            key={entry.manager}
            type="button"
            role="tab"
            aria-selected={entry.manager === manager}
            onClick={() => choose(entry.manager)}
            className={`flex-1 px-3 py-2 font-medium transition ${
              entry.manager === manager
                ? 'border-b-2 border-fd-primary text-fd-foreground'
                : 'text-fd-muted-foreground hover:text-fd-foreground'
            }`}
          >
            {entry.manager}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(command).catch(() => undefined);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="group flex w-full items-center gap-3 px-4 py-3 text-left font-mono transition hover:bg-fd-accent/40"
          aria-label={`Copy install command: ${command}`}
        >
          <span className="text-fd-primary">$</span>
          <span className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap">{command}</span>
          <span className="text-xs text-fd-muted-foreground group-hover:text-fd-foreground">
            {copied ? 'Copied' : 'Copy'}
          </span>
        </button>
      </div>
    </div>
  );
}

function CodeWindow({ example }: { example?: ReferencePage }) {
  if (!example) return null;
  const lines: ReferencePage['code'][] = [[]];
  for (const token of example.usage?.code ?? example.code)
    if (token.text === '\n') lines.push([]);
    else lines.at(-1)?.push(token);
  return (
    <div className="jb-window overflow-hidden rounded-2xl border bg-fd-card shadow-2xl shadow-fd-primary/10">
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <span className="size-3 rounded-full bg-red-400/80" />
        <span className="size-3 rounded-full bg-amber-400/80" />
        <span className="size-3 rounded-full bg-emerald-400/80" />
        <span className="ms-3 font-mono text-xs text-fd-muted-foreground">cart.tsx</span>
        <Link
          to={example.url}
          className="ms-auto text-xs text-fd-muted-foreground hover:text-fd-primary"
        >
          Checked in CI →
        </Link>
      </div>
      <pre className="shiki max-h-[26rem] overflow-auto p-4 text-[13px] leading-6">
        <code>
          {lines.map((line, row) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: Lines of a static listing never reorder.
            <div key={row}>
              {line.map((token, column) => (
                <span
                  // biome-ignore lint/suspicious/noArrayIndexKey: Tokens of a static listing never reorder.
                  key={column}
                  style={
                    { '--shiki-light': token.color, '--shiki-dark': token.dark } as CSSProperties
                  }
                >
                  {token.text}
                </span>
              ))}
              {line.length === 0 && ' '}
            </div>
          ))}
        </code>
      </pre>
    </div>
  );
}

export function Home({ pages, version }: { pages: ReferencePage[]; version: string }) {
  const example = pages.find((page) => page.url === '/docs/examples/signals-react');
  return (
    <HomeLayout
      nav={{
        title: (
          <span className="inline-flex items-center gap-2 font-semibold">
            <img src={logo} alt="" className="size-7" />
            Joinbud
          </span>
        ),
        url: '/',
        children: <VersionBadge version={version} />,
      }}
      githubUrl={repository}
      links={siteLinks}
    >
      <section className="relative isolate overflow-hidden">
        <div className="jb-grid absolute inset-0 -z-10" aria-hidden="true" />
        <div
          className="jb-glow absolute -top-40 left-1/2 -z-10 h-[36rem] w-[60rem] -translate-x-1/2"
          aria-hidden="true"
        />
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 pt-20 pb-16 lg:grid-cols-[1.1fr_1fr] lg:pt-28">
          <div>
            <p className="jb-rise inline-flex items-center gap-2 rounded-full border bg-fd-card/70 px-3 py-1 text-xs text-fd-muted-foreground backdrop-blur">
              <span className="size-1.5 rounded-full bg-fd-primary" />
              TypeScript application suite · React first · native tooling
            </p>
            <h1
              className="jb-rise mt-6 text-5xl font-semibold tracking-tight text-balance sm:text-6xl"
              style={{ animationDelay: '80ms' }}
            >
              Structure for <span className="jb-gradient-text">serious TypeScript apps.</span>
            </h1>
            <p
              className="jb-rise mt-6 max-w-xl text-lg text-fd-muted-foreground text-pretty"
              style={{ animationDelay: '160ms' }}
            >
              Joinbud gives your app the architecture large projects need: signals, dependency
              injection, recursive forms, a typed router and server rendering, with a native
              compiler, CLI and language server. The core is framework-agnostic; React is the first
              renderer it supports.
            </p>
            <div
              className="jb-rise mt-8 flex flex-wrap items-center gap-3"
              style={{ animationDelay: '240ms' }}
            >
              <Link
                to="/docs/quick-start"
                className="rounded-xl bg-fd-primary px-5 py-3 text-sm font-medium text-fd-primary-foreground shadow-lg shadow-fd-primary/25 transition hover:opacity-90"
              >
                Get started
              </Link>
              <Link
                to="/docs"
                className="rounded-xl border bg-fd-card/70 px-5 py-3 text-sm font-medium backdrop-blur transition hover:border-fd-primary/60"
              >
                Read the docs
              </Link>
            </div>
            <div className="jb-rise mt-6" style={{ animationDelay: '320ms' }}>
              <InstallCommand />
            </div>
          </div>
          <div className="relative min-h-[22rem] min-w-0">
            <SignalGraph />
            <div className="relative lg:translate-y-6">
              <CodeWindow example={example} />
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 py-20">
        <h2 className="text-3xl font-semibold tracking-tight">One model, from state to server</h2>
        <p className="mt-3 max-w-2xl text-fd-muted-foreground">
          Thirteen focused packages that compose without hidden globals. Pick what you need.
        </p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((feature) => (
            <Link
              key={feature.title}
              to={feature.href}
              className="jb-card group relative overflow-hidden rounded-2xl border bg-fd-card p-6 transition hover:-translate-y-0.5 hover:border-fd-primary/50"
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="size-9 rounded-lg bg-fd-primary/10 p-2 text-fd-primary"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d={feature.glyph} />
              </svg>
              <h3 className="mt-4 font-semibold">{feature.title}</h3>
              <p className="mt-2 text-sm text-fd-muted-foreground">{feature.body}</p>
              <span className="mt-4 inline-block text-sm text-fd-primary opacity-0 transition group-hover:opacity-100">
                Learn more →
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section className="border-y bg-fd-secondary/40">
        <div className="mx-auto grid max-w-6xl gap-10 px-6 py-20 lg:grid-cols-2">
          <div>
            <h2 className="text-3xl font-semibold tracking-tight">
              Build time in Rust. Runtime in TypeScript.
            </h2>
            <p className="mt-3 text-fd-muted-foreground">
              The native tools read your routes and modules once, then feed the compiler, the CLI
              and the language server. The browser only ships the small packages you import.
            </p>
            <div className="mt-8 grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-sm">
              <div className="rounded-xl border bg-fd-card p-4">
                <p className="font-mono text-xs text-fd-primary">native</p>
                <ul className="mt-2 space-y-1">
                  <li>Compiler</li>
                  <li>Analyzer</li>
                  <li>CLI</li>
                  <li>Language server</li>
                </ul>
              </div>
              <svg viewBox="0 0 40 24" className="w-10 text-fd-primary" aria-hidden="true">
                <path
                  d="M2 12h32m-6-6 6 6-6 6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className="jb-flow"
                />
              </svg>
              <div className="rounded-xl border bg-fd-card p-4">
                <p className="font-mono text-xs text-fd-primary">@joinbud/*</p>
                <ul className="mt-2 space-y-1">
                  <li>signals · di · react</li>
                  <li>forms · resource · store</li>
                  <li>router · ssr · http</li>
                  <li>vite · compiler</li>
                </ul>
              </div>
            </div>
          </div>
          <div className="rounded-2xl border bg-fd-card font-mono text-sm shadow-xl">
            <div className="border-b px-4 py-3 text-xs text-fd-muted-foreground">
              joinbud --help
            </div>
            <ul className="divide-y">
              {commands.map(([command, description]) => (
                <li key={command} className="flex gap-4 px-4 py-2.5">
                  <span className="w-20 shrink-0 text-fd-primary">{command}</span>
                  <span className="text-fd-muted-foreground">{description}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 py-20">
        <h2 className="text-3xl font-semibold tracking-tight">In your editor</h2>
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {[
            [
              'VS Code',
              'From the Marketplace or Open VSX. Diagnostics, completions and route refactors next to TypeScript.',
            ],
            [
              'Zed',
              'From the extension gallery. Uses joinbud on your PATH, or downloads the released CLI.',
            ],
            [
              'Any LSP client',
              'Run joinbud lsp --stdio from Neovim, Helix or anything that speaks the protocol.',
            ],
          ].map(([title, body]) => (
            <div key={title} className="rounded-2xl border bg-fd-card p-6">
              <h3 className="font-semibold">{title}</h3>
              <p className="mt-2 text-sm text-fd-muted-foreground">{body}</p>
            </div>
          ))}
        </div>
        <p className="mt-6 text-sm">
          <Link to="/docs/editors" className="text-fd-primary hover:underline">
            Editor setup →
          </Link>
        </p>
      </section>

      <section className="relative isolate overflow-hidden border-t">
        <div
          className="jb-glow absolute -bottom-48 left-1/2 -z-10 h-[30rem] w-[50rem] -translate-x-1/2"
          aria-hidden="true"
        />
        <div className="mx-auto max-w-3xl px-6 py-24 text-center">
          <h2 className="text-4xl font-semibold tracking-tight">Start building</h2>
          <p className="mt-4 text-fd-muted-foreground">
            Scaffold an app, run it, and open the docs when you need them.
          </p>
          <div className="mt-8 flex justify-center">
            <InstallCommand />
          </div>
          <p className="mt-10 text-xs text-fd-muted-foreground">
            Open source under MIT OR Apache-2.0 ·{' '}
            <a href={repository} className="hover:text-fd-foreground">
              GitHub
            </a>
          </p>
        </div>
      </section>
    </HomeLayout>
  );
}
