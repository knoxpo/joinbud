import type * as PageTree from 'fumadocs-core/page-tree';
import {
  ArrowLeftRight,
  Atom,
  BookOpen,
  Boxes,
  Braces,
  Bug,
  CloudDownload,
  Code,
  Cpu,
  Database,
  Download,
  FlaskConical,
  GitPullRequest,
  Globe,
  History,
  Layers,
  type LucideIcon,
  Network,
  Plug,
  Puzzle,
  Rocket,
  Route,
  Scale,
  Server,
  SquareTerminal,
  Tag,
  TextCursorInput,
  Wrench,
  Zap,
} from 'lucide-react';
import { createElement } from 'react';

/** One icon per concept, shared by its guide, its API package and its example topic. */
const concepts: Record<string, LucideIcon> = {
  signals: Zap,
  di: Boxes,
  'dependency-injection': Boxes,
  react: Atom,
  forms: TextCursorInput,
  resource: CloudDownload,
  resources: CloudDownload,
  router: Route,
  routing: Route,
  ssr: Server,
  'server-rendering': Server,
  compiler: Cpu,
  vite: Plug,
  store: Database,
  http: Globe,
  interop: ArrowLeftRight,
  devtools: Bug,
  compared: Scale,
  'compared-with-react': Scale,
};

/** Pages that are not a concept, by URL. */
const pages: Record<string, LucideIcon> = {
  '/docs': BookOpen,
  '/docs/installation': Download,
  '/docs/quick-start': Rocket,
  '/docs/architecture': Network,
  '/docs/cli': SquareTerminal,
  '/docs/editors': Code,
  '/docs/changelog': History,
  '/docs/contributing': GitPullRequest,
  '/docs/contributing/development': Wrench,
  '/docs/contributing/releasing': Tag,
};

/** Root folders: the Docs modules and the other sections, by name. */
const sections: Record<string, LucideIcon> = {
  Framework: Layers,
  CLI: SquareTerminal,
  Plugins: Puzzle,
  Changelog: History,
  Reference: Braces,
  Examples: FlaskConical,
  Contributing: GitPullRequest,
};

const slug = (name: PageTree.Node['name']) =>
  typeof name === 'string'
    ? name
        .replace(/^@joinbud\//, '')
        .toLowerCase()
        .replaceAll(' ', '-')
    : '';

function iconFor(node: PageTree.Node): LucideIcon | undefined {
  if (node.type === 'separator') return undefined;
  if (node.type === 'page')
    return pages[node.url] ?? concepts[node.url.replace(/^\/docs\//, '')] ?? undefined;
  if (node.root) return typeof node.name === 'string' ? sections[node.name] : undefined;
  return concepts[slug(node.name)];
}

function withIcon<T extends PageTree.Node>(node: T): T {
  const Icon = node.icon ? undefined : iconFor(node);
  const next = Icon ? { ...node, icon: createElement(Icon) } : node;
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
