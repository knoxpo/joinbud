import type {
  NativeCommand,
  NativeCommit,
  NativeDomEvent,
  NativeEvent,
  NativeEventType,
  NativeHostNode,
  NativeHostTag,
  NativeLayout,
  NativeProtocolVersion,
} from '@joinbud/native-types';
import { createContext, createElement, Fragment, type ReactNode } from 'react';
import createReconciler, {
  type HostContainer,
  type HostElement,
  type HostNode,
  type HostParent,
  type HostPortal,
  type HostText,
} from 'react-reconciler';
import reconcilerConstants from 'react-reconciler/constants.js';
import { DomEvent, NativeDocument, type NativeElement, setDispatcher } from './dom.ts';
import { OpenWindows } from './windows.ts';

export type {
  NativeSplitProps,
  NativeTab,
  NativeTabsProps,
  NativeWebViewElement,
  NativeWebViewMessageEvent,
  NativeWebViewProps,
  NativeWindowProps,
} from '@joinbud/native-types';
export { DomEvent, NotSupportedError } from './dom.ts';
export {
  NativeSplit,
  NativeTabs,
  NativeWebView,
  NativeWindow,
  type NativeWindowHandle,
  type NativeWindowOptions,
  openWindow,
  useWindow,
  useWindows,
} from './windows.ts';

/** Callbacks for a native React mount. */
export interface NativeMountOptions {
  /** Receives the complete host tree after each React commit.
   * @param commit - Snapshot with its revision number. */
  onCommit(commit: NativeCommit): void;
  /** Receives render errors, caught or uncaught, and recoverable errors reported by React.
   * @param error - The value React reported. */
  onError(error: unknown): void;
  /** Receives requests for the host, such as focusing an element or opening a link.
   * @param command - What the host should do. */
  onCommand?(command: NativeCommand): void;
}

/** A mounted React tree. Event IDs and revisions are local to this mount. */
export interface NativeMount {
  /** Reconcile a new React tree against the current tree. Throws after `unmount`.
   * @param element - Next root element. */
  update(element: ReactNode): void;
  /** Deliver a host event or layout report. Returns whether a handler ran. A click must carry
   * the latest revision; other events may name any revision not newer than the latest. Throws
   * for another protocol version.
   * @param event - Event with the target's ID and commit revision, or a layout report. */
  dispatch(event: NativeEvent | NativeLayout): Promise<boolean>;
  /** The mount's `document`, for code that reads the DOM. */
  readonly document: NativeDocument;
  /** Dispose the tree and release its event handlers. */
  unmount(): void;
}

/** Version number used on all host and worker messages. */
export const protocolVersion: NativeProtocolVersion = 2;

/** Widgets drawn by GPUI code written for JoinBud Native. */
export const widgetTags = Object.freeze([
  'native-surface',
  'native-split',
  'native-filter',
  'native-table',
  'native-timeline',
  'native-window',
  'native-webview',
  'native-tabs',
] as const);

/** HTML elements the host draws. Other lowercase tags render as plain containers. */
export const htmlTags = Object.freeze([
  // Containers and sections
  'div',
  'section',
  'main',
  'header',
  'footer',
  'nav',
  'article',
  'aside',
  'address',
  'figure',
  'figcaption',
  'blockquote',
  'pre',
  'details',
  'summary',
  'dialog',
  'fieldset',
  'legend',
  'search',
  'hgroup',
  'menu',
  // Text
  'p',
  'span',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'small',
  'mark',
  'code',
  'kbd',
  'samp',
  'var',
  'sub',
  'sup',
  'abbr',
  'cite',
  'q',
  'time',
  'del',
  'ins',
  'dfn',
  'bdi',
  'bdo',
  'data',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'a',
  'br',
  'hr',
  'wbr',
  'label',
  'output',
  'meter',
  'progress',
  // Lists and tables
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'table',
  'caption',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'colgroup',
  'col',
  // Forms
  'form',
  'button',
  'input',
  'textarea',
  'select',
  'option',
  'optgroup',
  'datalist',
  // Media
  'img',
  'picture',
  'source',
  'svg',
  'video',
  'audio',
  'canvas',
  'iframe',
] as const);

/** Native host tags admitted by name checks in tools: every HTML tag above and the widgets. */
export const hostTags: readonly NativeHostTag[] = Object.freeze([...htmlTags, ...widgetTags]);

