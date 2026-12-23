import type * as PageTree from 'fumadocs-core/page-tree';
import {
  AppWindow,
  ArrowLeftRight,
  Atom,
  AtSign,
  BookOpen,
  Bot,
  Boxes,
  Braces,
  Bug,
  Cable,
  Calculator,
  ChartColumn,
  CheckCheck,
  CloudDownload,
  Code,
  Component,
  Cpu,
  Database,
  Download,
  Eye,
  FilePlus,
  FileType,
  Flag,
  FlaskConical,
  GitPullRequest,
  Globe,
  Hammer,
  History,
  Layers,
  LayoutPanelLeft,
  Library,
  Lightbulb,
  type LucideIcon,
  MonitorPlay,
  Network,
  Package,
  Palette,
  Play,
  Plug,
  Puzzle,
  Rocket,
  Route,
  Scale,
  Server,
  Shapes,
  ShieldCheck,
  SquareTerminal,
  Stethoscope,
  Tag,
  Target,
  TextCursorInput,
  ToggleRight,
  Users,
  Workflow,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  type ComponentType,
  type CSSProperties,
  createElement,
  type ReactNode,
  type SVGProps,
} from 'react';

export type Icon = [LucideIcon | ComponentType<SVGProps<SVGSVGElement>>, tone: string];

/** Shared frame for the product marks: a 24×24 Lucide-style stroke glyph. */
function Mark({ children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

/** Framework: a layer plate over a second layer whose edge drops into a "J". */
export function FrameworkMark(props: SVGProps<SVGSVGElement>) {
  return (
    <Mark {...props}>
      <path d="m12 2 8 4-8 4-8-4z" />
      <path d="m4 10 8 4 8-4" />
      <path d="M17 10v6a5 5 0 0 1-10 0" />
    </Mark>
  );
}

/** Native: a window frame with a GPU chip set into its notch. */
export function NativeMark(props: SVGProps<SVGSVGElement>) {
  return (
    <Mark {...props}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 8h18M8 8v4a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V8" />
      <path d="M10 13v3M14 13v3" />
    </Mark>
  );
}

/** Delta: a Δ with a tick inside, one changed row. */
export function DeltaMark(props: SVGProps<SVGSVGElement>) {
  return (
    <Mark {...props}>
      <path d="M10.3 3.9a2 2 0 0 1 3.4 0l7.8 13.6a2 2 0 0 1-1.7 3H4.2a2 2 0 0 1-1.7-3z" />
      <path d="m9 15 2 2 4-4" />
    </Mark>
  );
}

/** One icon and colour per concept, shared by its guide, its API package and its example topic. */
const concepts: Record<string, Icon> = {
  signals: [Zap, '#f59e0b'],
  di: [Boxes, '#0ea5e9'],
  'dependency-injection': [Boxes, '#0ea5e9'],
  react: [Atom, '#06b6d4'],
  forms: [TextCursorInput, '#ec4899'],
  resource: [CloudDownload, '#14b8a6'],
  resources: [CloudDownload, '#14b8a6'],
  router: [Route, '#8b5cf6'],
  routing: [Route, '#8b5cf6'],
  ssr: [Server, '#f97316'],
  rendering: [Server, '#f97316'],
  compiler: [Cpu, '#84cc16'],
  vite: [Plug, '#a855f7'],
  bun: [Plug, '#f59e0b'],
  store: [Database, '#6366f1'],
  http: [Globe, '#3b82f6'],
  interop: [ArrowLeftRight, '#f43f5e'],
  devtools: [Bug, '#ef4444'],
  workspace: [LayoutPanelLeft, '#22c55e'],
  workspaces: [LayoutPanelLeft, '#22c55e'],
  compute: [Calculator, '#f97316'],
  'server-rendering': [Server, '#f97316'],
  native: [AppWindow, '#0d9488'],
  'native-api': [Cable, '#0d9488'],
  'native-compat': [ShieldCheck, '#0d9488'],
  'native-joinbud': [Component, '#0d9488'],
  'native-react': [Atom, '#0d9488'],
  'native-types': [FileType, '#0d9488'],
  'native-vite': [Plug, '#0d9488'],
  decorators: [AtSign, '#d946ef'],
  delta: [DeltaMark, '#f43f5e'],
  'delta-react': [Atom, '#f43f5e'],
  'delta-preact': [Atom, '#f43f5e'],
  'delta-vue': [Component, '#f43f5e'],
  'delta-angular': [Shapes, '#f43f5e'],
  features: [ToggleRight, '#6366f1'],
  'features-server': [Server, '#6366f1'],
  'features-admin': [LayoutPanelLeft, '#6366f1'],
  'features-react': [Atom, '#6366f1'],
  'features-angular': [Shapes, '#6366f1'],
  'features-vue': [Component, '#6366f1'],
  'features-svelte': [Component, '#6366f1'],
  'features-delta': [DeltaMark, '#6366f1'],
  'features-joinbud': [Boxes, '#6366f1'],
  'features-openfeature': [Flag, '#6366f1'],
  compared: [Scale, '#64748b'],
  'compared-with-react': [Scale, '#64748b'],
  comparison: [Scale, '#64748b'],
};

/** Simplified editor marks for the editor pages, drawn like Lucide glyphs. */
function VsCodeMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        fill="#0a84d6"
        fillRule="evenodd"
        d="M17.5 2 8 10.6 3.8 7.4 2 8.4v7.2l1.8 1L8 13.4l9.5 8.6 4.5-2.2V4.2zm0 5.3L11.4 12l6.1 4.7z"
      />
    </svg>
  );
}

function ZedMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M8 8h8l-8 8h8" />
    </svg>
  );
}

/** Pages that are not a concept, by URL. */
const pages: Record<string, ComponentType<SVGProps<SVGSVGElement>>> = {
  '/docs': BookOpen,
  '/docs/installation': Download,
  '/docs/how-it-works': Workflow,
  '/docs/quick-start': Rocket,
  '/docs/agents': Bot,
  '/docs/plugins': Puzzle,
  '/docs/api': Library,
  '/docs/examples': FlaskConical,
  '/docs/architecture': Network,
  '/docs/cli': SquareTerminal,
  '/docs/editors': Code,
  '/docs/editors/vscode': VsCodeMark,
  '/docs/editors/zed': ZedMark,
  '/docs/vite': concepts.vite[0],
  '/docs/bun': concepts.bun[0],
  '/docs/cli/installation': Download,
  '/docs/cli/concepts': Lightbulb,
  '/docs/cli/basic-usage': BookOpen,
  '/docs/cli/create': FilePlus,
  '/docs/cli/dev': Play,
  '/docs/cli/check': CheckCheck,
  '/docs/cli/test': FlaskConical,
  '/docs/cli/routes': Route,
  '/docs/cli/forms': TextCursorInput,
  '/docs/cli/compute': Calculator,
  '/docs/cli/build': Hammer,
  '/docs/cli/preview': Eye,
  '/docs/cli/run': MonitorPlay,
  '/docs/cli/package': Package,
  '/docs/cli/server': Server,
  '/docs/cli/analyze': ChartColumn,
  '/docs/cli/doctor': Stethoscope,
  '/docs/cli/lsp': Code,
  '/docs/cli/version': Tag,
  '/docs/native/installation': Download,
  '/docs/native/quick-start': Rocket,
  '/docs/native/how-it-works': Workflow,
  '/docs/native/basic-usage': BookOpen,
  '/docs/native/cli': SquareTerminal,
  '/docs/native/elements': Shapes,
  '/docs/native/styling': Palette,
  '/docs/native/rust-modules': Cpu,
  '/docs/native/compatibility': ShieldCheck,
  '/docs/native/windows': AppWindow,
  '/docs/native/webview': Globe,
  '/docs/native/api': Cable,
  '/docs/native/server': Server,
  '/docs/native/vite': Plug,
  '/docs/native/joinbud-adapter': Component,
  '/docs/native/editor': Code,
  '/docs/native/protocol': Network,
  '/docs/native/packaging': Package,
  '/docs/delta': BookOpen,
  '/docs/delta/installation': Download,
  '/docs/delta/how-it-works': Workflow,
  '/docs/delta/quick-start': Rocket,
  '/docs/delta/agents': Bot,
  '/docs/delta/compared': Scale,
  '/docs/delta/signals': Zap,
  '/docs/delta/scopes': Boxes,
  '/docs/delta/derived': Cable,
  '/docs/delta/stores': Database,
  '/docs/delta/atoms': Package,
  '/docs/delta/resources': CloudDownload,
  '/docs/delta/collections': Layers,
  '/docs/delta/transactions': ShieldCheck,
  '/docs/delta/devtools': Bug,
  '/docs/delta/react': Atom,
  '/docs/delta/preact': Atom,
  '/docs/delta/vue': Component,
  '/docs/delta/angular': Shapes,
  '/docs/delta/migration': ArrowLeftRight,
  '/docs/delta/performance': ChartColumn,
  '/docs/features': BookOpen,
  '/docs/features/installation': Download,
  '/docs/features/how-it-works': Workflow,
  '/docs/features/quick-start': Rocket,
  '/docs/features/definitions': Braces,
  '/docs/features/authority': Scale,
  '/docs/features/targeting': Target,
  '/docs/features/configuration': Wrench,
  '/docs/features/tenants': Users,
  '/docs/features/labs': FlaskConical,
  '/docs/features/orchestration': Layers,
  '/docs/features/testing': CheckCheck,
  '/docs/features/providers': CloudDownload,
  '/docs/features/server': Server,
  '/docs/features/build': Package,
  '/docs/features/control-plane': GitPullRequest,
  '/docs/features/http': Globe,
  '/docs/features/admin': LayoutPanelLeft,
  '/docs/features/cli': SquareTerminal,
  '/docs/features/lifecycle': History,
  '/docs/features/react': Atom,
  '/docs/features/angular': Shapes,
  '/docs/features/vue': Component,
  '/docs/features/svelte': Component,
  '/docs/features/delta': DeltaMark,
  '/docs/features/joinbud': Boxes,
  '/docs/features/openfeature': Flag,
  '/docs/features/security': ShieldCheck,
  '/docs/features/agents': Bot,
  '/docs/features/compared': Scale,
  '/docs/features/performance': ChartColumn,
  '/docs/changelog': History,
  '/docs/contributing': GitPullRequest,
  '/docs/contributing/development': Wrench,
  '/docs/contributing/releasing': Tag,
};

