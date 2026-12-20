/**
 * One open document, chat or view inside a tab group.
 * @typeParam Data - The type of `data`.
 */
export interface Tab<Data = unknown> {
  /** Unique across the whole store. Opening a tab with an existing ID focuses that tab instead. */
  id: string;
  /** Label shown on the tab. */
  title: string;
  /** Selects the component registered with `registerTabKind` for this tab. */
  kind: string;
  /** App data for the tab's component. Keep it JSON-serializable so the tab can be persisted. */
  data: Data;
  /** Unsaved changes. The default tab bar shows a dot instead of the close button. */
  dirty?: boolean;
  /** Pinned tabs stay before unpinned ones and have no close button in the default tab bar. */
  pinned?: boolean;
}

/** A pane holding a row of tabs, one of them active. */
export interface TabGroup {
  /** Unique across the whole store. */
  id: string;
  /** Tabs in display order: pinned tabs first. */
  tabs: Tab[];
  /** The tab whose content shows, or `null` when the group is empty. */
  activeId: string | null;
}

/** Panes laid out side by side (`row`) or stacked (`column`). */
export interface Split {
  /** Unique across the whole store. */
  id: string;
  /** `row` puts panes left to right; `column` puts them top to bottom. */
  direction: 'row' | 'column';
  /** Fraction of the space each pane takes, in pane order. They add up to 1. */
  sizes: number[];
  /** Two or more child panes, each a tab group or a nested split. */
  panes: Pane[];
}

/** A node of a workspace layout. */
export type Pane = Split | TabGroup;

/**
 * A project, organisation, channel or any other context with its own layout of panes and tabs.
 * Workspaces nest to any depth through `children`.
 */
export interface Workspace {
  /** Unique across the whole store. */
  id: string;
  /** Name shown in the switcher. */
  title: string;
  /** Short text or emoji shown in the switcher. Defaults to the title's first letter. */
  icon?: string;
  /** Nested workspaces, such as the channels of an organisation. */
  children: Workspace[];
  /** The panes and tabs of this workspace. */
  layout: Pane;
  /** The tab group that receives new tabs and keyboard commands. Defaults to the first group. */
  activeGroupId?: string;
  /** The child that was active last, reopened when the workspace is switched to again. */
  activeChildId?: string;
}

/** A tab and where it is, as recorded by back and forward history. */
export interface WorkspaceLocation {
  /** The workspace that holds the tab. */
  workspaceId: string;
  /** The tab group that holds the tab. */
  groupId: string;
  /** The focused tab, or `null` for an empty group. */
  tabId: string | null;
}

/** Everything a store holds. Treat it as immutable: every change produces a new object. */
export interface WorkspaceState {
  /** Top-level workspaces in switcher order. */
  workspaces: Workspace[];
  /** The workspace on screen, at any depth, or `null` when there is none. */
  activeId: string | null;
  /** Earlier locations, most recent last. */
  back: WorkspaceLocation[];
  /** Locations left by going back, most recent last. */
  forward: WorkspaceLocation[];
}

/** Where the store keeps workspaces between runs. `localStorage` fits as is. */
export interface WorkspaceStorage {
  /**
   * Read a stored value.
   * @param key - Storage key.
   */
  getItem(key: string): string | null;
  /**
   * Write a value.
   * @param key - Storage key.
   * @param value - JSON text.
   */
  setItem(key: string, value: string): void;
  /**
   * Delete a value.
   * @param key - Storage key.
   */
  removeItem(key: string): void;
}

/**
 * What `openTab` needs: a tab without an ID gets a generated one, and data defaults to `null`.
 * @typeParam Data - The type of `data`.
 */
export type TabInput<Data = unknown> = Omit<Tab<Data>, 'id' | 'data'> & {
  /** Reuse this ID to focus an already open tab instead of opening a second one. */
  id?: string;
  /** App data for the tab's component. */
  data?: Data;
};

