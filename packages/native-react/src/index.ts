import type {
  NativeCommit,
  NativeEvent,
  NativeHostNode,
  NativeHostTag,
  NativeProtocolVersion,
} from '@joinbud/native-types';
import { createContext, type ReactNode } from 'react';
import createReconciler, {
  type EventHandler,
  type HostContainer,
  type HostNode,
  type HostParent,
  type HostProps,
} from 'react-reconciler';
import reconcilerConstants from 'react-reconciler/constants.js';

/** Callbacks for a native React mount. */
export interface NativeMountOptions {
  /** Receives the complete host tree after each React commit.
   * @param commit - Snapshot with its revision number. */
  onCommit(commit: NativeCommit): void;
  /** Receives render errors, caught or uncaught, and recoverable errors reported by React.
   * @param error - The value React reported. */
  onError(error: unknown): void;
}

/** A mounted React tree. Event IDs and revisions are local to this mount. */
export interface NativeMount {
  /** Reconcile a new React tree against the current tree. Throws after `unmount`.
   * @param element - Next root element. */
  update(element: ReactNode): void;
  /** Deliver an event from the current commit. Return false for an obsolete or missing target.
   * A click must carry the latest revision. Throws for another protocol version.
   * @param event - Click, input or selection with the target's ID and commit revision. */
  dispatch(event: NativeEvent): Promise<boolean>;
  /** Dispose the tree and release its event handlers. */
  unmount(): void;
}

/** Version number used on all host and worker messages. */
export const protocolVersion: NativeProtocolVersion = 1;
/** Native host tags admitted by the renderer. */
export const hostTags: readonly NativeHostTag[] = Object.freeze([
  'div',
  'span',
  'p',
  'strong',
  'button',
  'native-surface',
  'native-split',
  'native-filter',
  'native-table',
  'native-timeline',
]);

const { ConcurrentRoot, DefaultEventPriority } = reconcilerConstants;
const noop = () => {};
const hostContext = {};
let priority = 0;

function remove(parent: HostParent, child: HostNode) {
  const index = parent.children.indexOf(child);
  if (index !== -1) parent.children.splice(index, 1);
}

function append(parent: HostParent, child: HostNode) {
  remove(parent, child);
  parent.children.push(child);
}

function insert(parent: HostParent, child: HostNode, before: HostNode) {
  if (child === before) return;
  remove(parent, child);
  const index = parent.children.indexOf(before);
  if (index === -1) throw new Error('React insertion anchor is missing');
  parent.children.splice(index, 0, child);
}

