import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Index } from 'flexsearch';
import { loader, type StaticSource } from 'fumadocs-core/source';
import { type PageEntry, pageFile, type ReferencePage } from '../src/model';
import { checkLinks } from './check-links';
import { checkRuntimeExamples, checkSnapshot, inventory, inventorySnapshot } from './coverage';
import { type GuideFile, guideFiles, guideMarkdown } from './guides';
import { disposeHighlighter, highlightTokens } from './highlight';
import { writeLlms } from './llms';
import {
  contextualExamples,
  createProgram,
  docsDir,
  entryPoints,
  exampleFileSlug,
  examplePaths,
  root,
} from './program';
import { writePwa } from './pwa';
import { exampleRegions, regionUsing, teachingCode, teachingTabs, withoutMarkers } from './regions';

const packages = entryPoints();
const program = createProgram([...packages.values(), ...examplePaths]);
const entries = inventory(program, packages, examplePaths);
checkLinks(entries);
checkRuntimeExamples(entries);
const tableRequests = entries
  .filter((entry) => entry.interfaceTable)
  .map((entry) => ({
    key: `${entry.packageName}/${entry.name}`,
    path: packages.get(entry.packageName),
    name: entry.name,
  }));
const worker = Bun.spawnSync(['node', 'scripts/type-tables.mjs'], {
  cwd: docsDir,
  stdin: Buffer.from(JSON.stringify(tableRequests)),
  stdout: 'pipe',
  stderr: 'inherit',
});
if (worker.exitCode !== 0) throw new Error('Fumadocs property table generation failed');
const tables = JSON.parse(worker.stdout.toString()) as Record<
  string,
  NonNullable<ReferencePage['properties']>
>;
const highlight = highlightTokens;

