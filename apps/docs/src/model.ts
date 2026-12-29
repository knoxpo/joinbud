/** One section of a generated API reference entry. */
export interface ApiMember {
  /** Identifier or call signature shown in the member list. */
  name: string;
  /** Author's TSDoc summary. */
  description: string;
  /** TypeScript declaration without implementation details. */
  signature: string;
  /** Parameter, result and lifecycle details attached to this declaration. */
  notes: string[];
}

/** A Fumadocs page serialized for the Vite host. */
export interface ReferencePage {
  /** Canonical public documentation URL from the Fumadocs loader. */
  url: string;
  /** Title used in navigation and lookup. */
  title: string;
  /** Searchable page summary. */
  description: string;
  /** Category shown in navigation and breadcrumbs: a sidebar group or a package name. */
  section: string;
  /** Repository path of the authored source, for "Edit on GitHub". */
  source?: string;
  /** Headings of authored pages. */
  toc?: TocEntry[];
  /** Highlighted lines represented as text and foreground colors. */
  code: SyntaxToken[];
  /** Example pages that show React and non-React usage: one highlighted tab each. */
  tabs?: Array<{ label: string; code: SyntaxToken[] }>;
  /** Build-time Fumadocs type information for named interface properties. */
  properties?: Array<{ name: string; type: string; required: boolean }>;
  /** Build-rendered authored Markdown with raw HTML disabled. */
  html?: string;
  /** Plain guide content indexed by the static search generator. */
  searchText?: string;
  /** Public members declared directly on this entry. */
  members: ApiMember[];
  /** Canonical URLs for the examples that exercise this API. */
  examples: string[];
  /** Source tags not shown as parameters or results, such as `@throws` and `@remarks`. */
  notes: string[];
  /** `@param` tags of an API entry. */
  params?: Array<{ name: string; description: string }>;
  /** `@typeParam` tags of an API entry. */
  typeParams?: Array<{ name: string; description: string }>;
  /** `@returns` text of an API entry. */
  returns?: string;
  /** Import path of an API entry, for example `@joinbud/delta`. */
  packageName?: string;
  /** Short checked snippet that uses this API, from one of its examples. */
  usage?: { code: SyntaxToken[]; example: string };
  /** Overview cards for a section landing page. */
  cards?: Array<{
    title: string;
    url: string;
    description: string;
    meta?: string;
    /** Heading the card is listed under on the landing page. */
    group?: string;
  }>;
}

/** What the site knows about every page before its content is loaded. */
export type PageEntry = Pick<ReferencePage, 'url' | 'title' | 'section'> & {
  /** Only on example pages, which other pages list with their summary. */
  description?: string;
};

/**
 * File with one page's content. Capitals are escaped: `Signal` and `signal` are two pages, but
 * would be one file on a case-insensitive disk. The service worker embeds this function.
 */
export const pageFile = (url: string) =>
  `pages${url.replace(/[A-Z_]/g, (letter) => `_${letter.toLowerCase()}`)}.json`;

/** Token emitted by the JavaScript TypeScript grammar. */
export interface SyntaxToken {
  /** Original code, including whitespace. */
  text: string;
  /** Light-theme foreground color emitted by Shiki JavaScript highlighting. */
  color: string;
  /** Dark-theme foreground color. */
  dark?: string;
}

/** One heading in a page's table of contents. */
export interface TocEntry {
  /** Heading text. */
  title: string;
  /** Fragment link to the heading. */
  url: string;
  /** Heading level, 2 for `##`. */
  depth: number;
}

/** One box of a `layers` block, or one step of a `steps` block. */
export interface BlockGroup {
  /** Heading of the group. */
  name: string;
  /** Short text beside the heading. */
  note?: string;
  /** Drawn as the subject of the illustration. */
  primary: boolean;
  /** Named parts inside the group. */
  parts: Array<{ name: string; href?: string; text: string }>;
}

/** An illustration in a guide. `scripts/blocks.ts` documents how to write one. */
export type Block =
  | { kind: 'layers' | 'steps'; title: string; groups: BlockGroup[] }
  | { kind: 'demo'; name: string; title: string };

/** Path of a page's Markdown twin, written beside its route for agents and "Copy as Markdown". */
export const markdownPath = (url: string) => (url === '/docs' ? '/docs/index.md' : `${url}.md`);
