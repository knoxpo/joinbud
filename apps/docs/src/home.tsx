import { signal } from '@joinbud/delta';
import { useSignalValue } from '@joinbud/react';
import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Benchmark } from './bench';
import { loadPage } from './data';
import { iconNamed, JoinbudMark, PackageMark } from './icons';
import { builtOn } from './logos';
import type { PageEntry, SyntaxToken } from './model';
import { Playground } from './playground';
import { Copyright, company, siteLinks, VersionBadge } from './site';
import { socialPaths } from './social';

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

// ---------------------------------------------------------------------------------------------
// Data. Every number on this page is either counted live by the playground or quoted from
// benchmarks/README.md; nothing is estimated.

const rivals = [
  { label: 'Plain React', tone: '#f97316' },
  { label: 'Zustand', tone: '#eab308' },
  { label: 'Preact Signals', tone: '#a855f7' },
  { label: 'Joinbud', tone: 'var(--color-fd-primary)' },
];
/** Re-renders after one change, as the playground's four trees count them. */
const renders = [
  { label: 'Counter, + 1', counts: [5, 2, 2, 2] },
  { label: 'Cart, + on one row', counts: [7, 2, 2, 2] },
  { label: 'Form, one keystroke', counts: [5, 1, 1, 1] },
  { label: 'Native window, a click', counts: [6, 1, 1, 1] },
];

/** b-compute/4, December 17, 2026, Bun 1.4.5 on an M5 Max: medians of 30 paired rounds. */
const compute = [
  { work: '2,000,000 rounds of 64-bit mixing', ts: 84.8, rust: 2.34, unit: 'ms' },
  { work: '1,000,000 f64 in and out', ts: 3.73, rust: 0.965, unit: 'ms' },
  { work: 'A tiny call', ts: 0.05, rust: 0.27, unit: 'µs' },
];

/** JoinBud Delta at 100,000 rows, from docs/delta/performance (Bun 1.4.5, M5 Max, medians). */
const deltaRows = [
  {
    work: 'Change one row, read the total',
    rows: [
      ['JoinBud Delta', 0.24, '0.24 µs'],
      ['Full re-sum', 99.7, '99.7 µs'],
    ],
  },
  {
    work: 'Change one row, read a grouped, filtered sum',
    rows: [
      ['JoinBud Delta', 0.38, '0.38 µs'],
      ['TanStack DB', 9.26, '9.26 µs'],
    ],
  },
  {
    work: 'Change one row, read the top 10 by amount',
    rows: [
      ['JoinBud Delta', 14.4, '14.4 µs'],
      ['TanStack DB', 70.6, '70.6 µs'],
    ],
  },
] as const;

/** Median over 15 kernel workloads as a multiple of alien-signals' time, from the
 * performance page (M5 Max, medians). */
const deltaKernel = [
  {
    work: 'Bun 1.4.5',
    rows: [
      ['JoinBud Delta', 0.8, '0.80×'],
      ['alien-signals', 1, '1.00×'],
      ['Preact Signals', 1.15, '1.15×'],
    ],
  },
  {
    work: 'Node 24.17',
    rows: [
      ['alien-signals', 1, '1.00×'],
      ['JoinBud Delta', 1.2, '1.20×'],
      ['Preact Signals', 1.61, '1.61×'],
    ],
  },
] as const;

/** What a Delta graph holds, for the Delta module panel. */
const deltaPieces: Array<[string, string, string]> = [
  ['Signals', '/docs/delta/signals', 'signal, computed, effect and watch owned by scopes'],
  [
    'Collections',
    '/docs/delta/collections',
    'filter, groupBy, sum, sortBy and joins, kept current per row',
  ],
  ['Stores and atoms', '/docs/delta/stores', 'Field handles, scoped atoms, cancellable resources'],
  ['Bindings', '/docs/delta/react', 'React, Preact, Vue and Angular'],
];

/** What JoinBud Gate covers, for the Gate module panel. */
const gatePieces: Array<[string, string, string]> = [
  ['Definitions', '/docs/gate/definitions', 'Boolean, text, number, JSON and variant features'],
  ['Targeting', '/docs/gate/targeting', 'Conditions, percentage rollouts and time windows'],
  ['Labs', '/docs/gate/labs', 'Features that users switch on for themselves'],
  ['Delivery', '/docs/gate/providers', 'Remote configuration with retries and a cache'],
  ['Governance', '/docs/gate/control-plane', 'Review, audit log, rollback and kill switches'],
  ['Self-hosting', '/docs/gate/self-hosting', 'From a file to your own server and database'],
  ['Bindings', '/docs/gate/react', 'React, Angular, Vue, Svelte, Delta and OpenFeature'],
];

/** The order of a decision, shortened from docs/gate/how-it-works. */
const gateSteps: Array<[string, string]> = [
  ['Is it denied?', 'A kill switch, the time window, eligibility or the tenant can rule it out.'],
  ['Which source has a value?', 'Policy first, then the tenant, the user, the rules, the default.'],
  ['Do the other features allow it?', 'Prerequisites must hold, and a group has one winner.'],
];

/** Joinbud Native, Electron and Tauri, from each project's documented architecture. */
const stacks = ['Joinbud Native', 'Electron', 'Tauri'];

const desktop: Array<[string, string, string, string]> = [
  ['Draws the UI with', 'GPUI, on the GPU', 'A bundled Chromium', "The system's web view"],
  ['Ships a browser engine', 'No', 'Yes, Chromium', 'No'],
  ['You write the UI in', 'React', 'Any web framework', 'Any web framework'],
  [
    'App logic runs in',
    'A Node.js or Bun worker, plus Rust crates',
    'Node.js main process',
    'A Rust core',
  ],
  [
    'HTML and CSS',
    'Every HTML element, Tailwind classes; no transforms, filters or animations',
    'Everything Chromium supports',
    'What the system web view supports',
  ],
  [
    'Looks the same on every OS',
    'Yes, one renderer',
    'Yes, one engine',
    'Varies with the web view',
  ],
  ['Status', 'Preview', 'Stable', 'Stable'],
];

const commands: Array<[string, string]> = [
  ['create', 'Scaffold a web or native app'],
  ['dev', 'Dev server with compiler-aware hot reload'],
  ['build', 'Production build with a manifest'],
  ['test', 'Run the project tests'],
  ['analyze', 'Report routes and modules'],
  ['package', 'Bundle a deployable Bun server'],
  ['doctor', 'Explain what this machine is missing'],
  ['native', 'Desktop apps and HTTP servers'],
  ['delta', 'Check Delta code'],
  ['gate', 'Check and publish feature flags'],
  ['lsp', 'Language server over stdio'],
];

const plugins: Array<[string, string, string]> = [
  ['Vite plugin', '/docs/vite', 'Fast Refresh, HMR and the default web setup'],
  ['Bun plugin', '/docs/bun', 'One tool for install, test and bundle'],
  ['Compiler', '/docs/compiler', 'Route contracts, compiled components, provider analysis'],
  ['Rust compute', '/docs/compute', 'Import Rust functions with typed bindings'],
  ['Decorators', '/docs/decorators', '@injectable, @cache and your own, on plain functions'],
  ['Editors', '/docs/editors', 'The same diagnostics in VS Code, Zed and any LSP client'],
];