const files: GuideFile[] = await guideFiles();
/** Sidebar groups of the Examples tab. Group folders keep URLs at `/docs/examples/<slug>`. */
const exampleTopics: Record<string, string[]> = {
  Comparison: ['cart-react', 'cart-zustand', 'cart-preact', 'cart-joinbud'],
  Signals: [
    'counter',
    'signals-react',
    'reactivity',
    'observable',
    'signals-writable',
    'signals-computed',
    'signals-linked',
    'signals-selecting',
    'signals-effects',
    'signals-react-effect',
    'signals-batching',
    'signals-scopes',
    'signals-observables',
  ],
  'Dependency injection': [
    'injector',
    'feature',
    'di-tokens',
    'di-providers',
    'di-hierarchy',
    'di-lifecycle',
    'di-context',
    'di-react',
    'di-react-scopes',
    'di-without-decorators',
    'di-testing',
  ],
  Decorators: ['decorators-runtime', 'decorators-tooling', 'decorators-joinbud'],
  Forms: [
    'forms',
    'contact-fields',
    'form-controls',
    'invoice-controls',
    'forms-shapes',
    'forms-lifecycle',
    'forms-inputs',
    'forms-ui',
  ],
  Resources: [
    'resources',
    'state-overview',
    'state-store',
    'state-select',
    'state-collections',
    'state-store-services',
    'state-store-testing',
    'state-resource',
    'state-resource-lifecycle',
    'state-resource-policies',
    'state-actions',
    'state-resource-react',
    'state-resource-transfer',
    'state-http',
    'state-http-interceptors',
    'state-http-services',
  ],
  Routing: [
    'route-outlets',
    'routing',
    'route-navigation',
    'route-server',
    'routing-define',
    'routing-outlets',
    'routing-urls',
    'routing-lifecycle',
    'routing-guards',
    'routing-resolvers',
    'routing-locations',
  ],
  Compute: [
    'compute-errors',
    'compute-resource',
    'compute-server',
    'compute-generations',
    'compute-custom-build',
  ],
  'Server rendering': [
    'streaming',
    'rsc',
    'rendering-client',
    'rendering-server-safe',
    'rendering-request-scopes',
    'rendering-document',
    'rendering-hydration',
    'rendering-routes',
  ],
  Workspaces: ['workspace-zed', 'workspace-slack'],
  Delta: [
    'delta-quick-start',
    'delta-signals',
    'delta-collections',
    'delta-scopes',
    'delta-derived',
    'delta-state',
    'delta-transactions',
    'delta-devtools',
    'delta-react',
    'delta-preact',
    'delta-vue',
    'delta-angular',
  ],
  Gate: [
    'gate-quick-start',
    'gate-definitions',
    'gate-targeting',
    'gate-configuration',
    'gate-tenants',
    'gate-testing',
    'gate-analysis',
    'gate-labs',
    'gate-orchestration',
    'gate-measure',
    'gate-providers',
    'gate-hydration',
    'gate-build',
    'gate-control-plane',
    'gate-http',
    'gate-setup',
    'gate-self-hosting',
    'gate-admin',
    'gate-react',
    'gate-angular',
    'gate-vue',
    'gate-svelte',
    'gate-delta',
    'gate-router',
    'gate-di',
    'gate-openfeature-web',
    'gate-openfeature-server',
  ],
  Compiler: ['compiler-build', 'compiler-aot', 'bun-build', 'native-analysis', 'hot-replacement'],
  Native: [
    'native-mount',
    'native-dom',
    'native-windows',
    'native-joinbud',
    'native-api',
    'native-compat',
    'native-vite',
  ],
};
const exampleSlug = (path: string) => contextualExamples.get(path)?.slug ?? exampleFileSlug(path);
const exampleUrl = (path: string) => `/docs/examples/${exampleSlug(path)}`;
const topicOf = (slug: string) => {
  const topic = Object.entries(exampleTopics).find(([, slugs]) => slugs.includes(slug))?.[0];
  if (!topic) throw new Error(`Add example ${slug} to a topic in exampleTopics`);
  return topic;
};
const folderOf = (topic: string) => `(${topic.toLowerCase().replaceAll(' ', '-')})`;
/** The Docs module each example topic and API package belongs to, as sidebar and index groups. */
const modules: Record<string, { topics: string[]; packages: string[] }> = {
  Framework: {
    topics: [
      'Comparison',
      'Signals',
      'Dependency injection',
      'Forms',
      'Resources',
      'Routing',
      'Server rendering',
      'Workspaces',
    ],
    packages: [
      'store',
      'di',
      'react',
      'forms',
      'resource',
      'http',
      'router',
      'ssr',
      'interop',
      'workspace',
      'devtools',
    ],
  },
  Native: {
    topics: ['Native'],
    packages: [
      'native-react',
      'native-types',
      'native-joinbud',
      'native-api',
      'native-compat',
      'native-vite',
    ],
  },
  Delta: {
    topics: ['Delta'],
    packages: ['delta', 'delta-react', 'delta-angular', 'delta-preact', 'delta-vue'],
  },
  Gate: {
    topics: ['Gate'],
    packages: [
      'gate',
      'gate-server',
      'gate-admin',
      'gate-react',
      'gate-angular',
      'gate-vue',
      'gate-svelte',
      'gate-delta',
      'gate-joinbud',
      'gate-openfeature',
    ],
  },
  Plugins: {
    topics: ['Compiler', 'Compute', 'Decorators'],
    packages: ['vite', 'bun', 'compiler', 'compute', 'decorators'],
  },
};
const moduleEntries = Object.entries(modules);
for (const topic of Object.keys(exampleTopics))
  if (!moduleEntries.some(([, entry]) => entry.topics.includes(topic)))
    throw new Error(`Add example topic ${topic} to a module in modules`);
