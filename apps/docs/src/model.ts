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
  /** Category shown in navigation. */
  section: string;
  /** Highlighted lines represented as text and foreground colors. */
  code: SyntaxToken[];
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
  /** Source tags explaining parameters and return values. */
  notes: string[];
}

/** Token emitted by the JavaScript TypeScript grammar. */
export interface SyntaxToken {
  /** Original code, including whitespace. */
  text: string;
  /** Foreground color emitted by Shiki JavaScript highlighting. */
  color: string;
}