/** Root folders: the Docs modules and the other sections, by name, drawn as coloured tiles. */
const sections: Record<string, Icon> = {
  Framework: [FrameworkMark, '#10b981'],
  CLI: [SquareTerminal, '#f59e0b'],
  Native: [NativeMark, '#0d9488'],
  Delta: [DeltaMark, '#f43f5e'],
  Features: [ToggleRight, '#6366f1'],
  Plugins: [Puzzle, '#8b5cf6'],
  Changelog: [History, '#0ea5e9'],
  Reference: [Braces, '#3b82f6'],
  Examples: [FlaskConical, '#ec4899'],
  Contributing: [GitPullRequest, '#f97316'],
};

/** A small rounded tile in the icon's colour, sized by its container. */
export function IconTile({ icon: [Glyph, tone] }: { icon: Icon }) {
  return (
    <span className="jb-tile" style={{ '--jb-tone': tone } as CSSProperties}>
      <Glyph />
    </span>
  );
}

const slug = (name: PageTree.Node['name']) =>
  typeof name === 'string'
    ? name
        .replace(/^@joinbud\//, '')
        .toLowerCase()
        .replaceAll(' ', '-')
    : '';

function iconFor(node: PageTree.Node): ReactNode {
  if (node.type === 'separator') {
    const section = typeof node.name === 'string' ? sections[node.name] : undefined;
    return section && createElement(section[0], { style: { color: section[1] } });
  }
  if (node.type === 'folder' && node.root) {
    const section = typeof node.name === 'string' ? sections[node.name] : undefined;
    return section && <IconTile icon={section} />;
  }
  const page = pages[node.type === 'page' ? node.url : (node.index?.url ?? '')];
  if (page) return createElement(page);
  const concept =
    node.type === 'page'
      ? concepts[node.url.replace(/^\/docs\//, '')]
      : (concepts[slug(node.name)] ??
        concepts[slug(node.name).split('/')[0]] ??
        concepts[(node.index?.url ?? '').replace(/^\/docs\//, '')]);
  return concept && createElement(concept[0], { style: { color: concept[1] } });
}

function withIcon<T extends PageTree.Node>(node: T): T {
  const icon = node.icon ? undefined : iconFor(node);
  const next = icon ? { ...node, icon } : node;
  if (next.type !== 'folder') return next;
  return {
    ...next,
    index: next.index && withIcon(next.index),
    children: next.children.map(withIcon),
  };
}

/** Add Lucide icons to the serialized page tree, which can only carry plain data. */
export function withIcons(tree: PageTree.Root): PageTree.Root {
  return { ...tree, children: tree.children.map(withIcon) };
}

/** The icon of a package, a concept or a section by display name, for landing-page cards. */
export function iconNamed(name: string): Icon | undefined {
  const key = slug(name);
  return sections[name] ?? concepts[key] ?? concepts[key.split('/')[0]];
}