/** Example topics in module order. */
const orderedTopics = moduleEntries.flatMap(([, entry]) => entry.topics);
const packageModule = (name: string) => {
  const folder = name.replace('@joinbud/', '').split('/')[0];
  const found = moduleEntries.find(([, entry]) => entry.packages.includes(folder))?.[0];
  if (!found) throw new Error(`Add package ${name} to a module in modules`);
  return found;
};
const exampleTitles: Record<string, string> = {
  'signals-react': 'Signals in React',
  feature: 'Services in React',
  injector: 'Injectors and services',
  rsc: 'React Server Components',
  'route-outlets': 'Routes in React',
  'route-server': 'Server route data',
  streaming: 'Streaming and hydration',
  'invoice-controls': 'Invoice editor',
  'cart-react': 'Cart in plain React',
  'cart-zustand': 'Cart with Zustand',
  'cart-preact': 'Cart with Preact Signals',
  'cart-joinbud': 'Cart with Joinbud',
  'signals-writable': 'Writable signals',
  'signals-computed': 'Computed values',
  'signals-linked': 'Linked signals',
  'signals-selecting': 'Selecting and combining',
  'signals-effects': 'Effects and watchers',
  'signals-react-effect': 'Effects in React',
  'signals-batching': 'Batching',
  'signals-scopes': 'Scopes and ownership',
  'signals-observables': 'Observables and RxJS',
  'di-tokens': 'Tokens and services',
  'di-providers': 'Provider kinds',
  'di-hierarchy': 'Injector hierarchy',
  'di-lifecycle': 'Service lifecycle',
  'di-context': 'Injection context',
  'di-react': 'Screen-scoped services in React',
  'di-testing': 'Testing services',
  'forms-shapes': 'Form node kinds',
  'forms-lifecycle': 'Form state, validation and submission',
  'forms-inputs': 'Form inputs in React',
  'routing-define': 'Defining routes',
  'routing-outlets': 'Named outlets',
  'routing-urls': 'URLs and query fields',
  'routing-lifecycle': 'Navigation lifecycle',
  'routing-guards': 'Guards',
  'routing-resolvers': 'Route data',
  'routing-locations': 'Browser and memory history',
  'state-overview': 'Store, resource and HTTP together',
  'state-store': 'Cart store',
  'state-select': 'Selecting store state',
  'state-collections': 'Reactive maps and sets',
  'state-store-services': 'Stores as services',
  'state-store-testing': 'Testing a store',
  'state-resource': 'Product list resource',
  'state-resource-lifecycle': 'Resource status and ownership',
  'state-resource-policies': 'Debounce, retry and cache',
  'state-actions': 'Actions and optimistic updates',
  'state-resource-react': 'Resources in React',
  'state-resource-transfer': 'Transferring a resource from the server',
  'state-http': 'Typed HTTP requests',
  'compute-errors': 'Compute call failures',
  'compute-resource': 'A compute result as a resource',
  'compute-server': 'Compute transports and a native server process',
  'compute-generations': 'Compute generations during development',
  'compute-custom-build': 'Compute build steps for another build tool',
  'state-http-interceptors': 'HTTP interceptors',
  'state-http-services': 'HTTP client as a service',
  'rendering-client': 'Client-rendered shop',
  'rendering-server-safe': 'Server-safe services',
  'rendering-request-scopes': 'Request scopes',
  'rendering-document': 'Streaming a document',
  'rendering-hydration': 'Transfer and hydration',
  'rendering-routes': 'Server-rendered routes',
  'workspace-zed': 'Projects, panes and tabs like Zed',
  'workspace-slack': 'Organisations, channels and chat tabs like Slack',
  'native-mount': 'Mounting React for a native window',
  'native-dom': 'Forms, events, the DOM and portals in a native window',
  'native-windows': 'Windows, a web view with a message bridge, and native tabs',
  'native-joinbud': 'Routes, services and forms in a native window',
  'native-api': 'Typed API routes and clients',
  'native-compat': 'Import checks and compatibility reports',
  'native-vite': 'Native desktop entry in a Vite project',
  'delta-quick-start': 'Invoice totals with JoinBud Delta',
  'delta-signals': 'Signals, subscriptions and computed values',
  'delta-collections': 'Collections, groups, sorting and joins',
  'delta-scopes': 'Scopes, effects and watches',
  'delta-derived': 'Linked, selected and combined values',
  'delta-state': 'Stores, atoms and resources',
  'delta-transactions': 'Transactions (experimental)',
  'delta-devtools': 'Inspecting the graph',
  'delta-react': 'Delta in React',
  'delta-preact': 'Delta in Preact',
  'delta-vue': 'Delta in Vue',
  'delta-angular': 'Delta and Angular signals',
  'gate-quick-start': 'First feature flags',
  'gate-definitions': 'Kinds, defaults and dependencies',
  'gate-targeting': 'Rules, rollouts and time windows',
  'gate-configuration': 'Validating and applying configuration',
  'gate-tenants': 'Features of a multi-tenant product',
  'gate-testing': 'Forcing features in tests',
  'gate-analysis': 'Comparing configurations and finding stale features',
  'gate-labs': 'Labs: features users choose themselves',
  'gate-orchestration': 'Loading only the selected implementation',
  'gate-measure': 'Sending exposures and events',
  'gate-providers': 'Following remote configuration',
  'gate-hydration': 'Server decisions in the browser',
  'gate-build': 'Leaving implementations out of a build',
  'gate-control-plane': 'Review, publication and emergencies',
  'gate-http': 'Control plane over HTTP',
  'gate-setup': 'Connecting to the Gate server',
  'gate-self-hosting': 'Self-hosting on SQLite',
  'gate-admin': 'Admin client and console',
  'gate-react': 'Features in React',
  'gate-angular': 'Features in Angular',
  'gate-vue': 'Features in Vue',
  'gate-svelte': 'Features in Svelte',
  'gate-delta': 'Features as Delta signals',
  'gate-router': 'Routes behind a feature',
  'gate-di': 'Services selected by a feature',
  'gate-openfeature-web': 'OpenFeature provider for browsers',
  'gate-openfeature-server': 'OpenFeature provider for servers',
};
const titleOf = (slug: string) =>
  exampleTitles[slug] ?? slug[0].toUpperCase() + slug.slice(1).replaceAll('-', ' ');