const { ConcurrentRoot, DefaultEventPriority } = reconcilerConstants;
const noop = () => {};
const hostContext = {};
let priority = 0;
const portalType = Symbol.for('react.portal');

/** React handler names for each host event type. Capture handlers use the same name plus
 * `Capture`. A text field's `input` also runs `onChange`, as React DOM does. */
const handlerNames: Record<NativeEventType, readonly string[]> = {
  click: ['onClick'],
  dblclick: ['onDoubleClick'],
  mousedown: ['onMouseDown'],
  mouseup: ['onMouseUp'],
  mouseenter: ['onMouseEnter'],
  mouseleave: ['onMouseLeave'],
  input: ['onInput', 'onChange'],
  change: ['onChange'],
  keydown: ['onKeyDown'],
  keyup: ['onKeyUp'],
  focus: ['onFocus'],
  blur: ['onBlur'],
  submit: ['onSubmit'],
  scroll: ['onScroll'],
  close: ['onClose'],
  resize: ['onResize'],
  navigate: ['onNavigate'],
  load: ['onLoad'],
  message: ['onMessage'],
};
const eventOfHandler = new Map<string, NativeEventType>(
  Object.entries(handlerNames).flatMap(([type, names]) =>
    names.flatMap((name) => [
      [name, type as NativeEventType],
      [`${name}Capture`, type as NativeEventType],
    ]),
  ),
);
const nonBubbling = new Set<NativeEventType>([
  'mouseenter',
  'mouseleave',
  'scroll',
  'close',
  'resize',
  'navigate',
  'load',
  'message',
]);
/** Props the snapshot carries in dedicated fields. */
const snapshotFields = new Set([
  'children',
  'ref',
  'key',
  'className',
  'accessibilityLabel',
  'aria-label',
  'theme',
  'value',
  'placeholder',
  'columns',
  'rows',
  'selectedId',
  'steps',
  'dangerouslySetInnerHTML',
]);
const textFields = new Set(['input', 'textarea']);

function remove(parent: HostParent, child: HostNode) {
  const index = parent.children.indexOf(child);
  if (index !== -1) parent.children.splice(index, 1);
  if (child.parent === parent) child.parent = undefined;
}

function adopt(parent: HostParent, child: HostNode) {
  // Root and portal containers are not elements, so their children have no parent element.
  child.parent = 'tag' in parent ? (parent as HostElement) : undefined;
}

function append(parent: HostParent, child: HostNode) {
  remove(parent, child);
  parent.children.push(child);
  adopt(parent, child);
}

function insert(parent: HostParent, child: HostNode, before: HostNode) {
  if (child === before) return;
  remove(parent, child);
  const index = parent.children.indexOf(before);
  if (index === -1) throw new Error('React insertion anchor is missing');
  parent.children.splice(index, 0, child);
  adopt(parent, child);
}

