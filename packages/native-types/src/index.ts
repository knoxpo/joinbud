import type { JSX as ReactJSX, ReactNode, Ref } from 'react';

/** Version of the renderer and GPUI host message contract. */
export type NativeProtocolVersion = 1;

/** Elements available to a native component. */
export type NativeHostTag =
  | 'div'
  | 'span'
  | 'p'
  | 'strong'
  | 'button'
  | 'native-surface'
  | 'native-split'
  | 'native-filter'
  | 'native-table'
  | 'native-timeline';

/** Color scheme used by the native surface and its controls. */
export type NativeTheme = 'light' | 'dark';

/** Stable identity exposed to React host refs while the element is mounted. */
export interface NativeHostRef {
  /** ID of the host node, equal to its `id` in every commit. */
  readonly id: number;
  /** Tag of the mounted element. */
  readonly tag: NativeHostTag;
}

/** Properties shared by all native host elements. */
export interface NativeElementProps {
  /** Nested elements and text. */
  children?: ReactNode;
  /** Style classes passed to the host unchanged. */
  className?: string;
  /** Receives the element's host identity while it is mounted. */
  ref?: Ref<NativeHostRef>;
  /** Accessible name passed to the host. */
  accessibilityLabel?: string;
}

/** Properties for a native button. */
export interface NativeButtonProps extends NativeElementProps {
  /** Only `button` is accepted. */
  type?: 'button';
  /** A disabled button is committed as not clickable and receives no clicks. */
  disabled?: boolean;
  /** Runs when the host reports a click on the latest commit. */
  onClick?: () => void | Promise<void>;
}

/** Fill the native window and apply a semantic color scheme. */
export interface NativeSurfaceProps extends NativeElementProps {
  /** Color scheme of the surface and its controls. */
  theme: NativeTheme;
}

/** Controlled search field. */
export interface NativeFilterProps extends NativeElementProps {
  /** Current text of the field. */
  value: string;
  /** Hint shown while the field is empty. */
  placeholder?: string;
  /** Runs when the user edits the text.
   * @param value - Complete new text. */
  onInput(value: string): void | Promise<void>;
}

/** Stable table row ID and the text of each cell. */
export interface NativeTableRow {
  /** Identity used for selection. */
  readonly id: string;
  /** Cell text in column order. */
  readonly cells: readonly string[];
}

/** Uniform-height rows rendered on demand by GPUI. */
export interface NativeTableProps extends NativeElementProps {
  /** Column headings. */
  columns: readonly string[];
  /** Rows to display. */
  rows: readonly NativeTableRow[];
  /** ID of the highlighted row. */
  selectedId?: string;
  /** Runs when the user selects a row that is present in `rows`.
   * @param id - ID of the selected row. */
  onSelect(id: string): void | Promise<void>;
}

/** One step drawn by the native status timeline. */
export interface NativeTimelineStep {
  /** Title of the step. */
  readonly label: string;
  /** Secondary text of the step. */
  readonly detail: string;
  /** Whether the step is drawn as finished. */
  readonly complete: boolean;
}

/** Provide timeline data to the custom GPUI renderer. */
export interface NativeTimelineProps extends NativeElementProps {
  /** Steps in display order. */
  steps: readonly NativeTimelineStep[];
}

/** A committed host element or text node. */
export interface NativeHostNode {
  /** Identity within one mount. It stays the same while the element is mounted. */
  readonly id: number;
  /** Element tag, or `text` for a text node. */
  readonly tag: NativeHostTag | 'text';
  /** Content of a text node. */
  readonly text?: string;
  /** Style classes of the element. */
  readonly className?: string;
  /** Whether the node is an enabled button with a click handler. */
  readonly clickable: boolean;
  /** Accessible name of the element. */
  readonly accessibilityLabel?: string;
  /** Color scheme of a `native-surface`. */
  readonly theme?: NativeTheme;
  /** Text of a `native-filter`. */
  readonly value?: string;
  /** Hint of a `native-filter`. */
  readonly placeholder?: string;
  /** Column headings of a `native-table`. */
  readonly columns?: readonly string[];
  /** Rows of a `native-table`. */
  readonly rows?: readonly NativeTableRow[];
  /** Highlighted row of a `native-table`. */
  readonly selectedId?: string;
  /** Steps of a `native-timeline`. */
  readonly steps?: readonly NativeTimelineStep[];
  /** Visible child nodes in order. */
  readonly children: readonly NativeHostNode[];
}

/** Complete snapshot after a React commit. Revisions increase within one mount. */
export interface NativeCommit {
  /** Message contract version. */
  readonly protocol: NativeProtocolVersion;
  /** Marks the message as a commit. */
  readonly kind: 'commit';
  /** Number of this commit, starting at 1. */
  readonly revision: number;
  /** Visible root nodes in order. */
  readonly children: readonly NativeHostNode[];
}

/** A worker or renderer failure written to the host protocol. */
export interface NativeRenderError {
  /** Message contract version. */
  readonly protocol: NativeProtocolVersion;
  /** Marks the message as an error. */
  readonly kind: 'error';
  /** Description of the failure. */
  readonly message: string;
}

/** Click emitted by the GPUI host for an element in a specific commit. */
export interface NativeClick {
  /** Message contract version. */
  readonly protocol: NativeProtocolVersion;
  /** Marks the event as a click. */
  readonly kind: 'click';
  /** ID of the target node. */
  readonly id: number;
  /** Revision of the commit in which the host saw the target. */
  readonly revision: number;
}

/** A change sent by the native search field. */
export interface NativeInput extends Omit<NativeClick, 'kind'> {
  /** Marks the event as a text change. */
  readonly kind: 'input';
  /** Complete new text of the field. */
  readonly value: string;
}

/** A selection sent by the native table. */
export interface NativeSelect extends Omit<NativeClick, 'kind'> {
  /** Marks the event as a row selection. */
  readonly kind: 'select';
  /** ID of the selected row. */
  readonly rowId: string;
}

/** Events delivered from the GPUI host to a committed React tree. */
export type NativeEvent = NativeClick | NativeInput | NativeSelect;

/** Messages emitted by the renderer worker. */
export type NativeWorkerMessage = NativeCommit | NativeRenderError;

/** JSX contract for a native-only TypeScript entry. */
export declare namespace JSX {
  export type Element = ReactJSX.Element;
  export type ElementType = keyof IntrinsicElements | ReactJSX.ElementType;
  export type ElementClass = ReactJSX.ElementClass;
  export type LibraryManagedAttributes<Component, Props> = ReactJSX.LibraryManagedAttributes<
    Component,
    Props
  >;
  export type IntrinsicAttributes = ReactJSX.IntrinsicAttributes;
  export type IntrinsicClassAttributes<Component> = ReactJSX.IntrinsicClassAttributes<Component>;
  export type ElementAttributesProperty = ReactJSX.ElementAttributesProperty;
  export type ElementChildrenAttribute = ReactJSX.ElementChildrenAttribute;

  export interface IntrinsicElements {
    div: NativeElementProps;
    span: NativeElementProps;
    p: NativeElementProps;
    strong: NativeElementProps;
    button: NativeButtonProps;
    'native-surface': NativeSurfaceProps;
    'native-split': NativeElementProps;
    'native-filter': NativeFilterProps;
    'native-table': NativeTableProps;
    'native-timeline': NativeTimelineProps;
  }
}