/** Yes, partly (by hand) or no, for Plain React, Zustand, Preact Signals and Joinbud. */
type Mark = 'yes' | 'part' | 'no';
const features: Array<[string, Array<[string, string, [Mark, Mark, Mark, Mark]]>]> = [
  [
    'State',
    [
      [
        'Fine-grained re-renders',
        'Only components that read a changed value',
        ['no', 'yes', 'yes', 'yes'],
      ],
      [
        'Cached derived values',
        'Recomputed only when an input changes',
        ['no', 'part', 'yes', 'yes'],
      ],
      [
        'Usable without React',
        'Drive and test state from plain TypeScript',
        ['no', 'yes', 'yes', 'yes'],
      ],
      [
        'A store per request or test',
        'Without wiring your own context',
        ['part', 'part', 'part', 'yes'],
      ],
    ],
  ],
  [
    'Architecture',
    [
      [
        'Dependency injection',
        'Services scoped to a component tree, with lifecycles',
        ['part', 'no', 'no', 'yes'],
      ],
      [
        'Forms with validation',
        'Nested groups and arrays, Standard Schema',
        ['no', 'no', 'no', 'yes'],
      ],
      ['Typed router', 'Guards, named outlets and server data', ['no', 'no', 'no', 'yes']],
      [
        'Streaming SSR with state transfer',
        'Per-request services, selective hydration',
        ['part', 'part', 'part', 'yes'],
      ],
    ],
  ],
  [
    'Tooling',
    [
      ['Native desktop window', 'The same React rendered by GPUI', ['no', 'no', 'no', 'yes']],
      [
        'Rust compiler, CLI and language server',
        'One analysis for build and editor',
        ['no', 'no', 'no', 'yes'],
      ],
      ['React components', 'Your components stay React', ['yes', 'yes', 'yes', 'yes']],
    ],
  ],
];

/** Checked examples shown in "Built in"; their code comes from the build, so it never drifts. */
const apis = [
  ['signals', '/docs/examples/signals-react', '/docs/signals', 'Signals'],
  ['di', '/docs/examples/di-react', '/docs/dependency-injection', 'Dependency injection'],
  ['forms', '/docs/examples/forms', '/docs/forms', 'Forms'],
  ['router', '/docs/examples/routing-define', '/docs/routing', 'Router'],
  ['resources', '/docs/examples/state-resource-react', '/docs/resources', 'Resources'],
  ['ssr', '/docs/examples/rendering-request-scopes', '/docs/rendering', 'Server rendering'],
  ['workspace', '/docs/examples/workspace-zed', '/docs/workspaces', 'Workspaces'],
  ['windows', '/docs/examples/native-windows', '/docs/native', 'Native windows'],
  ['compute', '/docs/examples/compute-resource', '/docs/compute', 'Rust compute'],
  ['gate', '/docs/examples/gate-quick-start', '/docs/gate', 'Feature flags'],
] as const;

const highlights: Array<[string, string]> = [
  ['native-react', 'Every HTML element renders in a native window'],
  ['events', 'Bubble and capture as in React DOM'],
  ['tailwind', 'Tailwind v4 classes and variants in the window'],
  ['runtime', 'Run the worker on Node.js or Bun'],
  ['compute', 'Call Rust crates from a native app'],
];

// ---------------------------------------------------------------------------------------------
// Pieces

function savedManager(): Manager {
  try {
    const saved = sessionStorage.getItem(managerKey) ?? localStorage.getItem(managerKey);
    return installs.find((entry) => entry.manager === saved)?.manager ?? 'npm';
  } catch {
    return 'npm';
  }
}