function serialisable(value: unknown, depth = 0): boolean {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return true;
  if (depth > 2 || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.every((item) => serialisable(item, depth + 1));
  return Object.values(value as object).every((item) => serialisable(item, depth + 1));
}

function stripHtml(html: string) {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function listenedEvents(props: Record<string, unknown>): NativeEventType[] {
  const types = new Set<NativeEventType>();
  for (const [name, value] of Object.entries(props)) {
    const type = eventOfHandler.get(name);
    if (type && typeof value === 'function') types.add(type);
  }
  return [...types];
}

function commit(container: HostContainer) {
  function snapshot(node: HostNode): NativeHostNode | null {
    if (node.hidden) return null;
    if (isTextNode(node)) {
      return { id: node.id, tag: 'text', text: node.text, clickable: false, children: [] };
    }
    const props = node.props;
    const events = listenedEvents(props);
    const extra: Record<string, string | number | boolean | null | object> = {};
    for (const [name, value] of Object.entries(props)) {
      if (snapshotFields.has(name) || typeof value === 'function' || value === undefined) continue;
      if (serialisable(value)) extra[name] = value as string | number | boolean | null | object;
    }
    const html = (props.dangerouslySetInnerHTML as { __html?: unknown } | undefined)?.__html;
    const value =
      node.live?.value ??
      (props.value === undefined || props.value === null ? undefined : String(props.value));
    if (node.live?.checked !== undefined) extra.checked = node.live.checked;
    const children = node.children.map(snapshot).filter((child) => child !== null);
    if (typeof html === 'string') {
      children.push({
        id: -node.id,
        tag: 'text',
        text: stripHtml(html),
        clickable: false,
        children: [],
      });
    }
    return {
      id: node.id,
      tag: node.tag,
      className: props.className as string | undefined,
      clickable: (events.includes('click') || node.tag === 'native-table') && !props.disabled,
      accessibilityLabel: (props.accessibilityLabel ?? props['aria-label']) as string | undefined,
      theme: props.theme as NativeHostNode['theme'],
      value,
      placeholder: props.placeholder as string | undefined,
      columns: props.columns as NativeHostNode['columns'],
      // `rows` is table data on a native table and a line count on a textarea.
      rows: node.tag === 'native-table' ? (props.rows as NativeHostNode['rows']) : undefined,
      selectedId: props.selectedId as string | undefined,
      steps: props.steps as NativeHostNode['steps'],
      props:
        node.tag === 'textarea' && typeof props.rows === 'number'
          ? { ...extra, lines: props.rows }
          : extra,
      events,
      children,
    };
  }
  const children = container.children.map(snapshot).filter((child) => child !== null);
  // The worker mounts before importing the app, so its first, empty render is not news.
  if (container.revision === 0 && children.length === 0 && container.portals.size === 0) return;
  // Portals draw above the page, in the order they were opened.
  for (const portal of container.portals) {
    const layer = portal.children.map(snapshot).filter((child) => child !== null);
    if (layer.length)
      children.push({
        id: portal.id,
        tag: 'native-portal' as NativeHostTag,
        clickable: false,
        children: layer,
      });
  }
  container.onCommit({
    protocol: protocolVersion,
    kind: 'commit',
    revision: ++container.revision,
    children,
  });
}

function isText(value: unknown): value is string {
  return typeof value === 'string';
}

/** Reject malformed widget data here, where the error names the element, not in the host parser. */
function validateItems(tag: string, name: string, value: unknown) {
  if (!Array.isArray(value)) return;
  const valid =
    name === 'columns'
      ? value.every(isText)
      : name === 'rows'
        ? value.every(
            (row) => isText(row?.id) && Array.isArray(row.cells) && row.cells.every(isText),
          )
        : value.every(
            (step) =>
              isText(step?.label) && isText(step.detail) && typeof step.complete === 'boolean',
          );
  if (valid) return;
  const shape =
    name === 'columns'
      ? 'strings'
      : name === 'rows'
        ? '{ id: string, cells: string[] }'
        : '{ label: string, detail: string, complete: boolean }';
  throw new Error(`<${tag}> ${name} must be an array of ${shape}`);
}

/** Text nodes have no props. SVG's own `<text>` element is renamed so the two never meet. */
function isTextNode(node: HostNode): node is HostText {
  return node.props === undefined;
}

function checkTag(tag: string) {
  if (tag.startsWith('native-')) {
    if (!(widgetTags as readonly string[]).includes(tag))
      throw new Error(`Unsupported GPUI element <${tag}>`);
  } else if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(tag)) {
    throw new Error(`Unsupported GPUI element <${tag}>`);
  }
}

function validateProps(tag: string, props: Record<string, unknown>) {
  if (tag === 'native-table') {
    validateItems(tag, 'columns', props.columns);
    validateItems(tag, 'rows', props.rows);
  }
  if (tag === 'native-timeline') validateItems(tag, 'steps', props.steps);
  if (
    tag === 'native-tabs' &&
    !(Array.isArray(props.tabs) && props.tabs.every((tab) => isText(tab?.id) && isText(tab.title)))
  )
    throw new Error('<native-tabs> tabs must be an array of { id: string, title: string }');
  if (tag === 'native-webview' && !isText(props.src))
    throw new Error('<native-webview> src must be a string');
}

const renderer = createReconciler({
  isPrimaryRenderer: true,
  supportsMutation: true,
  supportsMicrotasks: true,
  supportsPersistence: false,
  supportsHydration: false,
  getRootHostContext: () => hostContext,
  getChildHostContext: () => hostContext,
  getPublicInstance: (node) => node.container.document.view(node),
  prepareForCommit: () => null,
  resetAfterCommit: (container) => commit('portal' in container ? container.container : container),
  createInstance(tag, props, root) {
    checkTag(tag);
    validateProps(tag, props);
    const container = 'portal' in root ? root.container : root;
    const id = container.nextId++;
    const hostTag = (tag === 'text' ? 'svg-text' : tag) as NativeHostTag;
    const node: HostElement = { id, tag: hostTag, props, children: [], container };
    container.nodes.set(id, node);
    return node;
  },
  createTextInstance(text, root) {
    const container = 'portal' in root ? root.container : root;
    const id = container.nextId++;
    const node: HostNode = { id, tag: 'text', text, children: [], container };
    container.nodes.set(id, node);
    return node;
  },
  finalizeInitialChildren: () => false,
  shouldSetTextContent: () => false,
  appendInitialChild: append,
  appendChild: append,
  appendChildToContainer: append,
  insertBefore: insert,
  insertInContainerBefore: insert,
  removeChild: remove,
  removeChildFromContainer: remove,
  clearContainer: (root) => {
    root.children.length = 0;
  },
  commitUpdate(node, tag, _previous, props) {
    validateProps(tag, props);
    node.props = props;
    // The committed value wins over what the user typed since the last commit.
    node.live = undefined;
  },
  commitTextUpdate(node, _previous, text) {
    node.text = text;
  },
  hideInstance: (node) => {
    node.hidden = true;
  },
  hideTextInstance: (node) => {
    node.hidden = true;
  },
  unhideInstance: (node) => {
    node.hidden = false;
  },
  unhideTextInstance: (node) => {
    node.hidden = false;
  },
  scheduleTimeout: setTimeout,
  cancelTimeout: clearTimeout,
  noTimeout: -1,
  scheduleMicrotask: queueMicrotask,
  setCurrentUpdatePriority: (value) => {
    priority = value;
  },
  getCurrentUpdatePriority: () => priority,
  resolveUpdatePriority: () => priority || DefaultEventPriority,
  resolveEventType: () => null,
  resolveEventTimeStamp: () => -1,
  trackSchedulerEvent: noop,
  shouldAttemptEagerTransition: () => false,
  maySuspendCommit: () => false,
  maySuspendCommitOnUpdate: () => false,
  maySuspendCommitInSyncRender: () => false,
  preparePortalMount: noop,
  detachDeletedInstance(node) {
    node.container.nodes.delete(node.id);
    node.container.document.forget(node.id);
  },
  NotPendingTransition: null,
  HostTransitionContext: createContext(null),
});

/** Containers of `createPortal` targets, one per target element and mount. */
const portals = new WeakMap<object, HostPortal>();

/** Render `children` above the page, as `react-dom`'s `createPortal` does in a browser.
 * @param children - What to render.
 * @param target - `document.body` or any element of the mount.
 * @param key - Optional React key.
 * @returns A React portal node. */
export function createPortal(children: ReactNode, target: unknown, key?: string | null): ReactNode {
  const owner =
    (target as { ownerDocument?: NativeDocument } | null)?.ownerDocument ??
    (target instanceof NativeDocument ? target : undefined);
  const container = owner && documentOwners.get(owner);
  if (!container) throw new Error('createPortal needs document.body or an element of this app');
  let portal = portals.get(target as object);
  if (!portal) {
    portal = { portal: true, id: -1_000_000 - container.nextId++, children: [], container };
    portals.set(target as object, portal);
    container.portals.add(portal);
  }
  return {
    $$typeof: portalType,
    key: key == null ? null : String(key),
    children,
    containerInfo: portal,
    implementation: null,
  } as unknown as ReactNode;
}

/** Run `callback` and apply the updates it schedules before returning, like `react-dom`'s.
 * @typeParam T - Return type of the callback.
 * @param callback - Work that updates state.
 * @returns What the callback returned. */
export function flushSync<T>(callback?: () => T): T | undefined {
  const result = callback?.();
  renderer.flushSyncWork();
  return result;
}

const documentOwners = new WeakMap<NativeDocument, HostContainer>();

function modifiers(event: {
  modifiers?: { shift?: boolean; ctrl?: boolean; alt?: boolean; meta?: boolean };
}) {
  const held = event.modifiers ?? {};
  return {
    shiftKey: Boolean(held.shift),
    ctrlKey: Boolean(held.ctrl),
    altKey: Boolean(held.alt),
    metaKey: Boolean(held.meta),
  };
}

function formOf(node: HostElement): HostElement | undefined {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.tag === 'form') return parent;
  }
}