function commit(container: HostContainer) {
  const handlers = new Map<number, EventHandler>();
  function snapshot(node: HostNode): NativeHostNode | null {
    if (node.hidden) return null;
    const props = node.tag === 'text' ? undefined : node.props;
    const click = node.tag === 'button' && !props?.disabled ? props?.onClick : undefined;
    const input = node.tag === 'native-filter' ? props?.onInput : undefined;
    const select = node.tag === 'native-table' ? props?.onSelect : undefined;
    if (click) {
      handlers.set(node.id, {
        kind: 'click',
        accepts: (event) => event.kind === 'click',
        dispatch: click,
      });
    }
    if (input) {
      handlers.set(node.id, {
        kind: 'input',
        accepts: (event) => event.kind === 'input' && typeof event.value === 'string',
        dispatch: (event) => (event.kind === 'input' ? input(event.value) : undefined),
      });
    }
    if (select) {
      handlers.set(node.id, {
        kind: 'select',
        accepts: (event) =>
          event.kind === 'select' && Boolean(props?.rows?.some((row) => row.id === event.rowId)),
        dispatch: (event) => (event.kind === 'select' ? select(event.rowId) : undefined),
      });
    }
    return {
      id: node.id,
      tag: node.tag,
      text: node.tag === 'text' ? node.text : undefined,
      className: props?.className,
      clickable: Boolean(click),
      accessibilityLabel: props?.accessibilityLabel,
      theme: props?.theme,
      value: props?.value,
      placeholder: props?.placeholder,
      columns: props?.columns,
      rows: props?.rows,
      selectedId: props?.selectedId,
      steps: props?.steps,
      children: node.children.map(snapshot).filter((child) => child !== null),
    };
  }
  const children = container.children.map(snapshot).filter((child) => child !== null);
  container.handlers = handlers;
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

function validateProps(tag: string, props: Record<string, unknown>): asserts props is HostProps {
  for (const [name, value] of Object.entries(props)) {
    if (name === 'children' || name === 'ref') continue;
    if (name === 'columns' || name === 'rows' || name === 'steps') validateItems(tag, name, value);
    if (
      (name === 'className' || name === 'accessibilityLabel') &&
      (value === undefined || typeof value === 'string')
    )
      continue;
    if (tag === 'native-surface' && name === 'theme' && (value === 'light' || value === 'dark'))
      continue;
    if (
      tag === 'native-filter' &&
      (((name === 'value' || name === 'placeholder') &&
        (value === undefined || typeof value === 'string')) ||
        (name === 'onInput' && typeof value === 'function'))
    )
      continue;
    if (
      tag === 'native-table' &&
      (((name === 'columns' || name === 'rows') && Array.isArray(value)) ||
        (name === 'selectedId' && (value === undefined || typeof value === 'string')) ||
        (name === 'onSelect' && typeof value === 'function'))
    )
      continue;
    if (tag === 'native-timeline' && name === 'steps' && Array.isArray(value)) continue;
    if (
      tag === 'button' &&
      ((name === 'onClick' && (value === undefined || typeof value === 'function')) ||
        (name === 'disabled' && (value === undefined || typeof value === 'boolean')) ||
        (name === 'type' && (value === undefined || value === 'button')))
    ) {
      continue;
    }
    throw new Error(`Unsupported GPUI prop ${name} on <${tag}>`);
  }
}

const renderer = createReconciler({
  isPrimaryRenderer: true,
  supportsMutation: true,
  supportsMicrotasks: true,
  supportsPersistence: false,
  supportsHydration: false,
  getRootHostContext: () => hostContext,
  getChildHostContext: () => hostContext,
  getPublicInstance: (node) => node.ref,
  prepareForCommit: () => null,
  resetAfterCommit: commit,
  createInstance(tag, props, container) {
    const hostTag = hostTags.find((name) => name === tag);
    if (!hostTag) throw new Error(`Unsupported GPUI element <${tag}>`);
    validateProps(hostTag, props);
    const id = container.nextId++;
    return { id, tag: hostTag, props, children: [], ref: Object.freeze({ id, tag: hostTag }) };
  },
  createTextInstance(text, container) {
    const id = container.nextId++;
    return { id, tag: 'text', text, children: [], ref: Object.freeze({ id, tag: 'text' }) };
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
  preparePortalMount: () => {
    throw new Error('GPUI portals are unsupported');
  },
  detachDeletedInstance: noop,
  NotPendingTransition: null,
  HostTransitionContext: createContext(null),
});

/**
 * Mount a React tree and emit its committed native host snapshots. No window is involved: the
 * caller forwards each commit to a host and passes host events to `dispatch`.
 * @param element - Root element. It may use the tags in {@link hostTags} only.
 * @param options - Callbacks for commits and errors.
 * @returns The mounted tree.
 */
export function mount(element: ReactNode, options: NativeMountOptions): NativeMount {
  const { onCommit, onError } = options;
  const container: HostContainer = {
    children: [],
    handlers: new Map(),
    nextId: 1,
    onCommit,
    revision: 0,
  };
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

  update(element);
  return {
    update,
    async dispatch(event) {
      if (event?.protocol !== protocolVersion) {
        throw new Error(`Expected JoinBud Native protocol ${protocolVersion}`);
      }
      if (
        !active ||
        !Number.isSafeInteger(event.revision) ||
        event.revision < 1 ||
        event.revision > container.revision
      )
        return false;
      const handler = container.handlers.get(event.id);
      if (
        !handler?.accepts(event) ||
        (handler.kind === 'click' && event.revision !== container.revision)
      )
        return false;
      await renderer.discreteUpdates(() => handler.dispatch(event));
      return true;
    },
    unmount() {
      if (!active) return;
      active = false;
      container.handlers.clear();
      renderer.updateContainerSync(null, root, null, null);
      renderer.flushSyncWork();
    },
  };
}