function InstallCommand({ tone = 'card' }: { tone?: 'card' | 'ink' }) {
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
    <div className="w-full max-w-lg text-sm">
      <button
        type="button"
        onClick={async () => {
          await navigator.clipboard.writeText(command).catch(() => undefined);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className={`jb-cut group flex w-full items-center gap-3 px-4 py-3.5 text-left font-mono transition ${
          tone === 'ink'
            ? 'bg-neutral-950 text-neutral-100'
            : 'border bg-fd-card hover:border-fd-primary/50'
        }`}
        aria-label={`Copy install command: ${command}`}
      >
        <span className={tone === 'ink' ? 'text-neutral-400' : 'text-fd-primary'}>$</span>
        <span className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap">{command}</span>
        <span className="text-xs opacity-60 group-hover:opacity-100">
          {copied ? 'Copied' : 'Copy'}
        </span>
      </button>
      <div role="tablist" aria-label="Package manager" className="mt-2 inline-flex border">
        {installs.map((entry) => (
          <button
            key={entry.manager}
            type="button"
            role="tab"
            aria-selected={entry.manager === manager}
            onClick={() => choose(entry.manager)}
            className={`px-2.5 py-1 text-xs transition ${
              entry.manager === manager
                ? tone === 'ink'
                  ? 'bg-neutral-950 text-neutral-100'
                  : 'bg-fd-secondary text-fd-foreground'
                : 'opacity-70 hover:opacity-100'
            }`}
          >
            {entry.manager}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Horizontal bar with an end label, scaled within its group. */
function Bar({
  label,
  value,
  max,
  text,
  tone,
  strong,
}: {
  label: string;
  value: number;
  max: number;
  text: string;
  tone: string;
  strong?: boolean;
}) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr_4.5rem] items-center gap-3 py-1 text-sm">
      <span className={`truncate ${strong ? 'font-semibold' : 'text-fd-muted-foreground'}`}>
        {label}
      </span>
      <span className="h-2.5 overflow-hidden bg-fd-secondary">
        <span
          className="jb-bar block h-full"
          style={{ width: `${Math.max(3, (value / max) * 100)}%`, background: tone }}
        />
      </span>
      <span
        className={`text-end font-mono tabular-nums ${strong ? 'font-semibold' : 'text-fd-muted-foreground'}`}
      >
        {text}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Hero: a live dependency graph on a real signal

const heroCount = signal(0);

/** Graph layout in SVG units: one signal, one computed value, four components. */
const graph = {
  count: [70, 150],
  double: [210, 215],
  components: [
    { name: 'Header', y: 45, reads: null },
    { name: 'Display', y: 115, reads: 'count' },
    { name: 'Double', y: 185, reads: 'double' },
    { name: 'Controls', y: 255, reads: null },
  ],
} as const;

function SignalGraph() {
  const value = useSignalValue(heroCount);
  const [touched, setTouched] = useState(false);
  // Play on its own until someone clicks, unless they prefer reduced motion. Client only.
  useEffect(() => {
    if (touched || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setInterval(() => heroCount.update((n) => n + 1), 2600);
    return () => clearInterval(timer);
  }, [touched]);
  const [cx, cy] = graph.count;
  const [dx, dy] = graph.double;
  const edge = (x1: number, y1: number, x2: number, y2: number) =>
    `M${x1} ${y1} C${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}`;
  const live = value > 0;
  return (
    <div className="jb-graph-card w-full max-w-xl border bg-fd-card/90 p-4 shadow-2xl backdrop-blur sm:p-5">
      <div className="flex items-center gap-2 text-xs">
        <span className="size-2 animate-pulse rounded-full bg-fd-primary" />
        <span className="font-medium">Live dependency graph</span>
        <span className="ms-auto font-mono text-fd-muted-foreground">@joinbud/delta</span>
      </div>
      <svg
        viewBox="0 0 470 300"
        className="mt-3 w-full"
        role="img"
        aria-label="count feeds Display and double; double feeds Double. Header and Controls read nothing."
      >
        <g key={value} data-live={live || undefined} className="jb-graph">
          {[
            [edge(cx + 46, cy, 380, 115), ''],
            [edge(cx + 46, cy, dx - 44, dy), ''],
            [edge(dx + 44, dy, 380, 185), ' jb-pulse-late'],
          ].map(([d, late]) => (
            <g key={d}>
              <path d={d} className="jb-edge" />
              <path d={d} className={`jb-pulse${late}`} />
            </g>
          ))}
          {graph.components.map((component) => (
            <g
              key={component.name}
              className={
                component.reads
                  ? component.reads === 'double'
                    ? 'jb-node jb-node-late'
                    : 'jb-node'
                  : 'jb-node-idle'
              }
            >
              <rect x="380" y={component.y - 22} width="84" height="44" rx="3" />
              <text x="422" y={component.y - 3} textAnchor="middle" className="jb-node-name">
                {`<${component.name}>`}
              </text>
              <text x="422" y={component.y + 13} textAnchor="middle" className="jb-node-value">
                {component.name === 'Display'
                  ? value
                  : component.name === 'Double'
                    ? value * 2
                    : 'idle'}
              </text>
            </g>
          ))}
        </g>
        <g className="jb-source">
          <rect x={cx - 46} y={cy - 26} width="92" height="52" rx="6" />
          <text x={cx} y={cy - 4} textAnchor="middle" className="jb-node-name">
            signal
          </text>
          <text x={cx} y={cy + 13} textAnchor="middle" className="jb-node-value">
            count = {value}
          </text>
        </g>
        <g className="jb-derived">
          <rect x={dx - 44} y={dy - 22} width="88" height="44" rx="6" />
          <text x={dx} y={dy - 3} textAnchor="middle" className="jb-node-name">
            computed
          </text>
          <text x={dx} y={dy + 13} textAnchor="middle" className="jb-node-value">
            double = {value * 2}
          </text>
        </g>
      </svg>
      <div className="mt-3 flex flex-wrap items-center gap-3 border-t pt-4">
        <button
          type="button"
          onClick={() => {
            setTouched(true);
            heroCount.update((n) => n + 1);
          }}
          className=" bg-fd-primary px-3.5 py-2 font-mono text-xs font-semibold text-fd-primary-foreground transition hover:opacity-90 active:scale-95"
        >
          count.update(n =&gt; n + 1)
        </button>
        <p className="min-w-[14rem] flex-1 text-xs text-fd-muted-foreground">
          <strong className="text-fd-foreground">2 of 4</strong> components re-render. Header and
          Controls never do.
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Modules

interface Module {
  id: string;
  name: string;
  tone: string;
  tagline: string;
  body: string;
  terminal: string[];
  docs: [string, string];
  panel: ReactNode;
  /** Stack the panel under the intro so a wide table gets the full width. */
  wide?: boolean;
  /** Shown under the docs link, in the intro column. */
  aside?: ReactNode;
}

/** The framework packages as layers: each one builds only on the layers below it. */
const layers: Array<[layer: string, packages: string[], note: string]> = [
  ['Your app', ['components', 'services', 'routes'], 'Plain React and TypeScript'],
  ['React bindings', ['react', 'forms', 'ssr'], 'Hooks, providers, streaming'],
  ['Structure', ['di', 'router'], 'Scopes, lifecycles, typed routes'],
  ['State', ['store', 'resource', 'http', 'interop'], 'Objects, async data, requests'],
  ['Reactivity', ['delta'], 'signal · computed · effect · scope'],
];

/** The Delta packages as layers, the same way. */
const deltaLayers: Array<[layer: string, packages: string[], note: string]> = [
  [
    'Bindings',
    ['delta-react', 'delta-preact', 'delta-vue', 'delta-angular'],
    'Hooks, refs, signals',
  ],
  ['State', ['delta/store', 'delta/atoms', 'delta/resources'], 'Fields, atoms, async data'],
  ['Collections', ['delta/collections', 'delta/transaction'], 'Kept current per row'],
  ['Kernel', ['delta'], 'signal · computed · effect · scope'],
];

/** The Gate packages as layers, the same way. */
const gateLayers: Array<[layer: string, packages: string[], note: string]> = [
  ['Tools', ['gate-admin'], 'Console; joinbud gate on the command line'],
  ['Server', ['gate-server'], 'Request decisions, control plane'],
  [
    'Bindings',
    [
      'gate-react',
      'gate-angular',
      'gate-vue',
      'gate-svelte',
      'gate-delta',
      'gate-joinbud',
      'gate-openfeature',
    ],
    'Hooks, signals, refs, stores',
  ],
  ['Engine', ['gate'], 'definitions · rules · scopes'],
];

function FrameworkLayers() {
  return (
    <Layers
      layers={layers}
      app
      footer="compiled by the Rust compiler, inspected by @joinbud/devtools"
    />
  );
}

function DeltaLayers() {
  return (
    <Layers layers={deltaLayers} footer="no dependencies, inspected by @joinbud/delta/devtools" />
  );
}

function GateLayers() {
  return (
    <Layers layers={gateLayers} footer="the engine has no dependencies, the rest is optional" />
  );
}

function Layers({
  layers,
  footer,
  app = false,
}: {
  layers: Array<[layer: string, packages: string[], note: string]>;
  footer: string;
  /** The top layer is the user's own app, named without a package scope. */
  app?: boolean;
}) {
  return (
    <figure className="mt-8 border-t pt-6">
      <figcaption className="text-sm font-semibold">How the packages compose</figcaption>
      <p className="mt-1 text-xs text-fd-muted-foreground">
        Each layer builds only on the ones below it. Adopt from the bottom up.
      </p>
      <ol className="mt-4 grid gap-1.5">
        {layers.map(([layer, packages, note], index) => (
          <li
            key={layer}
            className="jb-layer border px-3 py-2.5"
            style={{ '--jb-depth': index / (layers.length - 1) } as CSSProperties}
          >
            <span className="flex items-baseline justify-between gap-3">
              <span className="text-xs font-semibold">{layer}</span>
              <span className="truncate text-[11px] text-fd-muted-foreground">{note}</span>
            </span>
            <span className="mt-1.5 flex flex-wrap gap-1">
              {packages.map((name) => (
                <code
                  key={name}
                  data-marks
                  className="inline-flex items-center gap-1 border bg-fd-background/60 px-1.5 py-0.5 font-mono text-[11px]"
                >
                  <PackageMark name={name} className="size-4" />
                  {app && index === 0 ? name : `@joinbud/${name}`}
                </code>
              ))}
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-3 flex items-center gap-2 text-[11px] text-fd-muted-foreground">
        <span className="h-px flex-1 bg-fd-border" />
        {footer}
        <span className="h-px flex-1 bg-fd-border" />
      </p>
    </figure>
  );
}

/** What a module holds, each part linked to its guide. */
function Pieces({ pieces }: { pieces: Array<[string, string, string]> }) {
  return (
    <ul className="mt-4 divide-y text-sm">
      {pieces.map(([name, href, description]) => (
        <li key={name}>
          <Link
            to={href}
            className="group grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 py-2.5 sm:flex sm:items-baseline"
          >
            <span className="font-medium group-hover:text-fd-primary sm:w-32 sm:shrink-0">
              {name}
            </span>
            <span className="col-span-2 row-start-2 text-fd-muted-foreground sm:flex-1">
              {description}
            </span>
            <span className="col-start-2 row-start-1 text-fd-muted-foreground group-hover:text-fd-primary">
              →
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** A module's product mark. */
function ModuleMark({ name, className }: { name: string; className: string }) {
  const icon = iconNamed(name);
  if (!icon) return null;
  const [Glyph] = icon;
  return <Glyph className={className} />;
}

const modules: Module[] = [
  {
    id: 'framework',
    name: 'Framework',
    tone: '#2dd4bf',
    tagline: 'Delta state, DI, forms, router, SSR',
    body: 'Reactive state on JoinBud Delta, scoped dependency injection, recursive forms, a typed router and streaming SSR. A framework-agnostic core, with React as the first renderer.',
    terminal: [
      'npm i @joinbud/delta @joinbud/react',
      'npm i @joinbud/di @joinbud/forms @joinbud/router',
    ],
    docs: ['Framework docs', '/docs'],
    aside: <FrameworkLayers />,
    panel: (
      <>
        <p className="text-sm font-semibold">Components React re-renders per interaction</p>
        <div className="mt-4 space-y-5">
          {renders.map((row) => (
            <div key={row.label}>
              <p className="mb-1 text-xs text-fd-muted-foreground">{row.label}</p>
              {rivals.map((rival, index) => (
                <Bar
                  key={rival.label}
                  label={rival.label}
                  value={row.counts[index]}
                  max={7}
                  text={String(row.counts[index])}
                  tone={rival.tone}
                  strong={index === 3}
                />
              ))}
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs text-fd-muted-foreground">
          Counted by React in the playground on this page.
        </p>
        <p className="mt-8 border-t pt-6 text-sm font-semibold">Time per update</p>
        <div className="mt-3">
          <Benchmark compact />
        </div>
      </>
    ),
  },
  {
    id: 'cli',
    name: 'CLI',
    tone: '#38bdf8',
    tagline: 'One command for every product',
    body: 'One Rust binary scaffolds, develops, builds, tests, analyzes and packages, for the web and for native. Native, Delta, compute and Gate are components of the same command. It is also the language server your editor talks to.',
    terminal: ['joinbud create my-app', 'joinbud dev', 'joinbud build'],
    docs: ['CLI docs', '/docs/cli'],
    panel: (
      <>
        <p className="font-mono text-sm font-semibold">joinbud --help</p>
        <ul className="mt-4 divide-y font-mono text-sm">
          {commands.map(([command, description]) => (
            <li key={command} className="flex gap-4 py-2">
              <span className="w-20 shrink-0 text-fd-primary">{command}</span>
              <span className="text-fd-muted-foreground">{description}</span>
            </li>
          ))}
        </ul>
      </>
    ),
  },
  {
    id: 'native',
    name: 'Native',
    tone: '#34d399',
    tagline: 'The same React in a GPUI window',
    body: 'Render the same React into a GPUI desktop window: every HTML element, DOM-style events, Tailwind classes, more windows, web views and Rust compute crates.',
    terminal: ['joinbud create my-app --target native', 'joinbud dev', 'joinbud run'],
    docs: ['Native docs', '/docs/native'],
    wide: true,
    panel: (
      <>
        <p className="text-sm font-semibold">Next to Electron and Tauri</p>
        <p className="mt-1 text-xs text-fd-muted-foreground">
          How each desktop stack is put together
        </p>
        <dl className="mt-4 divide-y text-sm sm:hidden">
          {desktop.map(([row, ...cells]) => (
            <div key={row} className="py-3">
              <dt className="font-medium">{row}</dt>
              {cells.map((cell, index) => (
                <dd
                  key={stacks[index]}
                  className="mt-1.5 grid grid-cols-[6.5rem_1fr] gap-3 text-fd-muted-foreground"
                >
                  <span className={index === 0 ? 'font-semibold text-fd-primary' : ''}>
                    {stacks[index]}
                  </span>
                  <span className={index === 0 ? 'text-fd-foreground' : ''}>{cell}</span>
                </dd>
              ))}
            </div>
          ))}
        </dl>
        <div className="mt-4 hidden overflow-x-auto sm:block">
          <table className="w-full min-w-[34rem] table-fixed text-sm">
            <thead>
              <tr className="border-b text-start">
                <th className="w-[22%] py-2 pe-3 text-start font-normal text-fd-muted-foreground" />
                {stacks.map((name, index) => (
                  <th
                    key={name}
                    className={`px-3 py-2 text-start ${index === 0 ? 'jb-col font-semibold' : 'font-medium'}`}
                  >
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {desktop.map(([row, ...cells]) => (
                <tr key={row}>
                  <th className="py-2.5 pe-3 text-start align-top font-medium">{row}</th>
                  {cells.map((cell, index) => (
                    <td
                      // biome-ignore lint/suspicious/noArrayIndexKey: Columns of a fixed table.
                      key={index}
                      className={`px-3 py-2.5 align-top ${index === 0 ? 'jb-col' : 'text-fd-muted-foreground'}`}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-xs text-fd-muted-foreground">
          An architecture comparison, not a benchmark: app size, memory and startup against Electron
          and Tauri are not measured yet.
        </p>
      </>
    ),
  },
  {
    id: 'delta',
    name: 'Delta',
    tone: '#fb7185',
    tagline: 'Incremental state for any framework',
    body: 'One small graph for signals, stores, atoms, resources and keyed collections. Totals, groups, sorted views and joins stay current one changed row at a time, in React, Preact, Vue, Angular or plain TypeScript.',
    terminal: ['npm i @joinbud/delta', 'npm i @joinbud/delta-react'],
    docs: ['Delta docs', '/docs/delta'],
    aside: <DeltaLayers />,
    panel: (
      <>
        <p className="text-sm font-semibold">What it holds</p>
        <Pieces pieces={deltaPieces} />
        <p className="mt-8 border-t pt-6 text-sm font-semibold">
          One changed row in 100,000, time per update
        </p>
        <p className="mt-1 text-xs text-fd-muted-foreground">Lower is better.</p>
        <div className="mt-4 space-y-5">
          {deltaRows.map((row) => {
            const max = Math.max(...row.rows.map(([, value]) => value));
            return (
              <div key={row.work}>
                <p className="mb-1 text-xs text-fd-muted-foreground">{row.work}</p>
                {row.rows.map(([label, value, text], index) => (
                  <Bar
                    key={label}
                    label={label}
                    value={value}
                    max={max}
                    text={text}
                    tone={
                      index === 0
                        ? 'var(--color-fd-primary)'
                        : 'color-mix(in oklab, var(--color-fd-muted-foreground) 60%, transparent)'
                    }
                    strong={index === 0}
                  />
                ))}
              </div>
            );
          })}
        </div>
        <p className="mt-8 border-t pt-6 text-sm font-semibold">
          Kernel speed against other signal libraries
        </p>
        <p className="mt-1 text-xs text-fd-muted-foreground">
          Median over 15 workloads, as a multiple of alien-signals' time. Lower is better.
        </p>
        <div className="mt-4 space-y-5">
          {deltaKernel.map((row) => (
            <div key={row.work}>
              <p className="mb-1 text-xs text-fd-muted-foreground">{row.work}</p>
              {row.rows.map(([label, value, text]) => (
                <Bar
                  key={label}
                  label={label}
                  value={value}
                  max={1.61}
                  text={text}
                  tone={
                    label === 'JoinBud Delta'
                      ? 'var(--color-fd-primary)'
                      : 'color-mix(in oklab, var(--color-fd-muted-foreground) 60%, transparent)'
                  }
                  strong={label === 'JoinBud Delta'}
                />
              ))}
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs text-fd-muted-foreground">
          M5 Max, medians; TanStack DB 1.0.0-rc.1.10 with the index it recommends. All figures and
          their commands are on the{' '}
          <Link
            to="/docs/delta/performance"
            className="underline underline-offset-2 hover:text-fd-foreground"
          >
            performance page
          </Link>
          .
        </p>
      </>
    ),
  },
  {
    id: 'gate',
    name: 'Gate',
    tone: '#f59e0b',
    tagline: 'Feature flags and rollouts for any app',
    body: 'Typed feature flags that decide the same way in the browser, on the server and in tests. Target people, roll out by percentage, let users opt in and switch a feature off without a deployment. The engine has no dependencies and needs no server.',
    terminal: ['npm i @joinbud/gate', 'npm i @joinbud/gate-react'],
    docs: ['Gate docs', '/docs/gate'],
    aside: <GateLayers />,
    panel: (
      <>
        <p className="text-sm font-semibold">What it holds</p>
        <Pieces pieces={gatePieces} />
        <p className="mt-8 border-t pt-6 text-sm font-semibold">How a feature gets its value</p>
        <p className="mt-1 text-xs text-fd-muted-foreground">
          The same inputs always give the same decision, and every decision carries its reason.
        </p>
        <ol className="mt-4 divide-y text-sm">
          {gateSteps.map(([name, description], index) => (
            <li key={name} className="flex gap-4 py-2.5">
              <span className="font-mono text-xs leading-5 text-fd-primary">{index + 1}</span>
              <span>
                <span className="block font-medium">{name}</span>
                <span className="block text-fd-muted-foreground">{description}</span>
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-xs text-fd-muted-foreground">
          A flag in a browser is not an access control: the server still authorizes every operation.{' '}
          <Link
            to="/docs/gate/how-it-works"
            className="underline underline-offset-2 hover:text-fd-foreground"
          >
            Read the full order
          </Link>
          .
        </p>
      </>
    ),
  },
  {
    id: 'plugins',
    name: 'Plugins',
    tone: '#818cf8',
    tagline: 'Vite, Bun and your editor',
    body: 'Vite and Bun plugins drive one Rust compiler, so the bundler, the CLI and your editor never disagree about your routes, components and services.',
    terminal: ['npm i -D @joinbud/vite @joinbud/compiler'],
    docs: ['Plugin docs', '/docs/plugins'],
    panel: (
      <>
        <p className="text-sm font-semibold">Which one you need</p>
        <ul className="mt-4 divide-y text-sm">
          {plugins.map(([name, href, description]) => (
            <li key={name}>
              <Link
                to={href}
                className="group grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 py-2.5 sm:flex sm:items-baseline"
              >
                <span className="font-medium group-hover:text-fd-primary sm:w-28 sm:shrink-0">
                  {name}
                </span>
                <span className="col-span-2 row-start-2 text-fd-muted-foreground sm:flex-1">
                  {description}
                </span>
                <span className="col-start-2 row-start-1 text-fd-muted-foreground group-hover:text-fd-primary">
                  →
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-8 border-t pt-6 text-sm font-semibold">
          Rust compute: the same function, two languages
        </p>
        <p className="mt-1 text-xs text-fd-muted-foreground">
          Time per call, lower is better. One bar is the function written in Rust and called through
          @joinbud/compute as WebAssembly; the other is the same function written in TypeScript.
        </p>
        <div className="mt-4 space-y-5">
          {compute.map((row) => {
            const max = Math.max(row.ts, row.rust);
            return (
              <div key={row.work}>
                <p className="mb-1 text-xs text-fd-muted-foreground">{row.work}</p>
                <Bar
                  label="Rust, compute"
                  value={row.rust}
                  max={max}
                  text={`${row.rust} ${row.unit}`}
                  tone="var(--color-fd-primary)"
                  strong
                />
                <Bar
                  label="TypeScript"
                  value={row.ts}
                  max={max}
                  text={`${row.ts} ${row.unit}`}
                  tone="color-mix(in oklab, var(--color-fd-muted-foreground) 60%, transparent)"
                />
              </div>
            );
          })}
        </div>
        <p className="mt-4 text-xs text-fd-muted-foreground">
          Rust wins on heavy work; for a tiny call, crossing into WebAssembly costs more than the
          work, so keep those in TypeScript. Bun 1.4.5 on an M5 Max, medians of 30 paired rounds,
          from the{' '}
          <a
            href={`${repository}/blob/main/benchmarks/README.md`}
            className="underline underline-offset-2 hover:text-fd-foreground"
          >
            benchmark archive
          </a>
          .
        </p>
      </>
    ),
  },
];

/**
 * All modules stacked, with a sticky index on wide screens that follows the scroll: the
 * module crossing the middle of the viewport is the one highlighted.
 */
function ModuleSwitcher() {
  const [current, setCurrent] = useState(modules[0].id);
  /** The module in the middle of the viewport, or none above and below the modules. */
  const [shown, setShown] = useState<string>();
  useEffect(() => {
    // Short enough to feel immediate, long enough to skip the gap between two panels.
    const timer = setTimeout(() => {
      document.documentElement.dataset.module = shown ?? '';
    }, 120);
    return () => clearTimeout(timer);
  }, [shown]);
  useEffect(
    () => () => {
      delete document.documentElement.dataset.module;
    },
    [],
  );
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = entry.target.id.replace('module-', '');
          if (entry.isIntersecting) setCurrent(id);
          setShown((last) => (entry.isIntersecting ? id : last === id ? undefined : last));
        }
      },
      // A thin band across the middle of the viewport, so exactly one module is current.
      { rootMargin: '-45% 0px -54% 0px' },
    );
    for (const entry of modules) {
      const element = document.getElementById(`module-${entry.id}`);
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, []);
  const jump = (id: string) => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document
      .getElementById(`module-${id}`)
      ?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    setCurrent(id);
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <nav aria-label="Modules" className="hidden lg:block">
        <ol className="sticky top-24 flex flex-col gap-2">
          {modules.map((entry, index) => (
            <li key={entry.id}>
              <a
                href={`#module-${entry.id}`}
                aria-current={entry.id === current ? 'true' : undefined}
                onClick={(event) => {
                  event.preventDefault();
                  jump(entry.id);
                }}
                className="jb-module-tab group block border p-4 transition"
                style={{ '--jb-tone': entry.tone } as CSSProperties}
              >
                <span className="flex items-baseline gap-3">
                  <span className="jb-tone-text font-mono text-xs">0{index + 1}</span>
                  <span className="flex items-center gap-2 text-lg font-semibold">
                    <ModuleMark name={entry.name} className="size-6" />
                    {entry.name}
                  </span>
                </span>
                <span className="mt-1 block ps-7 text-sm text-fd-muted-foreground">
                  {entry.tagline}
                </span>
              </a>
            </li>
          ))}
        </ol>
      </nav>
      <div className="grid gap-6">
        {modules.map((module) => (
          <section
            key={module.id}
            id={`module-${module.id}`}
            aria-label={`joinbud ${module.name.toLowerCase()}`}
            data-marks
            className={`jb-module-panel grid scroll-mt-24 grid-cols-[minmax(0,1fr)] overflow-hidden border bg-fd-card ${module.wide ? '' : 'xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'}`}
            style={{ '--jb-tone': module.tone } as CSSProperties}
          >
            <div className="relative p-6 sm:p-8">
              <ModuleMark name={module.name} className="mb-3 size-16" />
              <h3 className="jb-display text-5xl">
                joinbud <span className="jb-tone-text">{module.name.toLowerCase()}</span>
              </h3>
              <p className="mt-4 text-[15px] leading-relaxed text-fd-muted-foreground">
                {module.body}
              </p>
              <pre className="mt-6 border bg-fd-secondary p-4 font-mono text-[13px] leading-6 break-words whitespace-pre-wrap">
                {module.terminal.map((line) => (
                  <div key={line} className="ps-[2ch] -indent-[2ch]">
                    <span className="jb-tone-text">❯ </span>
                    {line}
                  </div>
                ))}
              </pre>
              <Link
                to={module.docs[1]}
                className="jb-tone-text mt-6 inline-flex items-center gap-2 border px-4 py-2 text-sm font-semibold transition hover:border-current"
              >
                {module.docs[0]} →
              </Link>
              {module.aside}
            </div>
            <div
              className={`border-t bg-fd-secondary/30 p-6 sm:p-8 ${module.wide ? '' : 'xl:border-t-0 xl:border-s'}`}
            >
              {module.panel}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// APIs, as an editor window

function Tokens({ code }: { code: SyntaxToken[] }) {
  const lines: SyntaxToken[][] = [[]];
  for (const token of code)
    if (token.text === '\n') lines.push([]);
    else lines.at(-1)?.push(token);
  return (
    <code className="grid">
      {lines.map((line, row) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: Lines of a static listing never reorder.
        <div key={row} className="flex">
          <span className="w-10 shrink-0 pe-4 text-end text-fd-muted-foreground/50 select-none">
            {row + 1}
          </span>
          <span>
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
            {line.length === 0 && ' '}
          </span>
        </div>
      ))}
    </code>
  );
}

function BuiltIn({ pages }: { pages: PageEntry[] }) {
  const available = apis.filter(([, example]) => pages.some((page) => page.url === example));
  const [active, setActive] = useState<string | undefined>(available[0]?.[0]);
  const entry = available.find(([name]) => name === active) ?? available[0];
  const page = entry && pages.find((candidate) => candidate.url === entry[1]);
  const url = page?.url;
  const [code, setCode] = useState<SyntaxToken[]>([]);
  // Only the listing on screen is loaded; the one before it stays until then.
  useEffect(() => {
    if (!url) return;
    let current = true;
    loadPage(url).then(
      (loaded) => current && setCode(loaded.usage?.code ?? loaded.code),
      () => current && setCode([]),
    );
    return () => {
      current = false;
    };
  }, [url]);
  if (!entry || !page) return null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <div
        role="tablist"
        aria-label="API"
        aria-orientation="vertical"
        className="flex overflow-x-auto lg:flex-col"
      >
        {available.map(([name, , , label]) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={name === entry[0]}
            onClick={() => setActive(name)}
            className={`flex shrink-0 items-center gap-3 px-3 py-2.5 text-start text-sm transition ${
              name === entry[0]
                ? 'bg-fd-secondary font-medium text-fd-foreground'
                : 'text-fd-muted-foreground hover:text-fd-foreground'
            }`}
          >
            <span
              className={`size-1.5 ${name === entry[0] ? 'bg-fd-primary' : 'bg-fd-muted-foreground/40'}`}
            />
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="min-w-0 border bg-fd-card">
        <div className="flex items-center gap-4 border-b px-5 py-3 text-sm">
          <span className="min-w-0 flex-1 truncate text-fd-muted-foreground">
            {page.description || page.title}
          </span>
          <Link to={entry[2]} className="shrink-0 border-b border-current font-medium">
            Docs →
          </Link>
        </div>
        <div className="border-b px-5 py-2 font-mono text-xs text-fd-muted-foreground">
          {entry[0]}.tsx
        </div>
        <pre className="shiki h-[26rem] overflow-auto py-4 pe-5 text-[13px] leading-6">
          <Tokens code={code} />
        </pre>
        <div className="flex items-center gap-2 border-t px-5 py-2.5 text-xs text-fd-muted-foreground">
          <span className="size-1.5 bg-fd-primary" />
          Type-checked and run in CI.
          <Link
            to={page.url}
            className="ms-auto underline underline-offset-2 hover:text-fd-foreground"
          >
            Complete example
          </Link>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Footer

const footerColumns: Array<[string, Array<[string, string]>]> = [
  [
    'Product',
    [
      ['Documentation', '/docs'],
      ['Quick start', '/docs/quick-start'],
      ['API reference', '/docs/api'],
      ['Examples', '/docs/examples'],
      ['Changelog', '/docs/changelog'],
    ],
  ],
  [
    'Modules',
    [
      ['Framework', '/docs'],
      ['CLI', '/docs/cli'],
      ['Native', '/docs/native'],
      ['Delta', '/docs/delta'],
      ['Gate', '/docs/gate'],
      ['Plugins', '/docs/plugins'],
      ['Editors', '/docs/editors'],
    ],
  ],
  [
    'For agents',
    [
      ['Agent guide', '/docs/agents'],
      ['llms.txt', `${import.meta.env.BASE_URL}llms.txt`],
      ['llms-full.txt', `${import.meta.env.BASE_URL}llms-full.txt`],
      ['llms-api.txt', `${import.meta.env.BASE_URL}llms-api.txt`],
    ],
  ],
  [
    'Community',
    [
      ['GitHub', repository],
      ['Issues', `${repository}/issues`],
      ['Contributing', '/docs/contributing'],
      ['Security', `${repository}/blob/main/SECURITY.md`],
    ],
  ],
  [
    'Company',
    [
      ['Knoxpo', company],
      ['Research projects', company],
      ['License', `${repository}#license`],
    ],
  ],
];

function FooterLink({ href, children }: { href: string; children: ReactNode }) {
  const className = 'text-sm text-fd-muted-foreground transition hover:text-fd-foreground';
  // Plain text files are served beside the app, so they skip the client router.
  return href.startsWith('/') && !href.endsWith('.txt') ? (
    <Link to={href} className={className}>
      {children}
    </Link>
  ) : (
    <a href={href} className={className}>
      {children}
    </a>
  );
}

const email = 'consult@knoxpo.com';

const askAi: Array<[keyof typeof socialPaths, string]> = [
  ['ChatGPT', 'https://chatgpt.com/?q='],
  ['Claude', 'https://claude.ai/new?q='],
  ['Perplexity', 'https://www.perplexity.ai/search?q='],
  ['Gemini', 'https://www.google.com/search?udm=50&q='],
  ['Grok', 'https://grok.com/?q='],
];

const follow: Array<[keyof typeof socialPaths, string]> = [
  ['LinkedIn', 'https://www.linkedin.com/company/knoxpo'],
  ['Instagram', 'https://www.instagram.com/knoxpo/'],
  ['X', 'https://x.com/knoxpo'],
  ['Facebook', 'https://facebook.com/knoxpo'],
  ['GitHub', 'https://github.com/knoxpo'],
];

function IconLinks({ title, links }: { title: string; links: Array<[string, string, string]> }) {
  return (
    <div className="mt-6">
      <p className="text-sm font-semibold">{title}</p>
      <ul className="mt-3 flex flex-wrap gap-2 lg:gap-1.5">
        {links.map(([label, path, href]) => (
          <li key={label}>
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              title={label}
              className="grid size-9 place-items-center lg:size-8 rounded-full border text-fd-muted-foreground transition hover:text-fd-foreground"
            >
              <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden="true">
                <path d={path} />
              </svg>
              <span className="sr-only">{label}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Footer({ version }: { version: string }) {
  // The public address, not the current one: this page is prerendered, and assistants cannot read localhost.
  const question = encodeURIComponent(
    'Read https://joinbud.knoxpo.com/llms.txt and tell me what Joinbud does.',
  );
  return (
    <footer data-marks className="relative overflow-hidden border-t bg-fd-card/40">
      <div className="relative mx-auto max-w-6xl px-6 pt-16 pb-10">
        <div className="grid gap-10 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-[1.4fr_repeat(5,1fr)]">
          <div>
            <span className="inline-flex items-center gap-2 text-lg font-semibold">
              <JoinbudMark className="size-8" />
              Joinbud
            </span>
            <p className="mt-4 max-w-xs text-sm text-fd-muted-foreground">
              One TypeScript stack for web and native. A research project by{' '}
              <a href={company} className="text-fd-foreground underline underline-offset-2">
                Knoxpo
              </a>
              .
            </p>
            <a
              href={repository}
              className="mt-5 inline-flex items-center gap-2 text-sm text-fd-muted-foreground hover:text-fd-foreground"
            >
              <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden="true">
                <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
              </svg>
              knoxpo/joinbud
            </a>
            <a
              href={`mailto:${email}`}
              className="mt-3 block w-fit text-sm text-fd-muted-foreground hover:text-fd-foreground"
            >
              {email}
            </a>
            <IconLinks
              title="Ask AI about Joinbud"
              links={askAi.map(([name, url]) => [
                `Ask ${name} about Joinbud`,
                socialPaths[name],
                url + question,
              ])}
            />
            <IconLinks
              title="Follow"
              links={follow.map(([name, url]) => [`Knoxpo on ${name}`, socialPaths[name], url])}
            />
          </div>
          {/* Phones get collapsed sections; wider screens get the columns below. */}
          <div className="divide-y rounded-lg border bg-fd-background sm:hidden">
            {footerColumns.map(([title, links]) => (
              <details key={title} className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                  {title}
                  <span
                    aria-hidden="true"
                    className="text-lg leading-none text-fd-muted-foreground transition-transform group-open:rotate-45"
                  >
                    +
                  </span>
                </summary>
                <ul className="space-y-2.5 px-4 pt-1 pb-4">
                  {links.map(([label, href]) => (
                    <li key={label}>
                      <FooterLink href={href}>{label}</FooterLink>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </div>
          {footerColumns.map(([title, links]) => (
            <div key={title} className="max-sm:hidden">
              <p className="font-mono text-xs tracking-[0.2em] text-fd-muted-foreground uppercase">
                {title}
              </p>
              <ul className="mt-4 space-y-2.5">
                {links.map(([label, href]) => (
                  <li key={label}>
                    <FooterLink href={href}>{label}</FooterLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="absolute right-6 bottom-16 hidden w-24 md:block aspect-square">
          <JoinbudMark className="size-full" />
        </div>
        <Copyright version={version} className="mt-14" />
      </div>
    </footer>
  );
}

const legend: Array<[Mark, string, string]> = [
  ['yes', 'Built in', 'Ships with the library and works out of the box.'],
  ['part', 'Build it yourself', 'Possible, but you write the code or add another library.'],
  ['no', 'Not provided', 'Outside what the library does.'],
];

function MarkIcon({ mark }: { mark: Mark }) {
  const label = { yes: 'Built in', part: 'Build it yourself', no: 'Not provided' }[mark];
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`jb-check inline-grid size-6 place-items-center text-xs font-bold jb-check-${mark}`}
    >
      {{ yes: '✓', part: '–', no: '×' }[mark]}
    </span>
  );
}

function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-12 grid items-end gap-6 lg:grid-cols-[1.3fr_1fr]">
      <h2 className="jb-display text-5xl text-balance sm:text-6xl">{children}</h2>
      {aside && <div className="text-fd-muted-foreground lg:pb-2">{aside}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Page

export function Home({ pages, version }: { pages: PageEntry[]; version: string }) {
  const release = `/docs/changelog#${version.replaceAll('.', '')}`;
  return (
    <HomeLayout
      nav={{
        title: (
          <span className="inline-flex items-center gap-2 font-semibold">
            <JoinbudMark className="size-7" />
            Joinbud
          </span>
        ),
        url: '/',
        children: <VersionBadge version={version} />,
      }}
      githubUrl={repository}
      links={siteLinks}
    >
      <div className="jb-home">
        <section className="relative isolate overflow-hidden border-b">
          <div
            className="jb-rings absolute inset-y-0 -right-40 -z-10 w-[70rem] max-w-none"
            aria-hidden="true"
          />
          <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] items-center gap-12 px-6 py-16 lg:grid-cols-[1fr_minmax(0,1.05fr)] lg:py-24">
            <div>
              <Link
                to={release}
                className="jb-rise text-sm text-fd-muted-foreground hover:text-fd-foreground"
              >
                <strong className="text-fd-foreground">Joinbud v{version}</strong> React in a native
                window. →
              </Link>
              <h1
                className="jb-rise jb-display mt-5 text-6xl sm:text-7xl lg:text-[5.25rem]"
                style={{ animationDelay: '80ms' }}
              >
                One TypeScript stack. <em className="jb-accent">Web</em> and{' '}
                <em className="jb-accent">native.</em>
              </h1>
              <p
                className="jb-rise mt-6 max-w-xl text-lg text-fd-muted-foreground text-pretty"
                style={{ animationDelay: '160ms' }}
              >
                Incremental state, dependency injection, forms, a typed router and SSR for the
                browser. The same React in a native GPUI window. A compiler, CLI and language server
                in Rust.
              </p>
              <div className="jb-rise mt-8" style={{ animationDelay: '240ms' }}>
                <InstallCommand />
              </div>
              <div
                className="jb-rise mt-6 flex flex-wrap gap-3"
                style={{ animationDelay: '320ms' }}
              >
                <Link
                  to="/docs/quick-start"
                  className="jb-cut bg-fd-primary px-5 py-3 text-sm font-semibold text-fd-primary-foreground transition hover:opacity-90"
                >
                  Quick start →
                </Link>
                <a
                  href="#playground"
                  className="jb-cut border bg-fd-card px-5 py-3 text-sm font-semibold transition hover:border-fd-primary/60"
                >
                  Compare it live
                </a>
              </div>
            </div>
            <div className="jb-rise flex justify-center" style={{ animationDelay: '200ms' }}>
              <SignalGraph />
            </div>
          </div>
        </section>

        <section className="border-b">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-10 gap-y-3 px-6 py-6">
            <span className="font-mono text-xs tracking-[0.2em] text-fd-muted-foreground uppercase">
              Built on
            </span>
            {builtOn.map(({ name, mark: Mark, href }) => (
              <a
                key={name}
                href={href}
                className="jb-built flex items-center gap-2.5 text-lg font-semibold text-fd-muted-foreground transition hover:text-fd-foreground"
              >
                <span className="size-7 shrink-0">
                  <Mark />
                </span>
                {name}
              </a>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-6 py-24">
          <SectionTitle aside="Each module stands on its own. Add Delta or Gate to an existing app, or let the CLI scaffold all of it.">
            Six modules, one model.{' '}
            <span className="text-fd-muted-foreground">Adopt one, or all of them.</span>
          </SectionTitle>
          <ModuleSwitcher />
        </section>

        <section id="playground" className="scroll-mt-20 border-y bg-fd-secondary/30">
          <div className="mx-auto max-w-6xl px-4 py-24 sm:px-6">
            <SectionTitle aside="The same apps four ways: plain React, Zustand, Preact Signals and Joinbud, on the real libraries. Each box is a component; it flashes and counts every time React re-renders it.">
              See what re-renders.
            </SectionTitle>
            <Playground />
            <div className="mt-6 grid gap-6 border bg-fd-card p-6 sm:p-8 lg:grid-cols-[1fr_1.4fr]">
              <div>
                <h3 className="jb-display text-4xl">And how long it takes.</h3>
                <p className="mt-3 text-fd-muted-foreground">
                  Re-render counts tell half the story. This runs the same list four ways in your
                  browser and times React's render and commit for one update.
                </p>
              </div>
              <Benchmark />
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-6 py-24">
          <SectionTitle aside="Small packages that share one reactive model. Every listing is a checked example, so it never drifts from the API.">
            The APIs you need, built in.
          </SectionTitle>
          <BuiltIn pages={pages} />
        </section>

        <section className="border-y">
          <div className="mx-auto max-w-6xl px-6 py-24">
            <h2 className="jb-display text-5xl sm:text-6xl">
              Joinbud is a
              <br />
              complete stack.
            </h2>
            <ul
              aria-label="What the marks mean"
              className="mt-12 grid gap-px border bg-fd-border text-sm sm:grid-cols-3"
            >
              {legend.map(([mark, title, detail]) => (
                <li key={mark} className="flex items-start gap-3 bg-fd-background p-4">
                  <MarkIcon mark={mark} />
                  <span>
                    <span className="block font-medium">{title}</span>
                    <span className="block text-xs text-fd-muted-foreground">{detail}</span>
                  </span>
                </li>
              ))}
            </ul>
            <ul className="mt-4 grid gap-3 sm:hidden">
              {features.flatMap(([, rows]) =>
                rows.map(([feature, detail, marks]) => (
                  <li key={feature} className="border p-4">
                    <span className="block font-medium">{feature}</span>
                    <span className="block text-xs text-fd-muted-foreground">{detail}</span>
                    <span className="mt-3 grid grid-cols-4 gap-1 text-center">
                      {marks.map((mark, index) => (
                        <span
                          key={rivals[index].label}
                          className={`grid justify-items-center gap-1 py-1.5 text-[10px] leading-tight ${index === 3 ? 'jb-col font-semibold' : 'text-fd-muted-foreground'}`}
                        >
                          <MarkIcon mark={mark} />
                          {rivals[index].label}
                        </span>
                      ))}
                    </span>
                  </li>
                )),
              )}
            </ul>
            <div className="mt-4 hidden overflow-x-auto border sm:block">
              <table className="w-full min-w-[46rem] text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="px-5 py-4 text-start font-normal text-fd-muted-foreground">
                      Feature
                    </th>
                    {rivals.map((rival, index) => (
                      <th
                        key={rival.label}
                        className={`w-32 px-3 py-4 text-center font-medium ${index === 3 ? 'jb-col border-t-2 border-fd-primary' : 'text-fd-muted-foreground'}`}
                      >
                        <span className="inline-flex items-center gap-2">
                          {index === 3 && <JoinbudMark className="size-5" />}
                          {rival.label}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                {features.map(([group, rows]) => (
                  <tbody key={group}>
                    <tr className="border-b">
                      <th
                        colSpan={5}
                        className="px-5 pt-5 pb-2 text-start font-mono text-xs font-normal tracking-[0.2em] text-fd-muted-foreground uppercase"
                      >
                        {group}
                      </th>
                    </tr>
                    {rows.map(([feature, detail, marks]) => (
                      <tr key={feature} className="border-b last:border-b-0">
                        <th className="px-5 py-4 text-start font-normal">
                          <span className="block font-medium">{feature}</span>
                          <span className="block text-xs text-fd-muted-foreground">{detail}</span>
                        </th>
                        {marks.map((mark, index) => (
                          <td
                            key={rivals[index].label}
                            className={`text-center ${index === 3 ? 'jb-col' : ''}`}
                          >
                            <MarkIcon mark={mark} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
            <p className="mt-3 text-xs text-fd-muted-foreground">
              Zustand and Preact Signals are state libraries; the rows beyond state compare what
              ships with them.{' '}
              <Link to="/docs/compared" className="underline underline-offset-2">
                Read the full comparison
              </Link>
              .
            </p>
          </div>
        </section>

        <section className="mx-auto grid max-w-6xl gap-12 px-6 py-24 lg:grid-cols-2">
          <div>
            <p className="text-sm text-fd-muted-foreground">
              <strong className="text-fd-foreground">Joinbud v{version}</strong>, December 2026
            </p>
            <h2 className="jb-display mt-3 text-5xl sm:text-6xl">React in a native window.</h2>
            <div className="mt-8 flex flex-wrap items-center gap-5">
              <Link
                to={release}
                className="jb-cut border bg-fd-card px-5 py-3 text-sm font-semibold transition hover:border-fd-primary/60"
              >
                Read the release notes →
              </Link>
              <code className="font-mono text-sm">$ npm i -g @joinbud/cli@latest</code>
            </div>
          </div>
          <div>
            <ul className="divide-y border-y">
              {highlights.map(([name, text]) => (
                <li key={name} className="grid grid-cols-[8rem_1fr] gap-4 py-3.5 text-sm">
                  <span className="font-mono text-fd-primary">{name}</span>
                  <span>{text}</span>
                </li>
              ))}
            </ul>
            <Link
              to="/docs/changelog"
              className="mt-5 inline-block border-b border-current pb-0.5 text-sm font-medium"
            >
              All releases →
            </Link>
          </div>
        </section>

        <section className="jb-band relative isolate overflow-hidden text-neutral-950">
          <div className="mx-auto max-w-6xl px-6 py-24">
            <h2 className="jb-display max-w-2xl text-6xl sm:text-7xl">
              Try it on the app you have open right now.
            </h2>
            <p className="mt-6 max-w-xl text-lg">
              Add <code className="font-mono font-semibold">@joinbud/delta</code> to an existing
              React app, or scaffold a new web or native one. Your components stay React.
            </p>
            <div className="mt-8">
              <InstallCommand tone="ink" />
            </div>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link
                to="/docs/quick-start"
                className="jb-cut bg-neutral-950 px-5 py-3 text-sm font-semibold text-white transition hover:opacity-90"
              >
                Quick start →
              </Link>
              <Link
                to="/docs/installation"
                className="jb-cut bg-white px-5 py-3 text-sm font-semibold text-neutral-950 transition hover:opacity-90"
              >
                Other ways to install
              </Link>
            </div>
          </div>
          <div className="absolute -right-16 -bottom-24 -z-10 hidden w-[28rem] md:block aspect-square">
            <JoinbudMark className="size-full" />
          </div>
        </section>

        <Footer version={version} />
      </div>
    </HomeLayout>
  );
}
