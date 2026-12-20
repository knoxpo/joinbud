import {
  type ComponentType,
  createContext,
  type ReactNode,
  useContext,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  createWorkspaceStore,
  type Tab,
  type TabGroup,
  type Workspace,
  type WorkspaceOptions,
  type WorkspaceState,
  type WorkspaceStore,
} from './index.ts';
import { kinds } from './registry.ts';

/**
 * Props that a registered tab component receives.
 * @typeParam Data - The type of `tab.data`.
 */
export interface TabProps<Data = unknown> {
  /** The tab to render. Read `tab.data` for its content. */
  tab: Tab<Data>;
  /** The group that shows the tab. */
  groupId: string;
}

/**
 * Choose the component that renders every tab of a kind. Register once at startup, before the
 * first render. Registering a kind again replaces its component.
 * @typeParam Data - The type of `tab.data` for this kind.
 * @param kind - The value of `Tab.kind`.
 * @param component - Renders one tab.
 * @returns A function that removes the registration.
 */
export function registerTabKind<Data>(
  kind: string,
  component: ComponentType<TabProps<Data>>,
): () => void {
  kinds.set(kind, component as ComponentType<TabProps<never>>);
  return () => {
    if (kinds.get(kind) === component) kinds.delete(kind);
  };
}

const Context = createContext<WorkspaceStore | null>(null);

/** Props of `WorkspaceProvider`: an existing store, or the options to create one. */
export type WorkspaceProviderProps = (
  | {
      /** A store created with `createWorkspaceStore`, for example to use it outside React too. */
      store: WorkspaceStore;
    }
  | ({
      /** Leave out to let the provider create a store from the other props on first render. */
      store?: undefined;
    } & WorkspaceOptions)
) & {
  /** The app. */
  children?: ReactNode;
};

/**
 * Make a workspace store available to `useWorkspace`, `useTabs`, `useActiveTab` and the default UI.
 * @param props - A store, or options to create one, and the app.
 */
export function WorkspaceProvider(props: WorkspaceProviderProps) {
  const [owned] = useState(() => props.store ?? createWorkspaceStore(props as WorkspaceOptions));
  return <Context value={props.store ?? owned}>{props.children}</Context>;
}

/** What `useWorkspace` returns. */
export interface WorkspaceView {
  /** The store, for operations such as `openTab` and `switchWorkspace`. */
  store: WorkspaceStore;
  /** The current state. The component re-renders when it changes. */
  state: WorkspaceState;
  /** The workspace on screen. */
  workspace: Workspace | undefined;
}

/** The nearest store and its current state. Throws outside a `WorkspaceProvider`. */
export function useWorkspace(): WorkspaceView {
  const store = useContext(Context);
  if (!store) throw new Error('useWorkspace must be used inside a WorkspaceProvider');
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  return { store, state, workspace: store.activeWorkspace() };
}

/**
 * A tab group and its tabs.
 * @param groupId - Defaults to the active group of the active workspace.
 */
export function useTabs(groupId?: string): {
  /** The group, or `undefined` when there is none. */
  group: TabGroup | undefined;
  /** Its tabs in display order. */
  tabs: Tab[];
  /** The active tab's ID. */
  activeId: string | null;
} {
  const { store, state } = useWorkspace();
  const group = groupId ? findGroup(state.workspaces, groupId) : store.activeGroup();
  return { group, tabs: group?.tabs ?? [], activeId: group?.activeId ?? null };
}

/** The focused tab of the active workspace. */
export function useActiveTab(): Tab | undefined {
  const { store } = useWorkspace();
  return store.activeTab();
}

function findGroup(workspaces: Workspace[], id: string): TabGroup | undefined {
  for (const ws of workspaces) {
    const stack = [ws.layout];
    while (stack.length) {
      const pane = stack.pop();
      if (!pane) break;
      if ('panes' in pane) stack.push(...pane.panes);
      else if (pane.id === id) return pane;
    }
    const nested = findGroup(ws.children, id);
    if (nested) return nested;
  }
  return undefined;
}