/** Commands that the keyboard map can run. `tab1` to `tab8` select by position; `tab9` selects the last tab. */
export type WorkspaceCommand =
  | 'newTab'
  | 'closeTab'
  | 'nextTab'
  | 'previousTab'
  | `tab${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;

/** The key fields `handleKey` reads; DOM, React and JoinBud Native keyboard events all have them. */
export interface KeyInput {
  /** The key value, such as `t`, `Tab` or `1`. */
  key: string;
  /** Command key on macOS. */
  metaKey?: boolean;
  /** Control key. */
  ctrlKey?: boolean;
  /** Shift key. */
  shiftKey?: boolean;
  /** Option or Alt key. */
  altKey?: boolean;
}

/**
 * The default keyboard map. `Mod` is Command or Control, so each shortcut works on every platform.
 * `Mod+Tab` is listed for completeness, but macOS keeps Command+Tab, so use Control+Tab there.
 */
export const shortcuts: Readonly<Record<string, WorkspaceCommand>> = {
  'Mod+T': 'newTab',
  'Mod+W': 'closeTab',
  'Mod+Tab': 'nextTab',
  'Mod+Shift+Tab': 'previousTab',
  'Mod+1': 'tab1',
  'Mod+2': 'tab2',
  'Mod+3': 'tab3',
  'Mod+4': 'tab4',
  'Mod+5': 'tab5',
  'Mod+6': 'tab6',
  'Mod+7': 'tab7',
  'Mod+8': 'tab8',
  'Mod+9': 'tab9',
};

/** Options of `createWorkspaceStore`. */
export interface WorkspaceOptions {
  /** Top-level workspaces to start with. Stored copies with the same ID replace them. */
  workspaces: Workspace[];
  /** The workspace to show first. Defaults to the stored one, then the first workspace. */
  activeId?: string;
  /** Where to persist each top-level workspace. Defaults to `localStorage` when present; `null` turns persistence off. */
  storage?: WorkspaceStorage | null;
  /** Prefix of the storage keys. Defaults to `joinbud.workspace`. */
  storageKey?: string;
  /** Replaces the default keyboard map. */
  keymap?: Readonly<Record<string, WorkspaceCommand>>;
  /**
   * Builds the tab that `Mod+T` opens. Without it, `Mod+T` does nothing.
   * @param workspace - The active workspace.
   */
  newTab?: (workspace: Workspace) => TabInput;
}

/** Where `openTab` puts a tab. */
export interface OpenTabOptions {
  /** Target group. Defaults to the active group of the active workspace. */
  groupId?: string;
  /** Open without focusing it. */
  background?: boolean;
}

/** Where a workspace goes in the tree. */
export interface AddWorkspaceOptions {
  /** Parent workspace. Omit to add a top-level workspace. */
  parentId?: string;
  /** Position among its siblings. Defaults to the end. */
  index?: number;
}

/** A workspace model: the state, operations on it and change notifications. */
export interface WorkspaceStore {
  /** The current state. */
  getState(): WorkspaceState;
  /**
   * Call a listener after every change.
   * @param listener - Called with no arguments.
   * @returns A function that removes the listener.
   */
  subscribe(listener: () => void): () => void;
  /** The workspace on screen. */
  activeWorkspace(): Workspace | undefined;
  /**
   * Find a workspace at any depth.
   * @param id - Workspace ID.
   */
  findWorkspace(id: string): Workspace | undefined;
  /**
   * The group that receives new tabs in a workspace.
   * @param workspaceId - Defaults to the active workspace.
   */
  activeGroup(workspaceId?: string): TabGroup | undefined;
  /** The focused tab of the active workspace. */
  activeTab(): Tab | undefined;
  /**
   * Open a tab after the active one, or focus it if a tab with its ID is already open anywhere.
   * @param tab - The tab to open.
   * @param options - Target group and focus.
   * @returns The tab's ID.
   */
  openTab(tab: TabInput, options?: OpenTabOptions): string;
  /**
   * Focus a tab, switching to its workspace and group.
   * @param tabId - Tab ID.
   */
  focusTab(tabId: string): void;
  /**
   * Close a tab. Its right neighbour takes focus, then its left one. An empty group closes
   * unless it is the workspace's last.
   * @param tabId - Defaults to the active tab.
   */
  closeTab(tabId?: string): void;
  /**
   * Change a tab's title, data or dirty flag.
   * @param tabId - Tab ID.
   * @param patch - Fields to replace.
   */
  updateTab(tabId: string, patch: Partial<Omit<Tab, 'id' | 'pinned'>>): void;
  /**
   * Reorder a tab or move it to another group, in any workspace. Pinned and unpinned tabs
   * stay apart: the index is clamped to the tab's section.
   * @param tabId - Tab ID.
   * @param target - Destination group (defaults to the tab's own) and index in it (defaults to the end).
   */
  moveTab(tabId: string, target: { groupId?: string; index?: number }): void;
  /**
   * Pin or unpin a tab. It moves to the end of the pinned tabs, or to the start of the unpinned ones.
   * @param tabId - Tab ID.
   * @param pinned - Defaults to `true`.
   */
  pinTab(tabId: string, pinned?: boolean): void;
  /**
   * Split a group in two and focus the new group.
   * @param groupId - Group to split. Defaults to the active group.
   * @param direction - `row` adds the new group to the right; `column` adds it below.
   * @param tabId - A tab to move into the new group. Without it the new group starts empty.
   * @returns The new group's ID.
   */
  splitPane(groupId?: string, direction?: Split['direction'], tabId?: string): string;
  /**
   * Close a group with its tabs. The last group of a workspace is emptied instead.
   * @param groupId - Defaults to the active group.
   */
  closePane(groupId?: string): void;
  /**
   * Make a group the active one, switching to its workspace.
   * @param groupId - Group ID.
   */
  focusPane(groupId: string): void;
  /**
   * Set the sizes of a split's panes. They are normalised to add up to 1.
   * @param splitId - Split ID.
   * @param sizes - One positive number per pane.
   */
  resizeSplit(splitId: string, sizes: number[]): void;
  /**
   * Add a workspace.
   * @param workspace - The workspace with its children and layout.
   * @param options - Parent and position.
   */
  addWorkspace(workspace: Workspace, options?: AddWorkspaceOptions): void;
  /**
   * Remove a workspace with its children and their stored copies.
   * @param id - Workspace ID.
   */
  removeWorkspace(id: string): void;
  /**
   * Show a workspace. A workspace with children reopens the child that was active in it last,
   * unless `exact` is set.
   * @param id - Workspace ID.
   * @param exact - Show this workspace's own layout even when it has an active child.
   */
  switchWorkspace(id: string, exact?: boolean): void;
  /**
   * Rename a workspace.
   * @param id - Workspace ID.
   * @param title - New title.
   */
  renameWorkspace(id: string, title: string): void;
  /** Go to the previous location in history, skipping ones whose tab or group is gone. */
  goBack(): void;
  /** Go to the next location in history. */
  goForward(): void;
  /**
   * Run a keyboard command on the active group.
   * @param command - Command name.
   */
  run(command: WorkspaceCommand): void;
  /**
   * Run the command bound to a key press.
   * @param event - A keyboard event or its key fields.
   * @returns Whether a command ran; call `preventDefault()` when it did.
   */
  handleKey(event: KeyInput): boolean;
}

const isSplit = (pane: Pane): pane is Split => 'panes' in pane;

/** Every node of a layout, parents first. */
function nodesOf(pane: Pane): Pane[] {
  return isSplit(pane) ? [pane, ...pane.panes.flatMap(nodesOf)] : [pane];
}
const groupsOf = (pane: Pane) => nodesOf(pane).filter((node): node is TabGroup => !isSplit(node));

function mapPanes(pane: Pane, fn: (pane: Pane) => Pane | null): Pane | null {
  if (isSplit(pane)) {
    const panes: Pane[] = [];
    const sizes: number[] = [];
    pane.panes.forEach((child, i) => {
      const next = mapPanes(child, fn);
      if (next) {
        panes.push(next);
        sizes.push(pane.sizes[i] ?? 1 / pane.panes.length);
      }
    });
    if (panes.length === 0) return null;
    // A split left with one pane collapses into it.
    if (panes.length === 1) return panes[0];
    const changed =
      panes.length !== pane.panes.length || panes.some((child, i) => child !== pane.panes[i]);
    return fn(changed ? { ...pane, panes, sizes: normalise(sizes) } : pane);
  }
  return fn(pane);
}

function normalise(sizes: number[]) {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  return sizes.map((size) => (total > 0 ? size / total : 1 / sizes.length));
}

function flatten(workspaces: Workspace[]): Workspace[] {
  return workspaces.flatMap((ws) => [ws, ...flatten(ws.children)]);
}

/** IDs from the root to the workspace, or `undefined` when it does not exist. */
function pathTo(workspaces: Workspace[], id: string): Workspace[] | undefined {
  for (const ws of workspaces) {
    if (ws.id === id) return [ws];
    const below = pathTo(ws.children, id);
    if (below) return [ws, ...below];
  }
  return undefined;
}

function mapWorkspaces(
  workspaces: Workspace[],
  fn: (ws: Workspace) => Workspace | null,
): Workspace[] {
  let changed = false;
  const next: Workspace[] = [];
  for (const ws of workspaces) {
    const children = mapWorkspaces(ws.children, fn);
    const mapped = fn(children === ws.children ? ws : { ...ws, children });
    if (mapped !== ws) changed = true;
    if (mapped) next.push(mapped);
  }
  return changed ? next : workspaces;
}

const newId = () => globalThis.crypto.randomUUID();
const commandKey = (event: KeyInput) => {
  const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  return [
    (event.metaKey || event.ctrlKey) && 'Mod',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
    key,
  ]
    .filter(Boolean)
    .join('+');
};

function defaultStorage(): WorkspaceStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    // Some browsers throw on access when storage is disabled.
    return null;
  }
}

/**
 * Create a workspace model. Every top-level workspace is saved to storage under its own key
 * after each change, and restored by ID on the next start.
 * @param options - Initial workspaces, storage and keyboard map.
 */
export function createWorkspaceStore(options: WorkspaceOptions): WorkspaceStore {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const prefix = options.storageKey ?? 'joinbud.workspace';
  const keymap = options.keymap ?? shortcuts;
  const listeners = new Set<() => void>();

  const read = <T>(key: string): T | undefined => {
    try {
      const text = storage?.getItem(key);
      return text ? (JSON.parse(text) as T) : undefined;
    } catch {
      return undefined; // ponytail: unreadable or corrupt entries fall back to the initial value
    }
  };
  const index = read<{ order: string[]; activeId: string | null }>(prefix);
  const initial = new Map(options.workspaces.map((ws) => [ws.id, ws]));
  const ids = [...new Set([...(index?.order ?? []), ...initial.keys()])];
  const workspaces = ids
    .map((id) => read<Workspace>(`${prefix}/${id}`) ?? initial.get(id))
    .filter((ws): ws is Workspace => ws !== undefined);
  const startId = options.activeId ?? index?.activeId ?? workspaces[0]?.id ?? null;

  let state: WorkspaceState = { workspaces, activeId: null, back: [], forward: [] };
  if (startId && pathTo(workspaces, startId)) state = { ...state, activeId: startId };

  const save = (prev: WorkspaceState) => {
    if (!storage) return;
    const before = new Map(prev.workspaces.map((ws) => [ws.id, ws]));
    for (const ws of state.workspaces) {
      if (before.get(ws.id) !== ws) storage.setItem(`${prefix}/${ws.id}`, JSON.stringify(ws));
      before.delete(ws.id);
    }
    for (const id of before.keys()) storage.removeItem(`${prefix}/${id}`);
    storage.setItem(
      prefix,
      JSON.stringify({ order: state.workspaces.map((ws) => ws.id), activeId: state.activeId }),
    );
  };
  const commit = (next: WorkspaceState) => {
    if (next === state) return;
    const prev = state;
    state = next;
    save(prev);
    for (const listener of listeners) listener();
  };

  const findIn = (s: WorkspaceState, id: string) =>
    flatten(s.workspaces).find((ws) => ws.id === id);
  const find = (id: string) => findIn(state, id);
  const groupIn = (ws: Workspace) => {
    const groups = groupsOf(ws.layout);
    return groups.find((g) => g.id === ws.activeGroupId) ?? groups[0];
  };
  const locateGroupIn = (s: WorkspaceState, groupId: string) => {
    for (const ws of flatten(s.workspaces)) {
      const group = groupsOf(ws.layout).find((g) => g.id === groupId);
      if (group) return { ws, group };
    }
    return undefined;
  };
  const locateTabIn = (s: WorkspaceState, tabId: string) => {
    for (const ws of flatten(s.workspaces)) {
      for (const group of groupsOf(ws.layout)) {
        const index = group.tabs.findIndex((t) => t.id === tabId);
        if (index >= 0) return { ws, group, index, tab: group.tabs[index] };
      }
    }
    return undefined;
  };
  const locateGroup = (groupId: string) => locateGroupIn(state, groupId);
  const locateTab = (tabId: string) => locateTabIn(state, tabId);
  const here = (s = state): WorkspaceLocation | undefined => {
    const ws = s.activeId ? findIn(s, s.activeId) : undefined;
    const group = ws && groupIn(ws);
    return ws && group
      ? { workspaceId: ws.id, groupId: group.id, tabId: group.activeId }
      : undefined;
  };

  /** Apply a change to one workspace. */
  const updateWorkspace = (
    s: WorkspaceState,
    id: string,
    fn: (ws: Workspace) => Workspace | null,
  ): WorkspaceState => {
    const workspaces = mapWorkspaces(s.workspaces, (ws) => (ws.id === id ? fn(ws) : ws));
    return workspaces === s.workspaces ? s : { ...s, workspaces };
  };
  /** Apply a change to one group; a `null` result removes the group. */
  const updateGroup = (
    s: WorkspaceState,
    wsId: string,
    groupId: string,
    fn: (group: TabGroup) => TabGroup | null,
  ) =>
    updateWorkspace(s, wsId, (ws) => {
      const layout =
        mapPanes(ws.layout, (pane) => (!isSplit(pane) && pane.id === groupId ? fn(pane) : pane)) ??
        ws.layout; // ponytail: removing the only group is prevented by callers
      return layout === ws.layout ? ws : { ...ws, layout };
    });
  /** Make a location current: workspace, its ancestors' remembered child, group and tab. */
  const activate = (
    s: WorkspaceState,
    wsId: string,
    groupId?: string,
    tabId?: string | null,
  ): WorkspaceState => {
    const path = pathTo(s.workspaces, wsId);
    if (!path) return s;
    const childOf = new Map(path.slice(1).map((ws, i) => [path[i].id, ws.id]));
    let next: WorkspaceState = {
      ...s,
      activeId: wsId,
      workspaces: mapWorkspaces(s.workspaces, (ws) => {
        const child = childOf.get(ws.id);
        if (child !== undefined && ws.activeChildId !== child)
          return { ...ws, activeChildId: child };
        if (ws.id === wsId && groupId && ws.activeGroupId !== groupId)
          return { ...ws, activeGroupId: groupId };
        return ws;
      }),
    };
    if (groupId && tabId !== undefined)
      next = updateGroup(next, wsId, groupId, (g) =>
        g.activeId === tabId ? g : { ...g, activeId: tabId },
      );
    return next;
  };
  /** Commit a focus change and record the location left behind. */
  const navigate = (next: WorkspaceState) => {
    const from = here();
    const to = here(next);
    const moved = from && to && JSON.stringify(from) !== JSON.stringify(to);
    commit(moved ? { ...next, back: [...next.back, from].slice(-100), forward: [] } : next);
  };

  const removeTab = (s: WorkspaceState, tabId: string, keepGroup: boolean): WorkspaceState => {
    const found = locateTabIn(s, tabId);
    if (!found) return s;
    const { ws, group, index } = found;
    const tabs = group.tabs.filter((t) => t.id !== tabId);
    const onlyGroup = groupsOf(ws.layout).length === 1;
    if (!tabs.length && !keepGroup && !onlyGroup) {
      let next = updateGroup(s, ws.id, group.id, () => null);
      if (ws.activeGroupId === group.id) {
        const after = pathTo(next.workspaces, ws.id)?.at(-1);
        next = updateWorkspace(next, ws.id, (w) => ({
          ...w,
          activeGroupId: after && groupsOf(after.layout)[0]?.id,
        }));
      }
      return next;
    }
    const neighbour = tabs[index] ?? tabs[index - 1] ?? null;
    return updateGroup(s, ws.id, group.id, (g) => ({
      ...g,
      tabs,
      activeId: g.activeId === tabId ? (neighbour?.id ?? null) : g.activeId,
    }));
  };
  /** Insert a tab into a group, keeping pinned tabs first. */
  const insertTab = (s: WorkspaceState, groupId: string, tab: Tab, index?: number) => {
    const target = locateGroupIn(s, groupId);
    if (!target) return s;
    return updateGroup(s, target.ws.id, groupId, (g) => {
      const pinnedCount = g.tabs.filter((t) => t.pinned).length;
      const [low, high] = tab.pinned ? [0, pinnedCount] : [pinnedCount, g.tabs.length];
      const at = Math.min(Math.max(index ?? high, low), high);
      return { ...g, tabs: [...g.tabs.slice(0, at), tab, ...g.tabs.slice(at)] };
    });
  };

  const store: WorkspaceStore = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    activeWorkspace: () => (state.activeId ? find(state.activeId) : undefined),
    findWorkspace: find,
    activeGroup(workspaceId = state.activeId ?? '') {
      const ws = find(workspaceId);
      return ws && groupIn(ws);
    },
    activeTab() {
      const group = store.activeGroup();
      return group?.tabs.find((t) => t.id === group.activeId);
    },

    openTab(input, { groupId, background } = {}) {
      const id = input.id ?? newId();
      if (locateTab(id)) {
        if (!background) store.focusTab(id);
        return id;
      }
      const group = groupId ? locateGroup(groupId)?.group : store.activeGroup();
      if (!group) throw new Error('openTab: no tab group to open the tab in');
      const tab: Tab = { ...input, id, data: input.data ?? null };
      const activeIndex = group.tabs.findIndex((t) => t.id === group.activeId);
      let next = insertTab(state, group.id, tab, activeIndex >= 0 ? activeIndex + 1 : undefined);
      if (background) {
        commit(next);
        return id;
      }
      const ws = locateGroupIn(next, group.id)?.ws;
      if (ws) next = activate(next, ws.id, group.id, id);
      navigate(next);
      return id;
    },
    focusTab(tabId) {
      const found = locateTab(tabId);
      if (found) navigate(activate(state, found.ws.id, found.group.id, tabId));
    },
    closeTab(tabId = store.activeTab()?.id) {
      if (tabId) commit(removeTab(state, tabId, false));
    },
    updateTab(tabId, patch) {
      const found = locateTab(tabId);
      if (!found) return;
      commit(
        updateGroup(state, found.ws.id, found.group.id, (g) => ({
          ...g,
          tabs: g.tabs.map((t) =>
            t.id === tabId ? { ...t, ...patch, id: t.id, pinned: t.pinned } : t,
          ),
        })),
      );
    },
    moveTab(tabId, { groupId, index }) {
      const found = locateTab(tabId);
      const targetId = groupId ?? found?.group.id;
      if (!found || !targetId || !locateGroup(targetId)) return;
      const wasActive = found.group.activeId === tabId;
      let next = removeTab(state, tabId, targetId === found.group.id);
      next = insertTab(next, targetId, found.tab, index);
      const target = locateGroupIn(next, targetId);
      if (target && (wasActive || targetId !== found.group.id))
        next = activate(next, target.ws.id, targetId, tabId);
      navigate(next);
    },
    pinTab(tabId, pinned = true) {
      const found = locateTab(tabId);
      if (!found || Boolean(found.tab.pinned) === pinned) return;
      const tab = { ...found.tab, pinned: pinned || undefined };
      const count = found.group.tabs.filter((t) => t.pinned).length;
      let next = removeTab(state, tabId, true);
      next = insertTab(next, found.group.id, tab, pinned ? count : count - 1);
      if (found.group.activeId === tabId)
        next = updateGroup(next, found.ws.id, found.group.id, (g) => ({ ...g, activeId: tabId }));
      commit(next);
    },

    splitPane(groupId = store.activeGroup()?.id, direction = 'row', tabId) {
      const found = groupId ? locateGroup(groupId) : undefined;
      if (!found) throw new Error('splitPane: unknown tab group');
      const created: TabGroup = { id: newId(), tabs: [], activeId: null };
      const place = (pane: Pane): Pane => {
        if (isSplit(pane)) {
          const at = pane.panes.findIndex((p) => !isSplit(p) && p.id === found.group.id);
          if (at >= 0 && pane.direction === direction) {
            const half = pane.sizes[at] / 2;
            return {
              ...pane,
              panes: [...pane.panes.slice(0, at + 1), created, ...pane.panes.slice(at + 1)],
              sizes: [...pane.sizes.slice(0, at), half, half, ...pane.sizes.slice(at + 1)],
            };
          }
          return { ...pane, panes: pane.panes.map(place) };
        }
        return pane.id === found.group.id
          ? { id: newId(), direction, sizes: [0.5, 0.5], panes: [pane, created] }
          : pane;
      };
      let next = updateWorkspace(state, found.ws.id, (ws) => ({ ...ws, layout: place(ws.layout) }));
      const moving = tabId ? locateTabIn(next, tabId) : undefined;
      if (moving) {
        next = removeTab(next, moving.tab.id, true);
        next = insertTab(next, created.id, moving.tab);
      }
      navigate(activate(next, found.ws.id, created.id, moving ? moving.tab.id : null));
      return created.id;
    },
    closePane(groupId = store.activeGroup()?.id) {
      const found = groupId ? locateGroup(groupId) : undefined;
      if (!found) return;
      if (groupsOf(found.ws.layout).length === 1) {
        commit(
          updateGroup(state, found.ws.id, found.group.id, (g) => ({
            ...g,
            tabs: [],
            activeId: null,
          })),
        );
        return;
      }
      let next = updateGroup(state, found.ws.id, found.group.id, () => null);
      next = updateWorkspace(next, found.ws.id, (ws) =>
        ws.activeGroupId === found.group.id
          ? { ...ws, activeGroupId: groupsOf(ws.layout)[0].id }
          : ws,
      );
      commit(next);
    },
    focusPane(groupId) {
      const found = locateGroup(groupId);
      if (found) navigate(activate(state, found.ws.id, groupId));
    },
    resizeSplit(splitId, sizes) {
      const owner = flatten(state.workspaces).find((ws) =>
        nodesOf(ws.layout).some((node) => node.id === splitId),
      );
      if (!owner || sizes.some((size) => !(size > 0))) return;
      commit(
        updateWorkspace(state, owner.id, (ws) => ({
          ...ws,
          layout:
            mapPanes(ws.layout, (pane) =>
              isSplit(pane) && pane.id === splitId && pane.panes.length === sizes.length
                ? { ...pane, sizes: normalise(sizes) }
                : pane,
            ) ?? ws.layout,
        })),
      );
    },

    addWorkspace(workspace, { parentId, index } = {}) {
      const insert = (list: Workspace[]) => {
        const at = index ?? list.length;
        return [...list.slice(0, at), workspace, ...list.slice(at)];
      };
      let next: WorkspaceState = parentId
        ? updateWorkspace(state, parentId, (ws) => ({ ...ws, children: insert(ws.children) }))
        : { ...state, workspaces: insert(state.workspaces) };
      if (!next.activeId) next = { ...next, activeId: workspace.id };
      commit(next);
    },
    removeWorkspace(id) {
      const path = pathTo(state.workspaces, id);
      if (!path) return;
      const parent = path.at(-2);
      const gone = new Set(flatten([path.at(-1) as Workspace]).map((ws) => ws.id));
      let next: WorkspaceState = {
        ...state,
        workspaces: mapWorkspaces(state.workspaces, (ws) =>
          ws.id === id ? null : ws.activeChildId === id ? { ...ws, activeChildId: undefined } : ws,
        ),
        back: state.back.filter((l) => !gone.has(l.workspaceId)),
        forward: state.forward.filter((l) => !gone.has(l.workspaceId)),
      };
      if (state.activeId && gone.has(state.activeId))
        next = { ...next, activeId: parent?.id ?? next.workspaces[0]?.id ?? null };
      commit(next);
    },
    switchWorkspace(id, exact = false) {
      let target = find(id);
      while (target && !exact && target.activeChildId) {
        const childId: string = target.activeChildId;
        target = target.children.find((child) => child.id === childId) ?? undefined;
      }
      if (target) navigate(activate(state, target.id));
    },
    renameWorkspace(id, title) {
      commit(updateWorkspace(state, id, (ws) => (ws.title === title ? ws : { ...ws, title })));
    },

    goBack() {
      travel('back', 'forward');
    },
    goForward() {
      travel('forward', 'back');
    },

    run(command) {
      const group = store.activeGroup();
      const at = group ? group.tabs.findIndex((t) => t.id === group.activeId) : -1;
      const select = (index: number) => {
        const tab = group?.tabs.at(index);
        if (tab) store.focusTab(tab.id);
      };
      if (command === 'newTab') {
        const ws = store.activeWorkspace();
        if (ws && options.newTab) store.openTab(options.newTab(ws));
      } else if (command === 'closeTab') store.closeTab();
      else if (command === 'nextTab' && group?.tabs.length) select((at + 1) % group.tabs.length);
      else if (command === 'previousTab' && group?.tabs.length)
        select((at - 1 + group.tabs.length) % group.tabs.length);
      else if (command.startsWith('tab')) {
        const n = Number(command.slice(3));
        select(n === 9 ? -1 : n - 1);
      }
    },
    handleKey(event) {
      const command = keymap[commandKey(event)];
      if (command) store.run(command);
      return command !== undefined;
    },
  };

  const travel = (from: 'back' | 'forward', to: 'back' | 'forward') => {
    const stack = [...state[from]];
    const current = here();
    while (stack.length) {
      const location = stack.pop() as WorkspaceLocation;
      const found = locateGroup(location.groupId);
      const tabOk =
        location.tabId === null || found?.group.tabs.some((t) => t.id === location.tabId);
      if (!found || found.ws.id !== location.workspaceId || !tabOk) continue;
      const next = activate(state, location.workspaceId, location.groupId, location.tabId);
      commit({
        ...next,
        [from]: stack,
        [to]: current ? [...state[to], current] : state[to],
      });
      return;
    }
    if (stack.length !== state[from].length) commit({ ...state, [from]: stack });
  };

  return store;
}

/**
 * Build a workspace whose layout is a single tab group.
 * @param workspace - ID, title and icon, with optional children and initial tabs.
 */
export function createWorkspace(workspace: {
  /** Unique across the whole store. */
  id: string;
  /** Name shown in the switcher. */
  title: string;
  /** Short text or emoji shown in the switcher. */
  icon?: string;
  /** Nested workspaces. */
  children?: Workspace[];
  /** Tabs of the single group. The first one is active. */
  tabs?: Tab[];
}): Workspace {
  const { tabs = [], children = [], ...rest } = workspace;
  return {
    ...rest,
    children,
    layout: { id: `${workspace.id}/main`, tabs, activeId: tabs[0]?.id ?? null },
  };
}

/**
 * A storage that keeps values in memory, for tests and server rendering.
 * @param initial - Entries to start with.
 */
export function memoryStorage(initial: Record<string, string> = {}): WorkspaceStorage & {
  /** The stored entries. */
  entries: Map<string, string>;
} {
  const entries = new Map(Object.entries(initial));
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
  };
}
