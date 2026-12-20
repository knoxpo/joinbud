import type {
  NativeSplitProps,
  NativeTabsProps,
  NativeWebViewProps,
  NativeWindowProps,
} from '@joinbud/native-types';
import {
  createContext,
  createElement,
  createRef,
  type ReactNode,
  useContext,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';

/** Options of a window opened with {@link openWindow}: every `<native-window>` prop except
 * `children` and `onClose`. */
export type NativeWindowOptions = Omit<NativeWindowProps, 'children' | 'onClose' | 'ref'>;

/** A window opened with {@link openWindow}, or the window returned by {@link useWindow}. */
export interface NativeWindowHandle {
  /** Identity of the window while it is open. */
  readonly id: string;
  /** Bring the window to the front. */
  focus(): void;
  /** Close the window. For a `<NativeWindow>` this runs its `onClose`. */
  close(): void;
  /** Change the title bar text. Does nothing for a `<NativeWindow>`: set its `title` prop.
   * @param title - New title. */
  setTitle(title: string): void;
  /** Settles when the window has closed. */
  readonly closed: Promise<void>;
}

interface Entry {
  readonly handle: NativeWindowHandle;
  readonly element: ReactNode;
  readonly options: NativeWindowOptions;
  readonly ref: { current: { focus(): void } | null };
}

let entries: readonly Entry[] = [];
let handles: readonly NativeWindowHandle[] = [];
let nextWindow = 1;
const listeners = new Set<() => void>();

function publish(next: readonly Entry[]) {
  entries = next;
  handles = next.map((entry) => entry.handle);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const WindowContext = createContext<NativeWindowHandle | null>(null);

/**
 * Open `element` in a new OS window. The window shares the app's state: render it from the same
 * stores and contexts as the main window. It closes when the user closes it or you call `close`.
 * @param element - What to render in the window.
 * @param options - Title, size and other window settings.
 * @returns A handle to focus, retitle or close the window.
 */
export function openWindow(element: ReactNode, options: NativeWindowOptions = {}) {
  const id = `window-${nextWindow++}`;
  let settle = () => {};
  const closed = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const ref: Entry['ref'] = createRef();
  const handle: NativeWindowHandle = {
    id,
    closed,
    focus: () => ref.current?.focus(),
    close() {
      if (!entries.some((entry) => entry.handle === handle)) return;
      publish(entries.filter((entry) => entry.handle !== handle));
      settle();
    },
    setTitle(title) {
      publish(
        entries.map((entry) =>
          entry.handle === handle ? { ...entry, options: { ...entry.options, title } } : entry,
        ),
      );
    },
  };
  publish([...entries, { handle, element, options, ref }]);
  return handle;
}

/** The windows opened with {@link openWindow} that are still open, oldest first. */
export function useWindows(): readonly NativeWindowHandle[] {
  return useSyncExternalStore(subscribe, () => handles);
}

/** The window this component renders in, or `null` in the main window. */
export function useWindow(): NativeWindowHandle | null {
  return useContext(WindowContext);
}

/**
 * Render `children` in a separate OS window while this component is mounted. Closing the window
 * runs `onClose`; stop rendering the component to close it. Without `onClose` the window closes
 * itself and does not reopen until the component mounts again.
 * @param props - Window settings, event handlers and the window's content.
 * @returns The window element.
 */
export function NativeWindow(props: NativeWindowProps) {
  const element = useRef<{ focus(): void } | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const handle = useMemo<NativeWindowHandle>(
    () => ({
      id: `native-window-${nextWindow++}`,
      closed: new Promise(() => {}),
      focus: () => element.current?.focus(),
      close: () => latest.current.onClose?.(),
      setTitle() {},
    }),
    [],
  );
  return createElement(
    'native-window',
    { ...props, ref: element },
    createElement(WindowContext.Provider, { value: handle }, props.children),
  );
}

/** Renders the windows opened with {@link openWindow}. Every native mount includes it. */
export function OpenWindows() {
  useSyncExternalStore(subscribe, () => handles);
  return entries.map((entry) =>
    createElement(
      'native-window',
      { ...entry.options, key: entry.handle.id, ref: entry.ref, onClose: entry.handle.close },
      createElement(WindowContext.Provider, { value: entry.handle }, entry.element),
    ),
  );
}

/**
 * `<native-webview>` as a component, for files whose JSX is typed by React DOM.
 * @typeParam Incoming - Shape of the messages the page sends.
 * @typeParam Outgoing - Shape of the messages the app sends.
 * @param props - The web view's props.
 * @returns The web view element.
 */
export function NativeWebView<Incoming = unknown, Outgoing = unknown>(
  props: NativeWebViewProps<Incoming, Outgoing>,
) {
  return createElement('native-webview', props);
}

/**
 * `<native-tabs>` as a component, for files whose JSX is typed by React DOM.
 * @param props - The tab strip's props.
 * @returns The tab strip element.
 */
export function NativeTabs(props: NativeTabsProps) {
  return createElement('native-tabs', props);
}

/**
 * `<native-split>` as a component, for files whose JSX is typed by React DOM.
 * @param props - The split's props and its panes.
 * @returns The split element.
 */
export function NativeSplit(props: NativeSplitProps) {
  return createElement('native-split', props);
}
