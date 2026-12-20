import {
  type ComponentType,
  type DragEvent,
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useRef,
} from 'react';
import type { Pane, Split, Tab, TabGroup, Workspace } from './index.ts';
import { useTabs, useWorkspace } from './react.tsx';
import { kinds } from './registry.ts';

/**
 * How the default UI draws tabs and splits. `html` uses plain elements styled with Tailwind
 * classes and works in the browser and in JoinBud Native. `native` is reserved for the host's
 * own tab and split widgets; until they ship it renders the same as `html`.
 */
export type WorkspaceSkin = 'html' | 'native';

// ponytail: `native` falls back to `html` until the host's native-tabs and native-split widgets land.
const resolveSkin = (skin: WorkspaceSkin = 'html'): 'html' => (skin === 'native' ? 'html' : skin);

const cx = (...classes: (string | false | undefined)[]) => classes.filter(Boolean).join(' ');
const TAB_TYPE = 'application/x-joinbud-tab';

/** Props of `WorkspaceSwitcher`. */
export interface WorkspaceSwitcherProps {
  /** Classes added to the sidebar. */
  className?: string;
  /**
   * Replace how one workspace entry looks. The switcher still handles nesting.
   * @param workspace - The entry's workspace.
   * @param state - Whether it is on screen or contains the one on screen, and a function that switches to it.
   */
  renderItem?: (
    workspace: Workspace,
    state: {
      /** The workspace is on screen or is an ancestor of the one on screen. */
      active: boolean;
      /** `true` for top-level workspaces, drawn in the narrow rail. */
      topLevel: boolean;
      /** Switch to the workspace. */
      select: () => void;
    },
  ) => ReactNode;
}

/**
 * A Slack-like sidebar: a rail with the top-level workspaces and, when the active one has
 * children, a list of them nested to any depth.
 * @param props - Classes and an optional item renderer.
 */
export function WorkspaceSwitcher(props: WorkspaceSwitcherProps) {
  const { className, renderItem } = props;
  const { store, state } = useWorkspace();
  const path = new Set<string>();
  const mark = (list: Workspace[]): boolean =>
    list.some((ws) => {
      const hit = ws.id === state.activeId || mark(ws.children);
      if (hit) path.add(ws.id);
      return hit;
    });
  mark(state.workspaces);
  const top = state.workspaces.find((ws) => path.has(ws.id));

  const item = (ws: Workspace, topLevel: boolean) => {
    const active = path.has(ws.id);
    const select = () => store.switchWorkspace(ws.id, !topLevel);
    if (renderItem) return renderItem(ws, { active, topLevel, select });
    return topLevel ? (
      <button
        type="button"
        title={ws.title}
        aria-label={ws.title}
        aria-current={active || undefined}
        onClick={select}
        className={cx(
          'flex h-9 w-9 items-center justify-center rounded-lg text-sm font-semibold',
          active
            ? 'bg-white text-neutral-900'
            : 'bg-neutral-700 text-neutral-100 hover:bg-neutral-600',
        )}
      >
        {ws.icon ?? ws.title.charAt(0).toUpperCase()}
      </button>
    ) : (
      <button
        type="button"
        aria-current={ws.id === state.activeId || undefined}
        onClick={select}
        className={cx(
          'w-full truncate rounded px-2 py-1 text-left text-sm',
          ws.id === state.activeId
            ? 'bg-blue-600 text-white'
            : 'text-neutral-700 hover:bg-neutral-200 dark:text-neutral-300 dark:hover:bg-neutral-800',
        )}
      >
        {ws.icon ? `${ws.icon} ${ws.title}` : ws.title}
      </button>
    );
  };
  const tree = (list: Workspace[], depth: number): ReactNode => (
    <ul className={cx('flex flex-col gap-0.5', depth > 0 && 'pl-3')}>
      {list.map((ws) => (
        <li key={ws.id}>
          {item(ws, false)}
          {ws.children.length > 0 && tree(ws.children, depth + 1)}
        </li>
      ))}
    </ul>
  );

  return (
    <nav aria-label="Workspaces" className={cx('flex h-full shrink-0', className)}>
      <ul className="flex flex-col items-center gap-2 bg-neutral-900 p-2">
        {state.workspaces.map((ws) => (
          <li key={ws.id}>{item(ws, true)}</li>
        ))}
      </ul>
      {top && top.children.length > 0 && (
        <div className="flex w-56 flex-col gap-1 overflow-auto border-r border-neutral-200 bg-neutral-100 p-2 dark:border-neutral-800 dark:bg-neutral-900">
          <div className="px-2 py-1 text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            {top.title}
          </div>
          {tree(top.children, 0)}
        </div>
      )}
    </nav>
  );
}