const exampleSources = new Map<string, { code: string; regions: Map<string, string> }>();
const exampleCards: NonNullable<ReferencePage['cards']> = [];
for (const path of examplePaths) {
  const slug = exampleSlug(path);
  const source = await readFile(path, 'utf8');
  const regions = exampleRegions(source, path);
  const code = withoutMarkers(source);
  exampleSources.set(path, { code, regions });
  const description =
    contextualExamples.get(path)?.summary ?? /^\/\*\* ([^\n]+) \*\//.exec(code)?.[1];
  if (!description) throw new Error(`Missing example summary on ${slug}`);
  const topic = topicOf(slug);
  exampleCards.push({ title: titleOf(slug), url: exampleUrl(path), description, meta: topic });
  files.push({
    type: 'page',
    path: `examples/${folderOf(topic)}/${slug}.md`,
    data: {
      title: titleOf(slug),
      section: 'Examples',
      description,
      source: path.slice(root.length + 1),
      // Only the teaching code: the verification below the regions runs in CI, not on the page.
      // App sources such as apps/invoice have no regions and are shown whole.
      code: highlight(
        regions.size ? teachingCode(source, path) : code,
        path.endsWith('.tsx') ? 'tsx' : 'typescript',
      ),
      // React and Without React tabs when the example tags regions for both.
      tabs: teachingTabs(source, path)?.map((tab) => ({
        label: tab.label,
        code: highlight(tab.code, path.endsWith('.tsx') ? 'tsx' : 'typescript'),
      })),
      // The teaching regions without verification, for previews such as the home page.
      usage: regions.size
        ? {
            code: highlight(
              [...regions.values()].join('\n\n'),
              path.endsWith('.tsx') ? 'tsx' : 'typescript',
            ),
            example: exampleUrl(path),
          }
        : undefined,
      members: [],
      examples: [],
      notes: [],
    },
  });
}
files.push(
  {
    type: 'meta',
    path: 'examples/meta.json',
    data: {
      title: 'Examples',
      description: 'Complete programs checked in CI',
      root: true,
      pages: [
        'index',
        ...moduleEntries.flatMap(([name, entry]) => [
          `---${name}---`,
          ...entry.topics.map(folderOf),
        ]),
      ],
    },
  },
  ...Object.keys(exampleTopics).map(
    (topic): GuideFile => ({
      type: 'meta',
      path: `examples/${folderOf(topic)}/meta.json`,
      data: { title: topic, defaultOpen: false, pages: exampleTopics[topic] },
    }),
  ),
  {
    type: 'page',
    path: 'examples/index.md',
    data: {
      title: 'Examples',
      section: 'Examples',
      description:
        'Every example is a complete program. CI type-checks and runs each one, so the code on these pages works with the published packages.',
      cards: orderedTopics.flatMap((topic) =>
        exampleTopics[topic].flatMap((slug) =>
          exampleCards
            .filter((card) => card.url.endsWith(`/${slug}`))
            .map(({ meta: _topic, ...card }) => ({ ...card, group: topic })),
        ),
      ),
      code: [],
      members: [],
      examples: [],
      notes: [],
    },
  },
);