/** Run React handlers and DOM listeners for `event` along the target's ancestors. */
function propagate(container: HostContainer, target: HostElement, event: DomEvent): boolean {
  const type = event.type as NativeEventType;
  const names =
    type === 'input' && !textFields.has(target.tag) ? ['onInput'] : (handlerNames[type] ?? []);
  const document = container.document;
  const path: HostElement[] = [];
  for (let node: HostElement | undefined = target; node; node = node.parent) path.push(node);
  event.target = document.view(target);
  let ran = false;
  const call = (node: HostElement, capture: boolean) => {
    const view = document.view(node) as NativeElement;
    event.currentTarget = view;
    for (const name of names) {
      const handler = node.props[capture ? `${name}Capture` : name];
      if (typeof handler === 'function' && !(node.props.disabled && type === 'click')) {
        ran = true;
        handler.call(view, event);
        if (event.immediateStopped) return;
      }
    }
    view.listeners.run(event, capture, view);
  };
  event.eventPhase = 1;
  for (const node of [...path].reverse()) {
    call(node, true);
    if (event.propagationStopped) return ran;
  }
  event.eventPhase = 2;
  const bubbling = event.bubbles && !nonBubbling.has(type);
  for (const node of bubbling ? path : [target]) {
    call(node, false);
    if (event.propagationStopped) return ran;
  }
  if (bubbling) {
    document.listeners.run(event, true, document);
    document.listeners.run(event, false, document);
  }
  return ran;
}

