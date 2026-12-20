import type * as PageTree from 'fumadocs-core/page-tree';
import {
  AppWindow,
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
import { type CSSProperties, createElement, type ReactNode } from 'react';

type Icon = [LucideIcon, tone: string];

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
  native: [AppWindow, '#0d9488'],
  compared: [Scale, '#64748b'],
  'compared-with-react': [Scale, '#64748b'],
};

/** Pages that are not a concept, by URL. */
const pages: Record<string, LucideIcon> = {
  '/docs': BookOpen,
  '/docs/installation': Download,
  '/docs/quick-start': Rocket,
  '/docs/architecture': Network,
  '/docs/cli': SquareTerminal,
  '/docs/editors': Code,
  '/docs/vite': concepts.vite[0],
  '/docs/bun': concepts.bun[0],
  '/docs/changelog': History,
  '/docs/contributing': GitPullRequest,
  '/docs/contributing/development': Wrench,
  '/docs/contributing/releasing': Tag,
};

/** Root folders: the Docs modules and the other sections, by name, drawn as coloured tiles. */
const sections: Record<string, Icon> = {
  Framework: [Layers, '#10b981'],
  CLI: [SquareTerminal, '#f59e0b'],
  Native: [AppWindow, '#0d9488'],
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
  if (node.type === 'separator') return undefined;
  if (node.type === 'folder' && node.root) {
    const section = typeof node.name === 'string' ? sections[node.name] : undefined;
    return section && <IconTile icon={section} />;
  }
  const page = node.type === 'page' ? pages[node.url] : undefined;
  if (page) return createElement(page);
  const concept =
    node.type === 'page'
      ? concepts[node.url.replace(/^\/docs\//, '')]
      : (concepts[slug(node.name)] ?? concepts[(node.index?.url ?? '').replace(/^\/docs\//, '')]);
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