/** Props of `TabBar`. */
export interface TabBarProps {
  /** The group to show. Defaults to the active group. */
  groupId?: string;
  /** Drawing style. `native` currently renders as `html`. */
  skin?: WorkspaceSkin;
  /** Classes added to the bar. */
  className?: string;
  /**
   * Replace how one tab looks. The bar keeps focus, drag and drop and the tab role.
   * @param tab - The tab.
   * @param state - Whether it is active, and functions that focus and close it.
   */
  renderTab?: (
    tab: Tab,
    state: {
      /** The tab is the group's active tab. */
      active: boolean;
      /** Focus the tab. */
      focus: () => void;
      /** Close the tab. */
      close: () => void;
    },
  ) => ReactNode;
  /** Extra controls at the end of the bar, such as a new tab or split button. */
  actions?: ReactNode;
}

/**
 * A row of tabs. Click to focus, use the close button to close, and drag to reorder or to move a
 * tab into another group's bar. Pinned tabs show no close button; dirty tabs show a dot.
 * @param props - Group, skin, classes and slots.
 */
export function TabBar(props: TabBarProps) {
  const { groupId, skin, className, renderTab, actions } = props;
  resolveSkin(skin);
  const { store } = useWorkspace();
  const { group, tabs, activeId } = useTabs(groupId);
  if (!group) return null;
  const drop = (index?: number) => (event: DragEvent) => {
    const id = event.dataTransfer.getData(TAB_TYPE);
    if (!id) return;
    event.preventDefault();
    event.stopPropagation();
    store.moveTab(id, { groupId: group.id, index });
  };
  const allow = (event: DragEvent) => {
    if (event.dataTransfer.types.includes(TAB_TYPE)) event.preventDefault();
  };
  return (
    <div
      role="tablist"
      onDragOver={allow}
      onDrop={drop()}
      className={cx(
        'flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-neutral-200 bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900',
        className,
      )}
    >
      {tabs.map((tab, index) => {
        const active = tab.id === activeId;
        const focus = () => store.focusTab(tab.id);
        const close = () => store.closeTab(tab.id);
        return (
          <div
            key={tab.id}
            role="tab"
            tabIndex={active ? 0 : -1}
            aria-selected={active}
            draggable
            onDragStart={(event) => event.dataTransfer.setData(TAB_TYPE, tab.id)}
            onDragOver={allow}
            onDrop={drop(index)}
            onClick={focus}
            onKeyDown={(event) => {
              const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
              const next = step && tabs[(index + step + tabs.length) % tabs.length];
              if (next) store.focusTab(next.id);
              else if (event.key === 'Delete' && !tab.pinned) close();
              else return;
              event.preventDefault();
            }}
            className={cx(
              'group flex max-w-48 cursor-pointer items-center gap-2 border-r border-neutral-200 px-3 text-sm dark:border-neutral-800',
              active
                ? 'bg-white text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100'
                : 'text-neutral-500 hover:bg-neutral-50 dark:text-neutral-400 dark:hover:bg-neutral-800',
            )}
          >
            {renderTab ? (
              renderTab(tab, { active, focus, close })
            ) : (
              <>
                {tab.pinned && (
                  <span role="img" aria-label="Pinned">
                    📌
                  </span>
                )}
                <span className="truncate">{tab.title}</span>
                {tab.dirty ? (
                  <span
                    role="img"
                    aria-label="Unsaved changes"
                    className="h-2 w-2 rounded-full bg-current"
                  />
                ) : (
                  !tab.pinned && (
                    <button
                      type="button"
                      aria-label={`Close ${tab.title}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        close();
                      }}
                      className="rounded px-1 text-neutral-400 hover:bg-neutral-200 hover:text-neutral-900 dark:hover:bg-neutral-700 dark:hover:text-neutral-100"
                    >
                      ×
                    </button>
                  )
                )}
              </>
            )}
          </div>
        );
      })}
      <div className="flex-1" />
      {actions && <div className="flex items-center gap-1 px-2">{actions}</div>}
    </div>
  );
}

/** Props of `TabPanel`. */
export interface TabPanelProps {
  /** The group whose active tab to show. Defaults to the active group. */
  groupId?: string;
  /** Classes added to the panel. */
  className?: string;
  /** Shown when the group has no tabs. */
  empty?: ReactNode;
}

/**
 * The content of a group's active tab, drawn by the component registered for its kind. Only the
 * active tab is mounted, so keep state that must survive a tab switch in `tab.data` or a store.
 * @param props - Group, classes and empty state.
 */
export function TabPanel(props: TabPanelProps) {
  const { groupId, className, empty } = props;
  const { group, tabs, activeId } = useTabs(groupId);
  const tab = tabs.find((t) => t.id === activeId);
  const Component = tab && (kinds.get(tab.kind) as ComponentType<{ tab: Tab; groupId: string }>);
  return (
    <div role="tabpanel" className={cx('min-h-0 flex-1 overflow-auto', className)}>
      {!tab || !group ? (
        (empty ?? (
          <div className="flex h-full items-center justify-center text-sm text-neutral-400">
            No open tabs
          </div>
        ))
      ) : Component ? (
        <Component key={tab.id} tab={tab} groupId={group.id} />
      ) : (
        <div className="p-4 text-sm text-red-600">No component registered for “{tab.kind}”.</div>
      )}
    </div>
  );
}

/** Props of `SplitView`. */
export interface SplitViewProps {
  /** The split to draw. */
  split: Split;
  /** Draws each child pane. */
  renderPane: (pane: Pane) => ReactNode;
  /** Drawing style. `native` currently renders as `html`. */
  skin?: WorkspaceSkin;
  /** Classes added to the container. */
  className?: string;
}

/**
 * Panes side by side or stacked, with a divider between each pair. Drag a divider with the mouse,
 * or focus it and use the arrow keys, to resize the panes next to it.
 * @param props - The split, a pane renderer, skin and classes.
 */
export function SplitView(props: SplitViewProps) {
  const { split, renderPane, skin, className } = props;
  resolveSkin(skin);
  const { store } = useWorkspace();
  const box = useRef<HTMLDivElement>(null);
  const row = split.direction === 'row';
  /** Move the divider after pane `index`, keeping every pane at least 5% of the space. */
  const shift = (base: number[], index: number, delta: number) => {
    const sizes = [...base];
    const d = Math.max(0.05 - sizes[index], Math.min(delta, sizes[index + 1] - 0.05));
    sizes[index] += d;
    sizes[index + 1] -= d;
    store.resizeSplit(split.id, sizes);
  };
  const drag = (index: number) => (event: MouseEvent) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || !globalThis.addEventListener) return;
    event.preventDefault();
    const total = row ? rect.width : rect.height;
    const start = row ? event.clientX : event.clientY;
    const base = split.sizes;
    const move = (e: globalThis.MouseEvent) =>
      shift(base, index, ((row ? e.clientX : e.clientY) - start) / total);
    const up = () => {
      globalThis.removeEventListener('mousemove', move);
      globalThis.removeEventListener('mouseup', up);
    };
    globalThis.addEventListener('mousemove', move);
    globalThis.addEventListener('mouseup', up);
  };
  const keys = (index: number) => (event: KeyboardEvent) => {
    const back = row ? 'ArrowLeft' : 'ArrowUp';
    const ahead = row ? 'ArrowRight' : 'ArrowDown';
    if (event.key !== back && event.key !== ahead) return;
    event.preventDefault();
    shift(split.sizes, index, event.key === ahead ? 0.05 : -0.05);
  };
  return (
    <div
      ref={box}
      className={cx('flex min-h-0 min-w-0 flex-1', row ? 'flex-row' : 'flex-col', className)}
    >
      {split.panes.map((pane, index) => (
        <Fragment key={pane.id}>
          {index > 0 && (
            // biome-ignore lint/a11y/useSemanticElements: an <hr> cannot take focus or be dragged.
            <div
              role="separator"
              aria-orientation={row ? 'vertical' : 'horizontal'}
              aria-valuenow={Math.round(split.sizes[index - 1] * 100)}
              tabIndex={0}
              onMouseDown={drag(index - 1)}
              onKeyDown={keys(index - 1)}
              className={cx(
                'shrink-0 bg-neutral-200 hover:bg-blue-500 focus:bg-blue-500 dark:bg-neutral-800',
                row ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize',
              )}
            />
          )}
          <div
            className="flex min-h-0 min-w-0"
            style={{ flexGrow: split.sizes[index], flexShrink: 1, flexBasis: 0 }}
          >
            {renderPane(pane)}
          </div>
        </Fragment>
      ))}
    </div>
  );
}

/** Components that `WorkspaceView` draws, each replaceable. */
export interface WorkspaceComponents {
  /** The sidebar. Set to `null` to hide it. */
  Switcher?: ComponentType<WorkspaceSwitcherProps> | null;
  /** The tab row of each group. */
  TabBar?: ComponentType<TabBarProps>;
  /** The content of each group. */
  TabPanel?: ComponentType<TabPanelProps>;
  /** Splits of the layout. */
  SplitView?: ComponentType<SplitViewProps>;
}

/** Props of `WorkspaceView`. */
export interface WorkspaceViewProps {
  /** Drawing style for tabs and splits. `native` currently renders as `html`. */
  skin?: WorkspaceSkin;
  /** Classes added to the outer element. */
  className?: string;
  /** Replacement components. */
  components?: WorkspaceComponents;
  /** Extra controls at the end of every tab bar. */
  tabActions?: (group: TabGroup) => ReactNode;
}

/**
 * The whole window: the switcher, then the active workspace's panes, each with a tab bar and the
 * active tab's content. Clicking a pane makes it the active group, and the keyboard map runs
 * while focus is inside.
 * @param props - Skin, classes and replacement components.
 */
export function WorkspaceView(props: WorkspaceViewProps) {
  const { skin, className, components = {}, tabActions } = props;
  const { store, workspace } = useWorkspace();
  const Switcher = components.Switcher === undefined ? WorkspaceSwitcher : components.Switcher;
  const Bar = components.TabBar ?? TabBar;
  const Panel = components.TabPanel ?? TabPanel;
  const SplitPane = components.SplitView ?? SplitView;
  const activeGroup = store.activeGroup()?.id;

  const pane = (node: Pane): ReactNode =>
    'panes' in node ? (
      <SplitPane split={node} renderPane={pane} skin={skin} />
    ) : (
      // biome-ignore lint/a11y/useKeyWithClickEvents: a click anywhere in a pane focuses its group; keyboard users move between tabs instead.
      <section
        aria-label="Tab group"
        data-active={node.id === activeGroup || undefined}
        onClick={() => node.id !== activeGroup && store.focusPane(node.id)}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        <Bar groupId={node.id} skin={skin} actions={tabActions?.(node)} />
        <Panel groupId={node.id} />
      </section>
    );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: keyboard shortcuts bubble up from focused content.
    <div
      onKeyDown={(event) => {
        if (store.handleKey(event)) event.preventDefault();
      }}
      className={cx(
        'flex h-full min-h-0 w-full bg-white text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100',
        className,
      )}
    >
      {Switcher && <Switcher />}
      <main className="flex min-h-0 min-w-0 flex-1">
        {workspace ? (
          pane(workspace.layout)
        ) : (
          <div className="m-auto text-sm text-neutral-400">No workspace</div>
        )}
      </main>
    </div>
  );
}