/** Default browser behaviour that React apps rely on. */
function defaultAction(container: HostContainer, target: HostElement, event: DomEvent) {
  if (event.defaultPrevented) return;
  const props = target.props;
  if (event.type === 'click' && target.tag === 'a' && typeof props.href === 'string') {
    const href = props.href;
    if (!href.startsWith('#') && !href.startsWith('javascript:'))
      container.onCommand?.({
        protocol: protocolVersion,
        kind: 'command',
        action: 'open-url',
        url: href,
      });
  }
  const form = formOf(target);
  const submits =
    (event.type === 'click' &&
      target.tag === 'button' &&
      (props.type === undefined || props.type === 'submit') &&
      !props.disabled) ||
    (event.type === 'keydown' &&
      event.key === 'Enter' &&
      target.tag === 'input' &&
      !['checkbox', 'radio', 'button', 'submit'].includes(String(props.type ?? 'text')));
  if (form && submits) propagate(container, form, new DomEvent('submit'));
}

/**
 * Mount a React tree and emit its committed native host snapshots. No window is involved: the
 * caller forwards each commit to a host and passes host events to `dispatch`.
 * @param element - Root element. Any HTML tag and the tags in {@link widgetTags} may be used.
 * @param options - Callbacks for commits, errors and host commands.
 * @returns The mounted tree.
 */