/** Split TSDoc tags into parameter rows, the result and any remaining notes. */
function tags(notes: string[]) {
  const params: Array<{ name: string; description: string }> = [];
  const typeParams: Array<{ name: string; description: string }> = [];
  let returns: string | undefined;
  const rest: string[] = [];
  for (const note of notes) {
    const param = /^@param\s+([\w$.[\]]+)\s*(?:-\s*)?([\s\S]*)$/.exec(note);
    const result = /^@returns?\s+([\s\S]*)$/.exec(note);
    const typeParam = /^@typeParam\s+(\w+)\s*(?:-\s*)?([\s\S]*)$/.exec(note);
    if (typeParam) typeParams.push({ name: typeParam[1], description: typeParam[2].trim() });
    else if (param) params.push({ name: param[1], description: param[2].trim() });
    else if (result) returns = result[1].trim();
    else
      rest.push(
        note.replace(/^@(\w+)\s*/, (_, tag: string) => `${tag[0].toUpperCase()}${tag.slice(1)}: `),
      );
  }
  return { params, typeParams, returns, notes: rest };
}

/** Readable declaration: the `export declare` prefix says nothing on a reference page. */
const declaration = (signature: string) => signature.replace(/^export\s+(?:declare\s+)?/, '');

function usage(name: string, examples: string[]) {
  for (const path of examples) {
    const found = regionUsing(exampleSources.get(path)?.regions ?? new Map(), name);
    if (found)
      return {
        code: highlight(found.code, path.endsWith('.tsx') ? 'tsx' : 'typescript'),
        example: exampleUrl(path),
      };
  }
  return undefined;
}
const apiFolders = new Set<string>();
for (const entry of entries) {
  const folder = `api/${entry.packageName.replace('@joinbud/', '')}`;
  for (let at = folder.indexOf('/', 4); ; at = folder.indexOf('/', at + 1)) {
    const prefix = at === -1 ? folder : folder.slice(0, at);
    apiFolders.add(prefix);
    if (at === -1) break;
  }
  files.push({
    type: 'page',
    path: `api/${entry.packageName.replace('@joinbud/', '')}/${entry.name}.md`,
    data: {
      title: entry.name,
      description: entry.description,
      ...tags(entry.notes),
      members: entry.members,
      section: entry.packageName,
      packageName: entry.packageName,
      properties: tables[`${entry.packageName}/${entry.name}`],
      code: highlight(declaration(entry.signature)),
      usage: usage(entry.name, entry.examples),
      examples: entry.examples.map(exampleUrl),
    },
  });
}
const packageSummaries: Record<string, string> = {
  '@joinbud/store': 'Reactive objects, maps and sets built on signals.',
  '@joinbud/di': 'Tokens, services, providers and hierarchical injectors.',
  '@joinbud/react': 'Read signals and inject services from React components.',
  '@joinbud/react/router': 'Router provider, outlets, links and the current route in React.',
  '@joinbud/forms': 'Typed form trees with validation and submission state.',
  '@joinbud/forms/react': 'Bind form fields to inputs, selects and checkboxes.',
  '@joinbud/forms/ui': 'Render styled widgets, repeatable rows and app-owned form presets.',
  '@joinbud/resource': 'Async data as signals, with caching and actions.',
  '@joinbud/http': 'A small fetch client with interceptors.',
  '@joinbud/router': 'Typed routes, URL parsing, navigation and route data.',
  '@joinbud/router/server': 'Prepare route documents and serve route data.',
  '@joinbud/ssr': 'Hydration registry and transfer state.',
  '@joinbud/ssr/server': 'Request scopes and streamed rendering.',
  '@joinbud/ssr/node': 'Pipe a streamed render to a Node response.',
  '@joinbud/ssr/rsc': 'Resolve request services inside React Server Components.',
  '@joinbud/interop': 'Convert between signals and observables.',
  '@joinbud/interop/rxjs': 'RxJS adapter for signals.',
  '@joinbud/compute': 'Call Rust compute functions: lazy loading, exact values, typed errors.',
  '@joinbud/compute/process': 'Run compute in a native server process with a restart policy.',
  '@joinbud/compute/resource':
    'Compute results as resources, with exact server-to-browser transfer.',
  '@joinbud/compiler': 'The native compiler host used by build tools.',
  '@joinbud/vite': 'The Vite plugin.',
  '@joinbud/vite/hmr': 'Hot replacement descriptors for the Vite plugin.',
  '@joinbud/bun': 'The Bun bundler plugin and production build.',
  '@joinbud/bun/serve': "The plugin for Bun's development server.",
  '@joinbud/decorators': 'Decorators on plain functions: define, apply and read them.',
  '@joinbud/decorators/lower': 'Lower decorated functions for a bundler, with a source map.',
  '@joinbud/decorators/vite': 'The Vite plugin for decorated functions.',
  '@joinbud/decorators/bun': 'The Bun plugin for decorated functions.',
  '@joinbud/decorators/typecheck': "Type-check decorated functions with the project's own tsc.",
  '@joinbud/devtools': 'Runtime inspection and hot service replacement.',
  '@joinbud/workspace':
    'Workspaces, split panes and tabs, with history, shortcuts and persistence.',
  '@joinbud/workspace/react': 'Provide a workspace store and read it from React components.',
  '@joinbud/workspace/ui': 'A replaceable switcher, tab bar and split view for web and native.',
  '@joinbud/native-api': 'Typed API routes, handlers and clients for local and HTTP calls.',
  '@joinbud/native-compat': 'Import checks and conformance evidence for native builds.',
  '@joinbud/native-joinbud': 'Routing, services and form bindings for native React components.',
  '@joinbud/native-react': 'The React renderer that commits native host snapshots.',
  '@joinbud/native-types': 'Types of native host elements, commits and events.',
  '@joinbud/native-vite': 'The Vite plugin and command runner for a native desktop entry.',
  '@joinbud/delta': 'Signals, computed values, batches, scopes and effects of the Delta graph.',
  '@joinbud/delta/collections':
    'Keyed collections whose filters, sums, groups, sorts and joins update per row.',
  '@joinbud/delta/store': 'Structured stores with typed field handles.',
  '@joinbud/delta/atoms': 'Atom descriptions with an independent value per atom store.',
  '@joinbud/delta/resources': 'Asynchronous data that cancels superseded loads.',
  '@joinbud/delta/transaction': 'All-or-nothing writes across Delta state (experimental).',
  '@joinbud/delta/devtools': 'Inspect the graph and explain why a value changed.',
  '@joinbud/delta-react': 'Read Delta signals and collection rows in React components.',
  '@joinbud/delta-preact': 'Read Delta signals and collection rows in Preact components.',
  '@joinbud/delta-vue': 'Delta signals and collection rows as read-only Vue refs.',
  '@joinbud/delta-angular': 'Bridge Delta signals and Angular signals, one way each.',
  '@joinbud/gate': 'Typed feature definitions and their evaluation, without dependencies.',
  '@joinbud/gate/schema': 'Parse and validate untrusted manifests and configurations.',
  '@joinbud/gate/testing': 'Isolated engines with forced values.',
  '@joinbud/gate/labs': 'List what a user may try, and store their choices.',
  '@joinbud/gate/orchestration':
    'Load only the implementation a feature selects, and replace it safely.',
  '@joinbud/gate/measure': 'Send what people see and do to the experiments of a Gate server.',
  '@joinbud/gate/providers': 'Keep an engine supplied, with retries, a cache and a status.',
  '@joinbud/gate/hydration': 'Start a client from the decisions a server made.',
  '@joinbud/gate/analysis': 'Compare and simulate configurations, and find stale features.',
  '@joinbud/gate/build': 'Leave implementations out of a Vite or Bun bundle.',
  '@joinbud/gate-server': 'Send the decisions of one request to its page.',
  '@joinbud/gate-server/control': 'Drafts, reviews, publication, rollback, emergencies and audit.',
  '@joinbud/gate-server/handler': 'The control plane as a function from request to response.',
  '@joinbud/gate-server/memory': 'Control plane storage in memory.',
  '@joinbud/gate-server/roles': 'Roles and their permissions.',
  '@joinbud/gate-server/testing': 'Check a storage adapter of the control plane.',
  '@joinbud/gate-admin': 'Typed client for the HTTP interface of the control plane.',
  '@joinbud/gate-admin/ui': 'A console for the control plane in React.',
  '@joinbud/gate-react': 'Read features in React components.',
  '@joinbud/gate-angular': 'Features as Angular signals.',
  '@joinbud/gate-vue': 'Features as Vue refs.',
  '@joinbud/gate-svelte': 'Features as Svelte stores.',
  '@joinbud/gate-delta': 'Features as Delta signals.',
  '@joinbud/gate-joinbud/router': 'Route guard for a feature.',
  '@joinbud/gate-joinbud/di': 'Services whose implementation a feature selects.',
  '@joinbud/gate-openfeature/web': 'OpenFeature provider for browsers.',
  '@joinbud/gate-openfeature/server': 'OpenFeature provider for servers.',
};
const packageCards = [...packages.keys()].map((name) => {
  const exports = entries.filter((entry) => entry.packageName === name);
  const first = exports.find((entry) => entry.runtimeEntry) ?? exports[0];
  const description = packageSummaries[name];
  if (!description) throw new Error(`Add a one-line summary for ${name} in packageSummaries`);
  return {
    title: name,
    url: `/docs/api/${name.replace('@joinbud/', '')}/${first.name}`,
    description,
    meta: `${exports.length} export${exports.length === 1 ? '' : 's'}`,
    group: packageModule(name),
  };
});
/** Module order, then the package's place in it, as the sidebar lists them. */
const packageOrder = moduleEntries.flatMap(([, entry]) => entry.packages);
const rank = (title: string) => packageOrder.indexOf(title.replace('@joinbud/', '').split('/')[0]);
packageCards.sort((a, b) => rank(a.title) - rank(b.title));
files.push(
  {
    type: 'meta',
    path: 'api/meta.json',
    data: {
      title: 'Reference',
      description: 'Every public export',
      root: true,
      pages: [
        'index',
        ...moduleEntries.flatMap(([name, entry]) => [
          `---${name}---`,
          ...entry.packages.filter((folder) => apiFolders.has(`api/${folder}`)),
        ]),
      ],
    },
  },
  {
    type: 'page',
    path: 'api/index.md',
    data: {
      title: 'API reference',
      section: 'API reference',
      description:
        'Every public export of the Joinbud packages, generated from the TypeScript declarations and their doc comments.',
      cards: packageCards,
      code: [],
      members: [],
      examples: [],
      notes: [],
    },
  },
);
for (const folder of apiFolders)
  files.push({
    type: 'meta',
    path: `${folder}/meta.json`,
    data: { title: `@joinbud/${folder.slice(4)}`, defaultOpen: false },
  });