export function mount(element: ReactNode, options: NativeMountOptions): NativeMount {
  const { onCommit, onError, onCommand } = options;
  const container = {
    children: [],
    nodes: new Map(),
    portals: new Set(),
    nextId: 1,
    onCommit,
    onCommand,
    revision: 0,
  } as unknown as HostContainer;
  container.document = new NativeDocument(
    () => container.children,
    (command) => onCommand?.({ protocol: protocolVersion, kind: 'command', ...command }),
  );
  documentOwners.set(container.document, container);
  setDispatcher((source, event) => {
    const node = container.nodes.get(source.id);
    if (node && !isTextNode(node))
      renderer.discreteUpdates(() => {
        propagate(container, node, event);
        defaultAction(container, node, event);
      });
  });
  const root = renderer.createContainer(
    container,
    ConcurrentRoot,
    null,
    false,
    null,
    '',
    onError,
    onError,
    onError,
    noop,
  );
  let active = true;

  function update(next: ReactNode) {
    if (!active) throw new Error('Cannot update an unmounted JoinBud Native root');
    renderer.updateContainer(next, root, null, null);
  }
  const withWindows = (next: ReactNode) =>
    createElement(Fragment, null, next, createElement(OpenWindows));

  update(withWindows(element));
  return {
    update: (next) => update(withWindows(next)),
    document: container.document,
    async dispatch(event) {
      if (event?.protocol !== protocolVersion) {
        throw new Error(`Expected JoinBud Native protocol ${protocolVersion}`);
      }
      if (!active) return false;
      if (event.kind === 'layout') {
        container.document.layout(event);
        return false;
      }
      if (
        !Number.isSafeInteger(event.revision) ||
        event.revision < 1 ||
        event.revision > container.revision
      )
        return false;
      if (event.kind === 'click' && event.revision !== container.revision) return false;
      // A key pressed with nothing focused has no element: only `document` hears it.
      if (event.id === 0 && (event.kind === 'keydown' || event.kind === 'keyup')) {
        const key = new DomEvent(event.kind, {
          key: event.key,
          ...modifiers(event),
          target: container.document.body,
        });
        await renderer.discreteUpdates(() => {
          container.document.listeners.run(key, true, container.document);
          container.document.listeners.run(key, false, container.document);
        });
        return true;
      }
      const target = container.nodes.get(event.id);
      if (!target || isTextNode(target)) return false;
      const props = target.props;
      // Native widgets keep their own callback shapes.
      if (target.tag === 'native-table' && event.kind === 'select') {
        const onSelect = props.onSelect;
        const rows = props.rows as readonly { id: string }[] | undefined;
        if (typeof onSelect !== 'function' || !rows?.some((row) => row.id === event.rowId))
          return false;
        await renderer.discreteUpdates(() => onSelect(event.rowId));
        return true;
      }
      if (target.tag === 'native-filter' && event.kind === 'input') {
        const onInput = props.onInput;
        if (typeof onInput !== 'function' || typeof event.value !== 'string') return false;
        await renderer.discreteUpdates(() => onInput(event.value));
        return true;
      }
      if (target.tag === 'native-tabs' && event.kind !== 'click') {
        const tabId = event.kind === 'close' ? event.data : 'rowId' in event ? event.rowId : null;
        const handler =
          event.kind === 'select'
            ? props.onSelect
            : event.kind === 'close'
              ? props.onClose
              : event.kind === 'reorder'
                ? props.onReorder
                : undefined;
        const tabs = props.tabs as readonly { id: string }[];
        if (typeof handler !== 'function' || !tabs.some((tab) => tab.id === tabId)) return false;
        await renderer.discreteUpdates(() =>
          event.kind === 'reorder' ? handler(tabId, event.index) : handler(tabId),
        );
        return true;
      }
      if (target.tag === 'native-split' && event.kind === 'resize') {
        const onResize = props.onResize;
        const sizes = event.data;
        if (
          typeof onResize !== 'function' ||
          !Array.isArray(sizes) ||
          !sizes.every((size) => typeof size === 'number')
        )
          return false;
        await renderer.discreteUpdates(() => onResize(sizes));
        return true;
      }
      if (event.kind === 'select' || event.kind === 'reorder') return false;
      if (event.kind === 'click' && props.disabled) return false;
      if ('value' in event && typeof event.value === 'string')
        target.live = { ...target.live, value: event.value };
      if ('checked' in event && typeof event.checked === 'boolean') {
        target.live = { ...target.live, checked: event.checked };
        // Checking a radio button clears the others of its group.
        if (event.checked && target.tag === 'input' && props.type === 'radio' && props.name) {
          for (const other of container.nodes.values())
            if (
              other !== target &&
              other.tag === 'input' &&
              other.props.type === 'radio' &&
              other.props.name === props.name
            )
              other.live = { ...other.live, checked: false };
        }
      }
      if (event.kind === 'focus') container.document.activeId = target.id;
      if (event.kind === 'blur' && container.document.activeId === target.id)
        container.document.activeId = undefined;
      const { width, height, url, allowed, data } = event as NativeDomEvent;
      const domEvent = new DomEvent(event.kind, {
        key: 'key' in event ? event.key : undefined,
        ...modifiers(event as { modifiers?: Record<string, boolean> }),
        ...({ width, height, url, allowed, data } as object),
      });
      let ran = false;
      const before = container.revision;
      await renderer.discreteUpdates(() => {
        ran = propagate(container, target, domEvent);
        defaultAction(container, target, domEvent);
      });
      // An uncontrolled field changed but React had nothing to render: send the new state anyway,
      // so a checkbox shows its tick without an onChange handler.
      if ((event.kind === 'input' || event.kind === 'change') && container.revision === before)
        commit(container);
      return ran;
    },
    unmount() {
      if (!active) return;
      active = false;
      renderer.updateContainerSync(null, root, null, null);
      renderer.flushSyncWork();
    },
  };
}