/**
 * The released version every package shares, and every release in CHANGELOG.md, newest first, for
 * the header badge and the sidebar's version menu. The release script refuses a version without a
 * changelog section, so the current version always has notes to link to.
 */
async function releases() {
  const { version } = JSON.parse(
    await readFile(join(root, 'packages/delta/package.json'), 'utf8'),
  ) as { version: string };
  const changelog = await readFile(join(root, 'CHANGELOG.md'), 'utf8');
  const versions = Array.from(
    changelog.matchAll(/^## (\d+\.\d+\.\d+\S*)\n+Released ([^.\n]+)\./gm),
    ([, number, released]) => ({ version: number, released }),
  );
  if (!versions.some((entry) => entry.version === version))
    throw new Error(`CHANGELOG.md has no "## ${version}" section with a "Released <date>." line`);
  return { version, versions };
}

disposeHighlighter();
const source = loader({
  source: {
    files: files as StaticSource<{
      pageData: Omit<ReferencePage, 'url'>;
      metaData: GuideFile['data'];
    }>['files'],
  },
  baseUrl: '/docs',
});
const tree = source.getPageTree();
const pages = source.getPages().map((page) => ({ ...page.data, url: page.url }));
const urls = new Set(pages.map((page) => page.url));
if (urls.size !== pages.length) throw new Error('Two reference pages have the same URL');
for (const page of pages) {
  for (const link of page.examples) {
    if (!urls.has(link)) throw new Error(`Broken example link in ${page.title}: ${link}`);
  }
  for (const [, link] of page.html?.matchAll(/href="(\/docs[^"#]*)/g) ?? [])
    if (!urls.has(link.replace(/\/$/, '')))
      throw new Error(`Broken documentation link in ${page.source}: ${link}`);
  for (const [, data] of page.html?.matchAll(/<!--jb-block:([^>]*)-->/g) ?? [])
    for (const [, link] of decodeURIComponent(data).matchAll(/"href":"(\/docs[^"#]*)/g))
      if (!urls.has(link.replace(/\/$/, '')))
        throw new Error(`Broken illustration link in ${page.source}: ${link}`);
}
const index = new Index({ tokenize: 'forward' });
for (const [id, page] of pages.entries()) {
  index.add(
    id,
    [
      page.title,
      page.section,
      page.description,
      page.searchText ?? '',
      ...page.members.map((m) => `${m.name} ${m.description}`),
    ].join(' '),
  );
}
const search: Record<string, string> = {};
await index.export((key, data) => {
  search[key] = data;
});
const output = join(docsDir, '.source');
await mkdir(output, { recursive: true });
const release = await releases();
const write = (path: string, data: unknown) => writeFile(join(output, path), JSON.stringify(data));
// Everything in one file, for the build scripts and for the installed app, which saves it.
await write('reference.json', { pages, search, tree, ...release });
// What the site loads: this index first, one file per page shown, and search when it is opened.
await write('pages.json', {
  pages: pages.map(
    ({ url, title, section, description }): PageEntry => ({
      url,
      title,
      section,
      ...(section === 'Examples' && { description }),
    }),
  ),
  tree,
  ...release,
});
await write('search.json', { urls: pages.map((page) => page.url), index: search });
// The dev server is serving these files during a live refresh, so they are only replaced then.
if (!process.argv.includes('--live'))
  await rm(join(output, 'pages'), { recursive: true, force: true });
for (const page of pages) {
  const path = pageFile(page.url);
  await mkdir(dirname(join(output, path)), { recursive: true });
  await write(path, { ...page, searchText: undefined });
}
await writePwa(output, release.version);
await writeLlms(
  pages,
  guideMarkdown,
  output,
  process.argv.includes('--check') ? 'check' : process.argv.includes('--live') ? 'skip' : 'write',
);
const snapshotPath = join(docsDir, 'api-inventory.json');
const snapshot = inventorySnapshot(entries, exampleUrl);
if (process.argv.includes('--check')) {
  checkSnapshot(await readFile(snapshotPath, 'utf8'), snapshot);
} else if (!process.argv.includes('--live')) {
  // `--live` (dev server refresh) leaves the reviewed inventory untouched.
  // Use the same formatter as CI so regenerating a checked-in inventory is byte-idempotent.
  const formatted = Bun.spawnSync(
    [process.execPath, 'run', 'biome', 'format', '--stdin-file-path', snapshotPath],
    {
      cwd: root,
      stdin: Buffer.from(JSON.stringify(snapshot)),
      stderr: 'inherit',
    },
  );
  if (formatted.exitCode !== 0) throw new Error('Could not format API inventory');
  await writeFile(snapshotPath, formatted.stdout);
}
console.log(
  `${entries.length} API pages, ${examplePaths.length} checked example sources and ${urls.size} Fumadocs routes.`,
);
