import { describe, expect, test } from 'bun:test';
import {
  createWorkspace,
  createWorkspaceStore,
  memoryStorage,
  type Split,
  type Tab,
  type TabGroup,
  type Workspace,
  type WorkspaceStore,
} from './index.ts';

const tab = (id: string, extra: Partial<Tab> = {}): Tab => ({
  id,
  title: id,
  kind: 'file',
  data: null,
  ...extra,
});
const ids = (group: TabGroup | undefined) => group?.tabs.map((t) => t.id);
function layoutOf<T extends Split | TabGroup>(store: WorkspaceStore, id: string) {
  const ws = store.findWorkspace(id);
  if (!ws) throw new Error(`No workspace ${id}`);
  return ws.layout as T;
}

function zed() {
  return createWorkspaceStore({
    storage: null,
    workspaces: [
      createWorkspace({ id: 'app', title: 'App', tabs: [tab('a'), tab('b'), tab('c')] }),
      createWorkspace({ id: 'site', title: 'Site', tabs: [tab('s1')] }),
    ],
  });
}

function slack() {
  return createWorkspaceStore({
    storage: null,
    workspaces: [
      createWorkspace({
        id: 'acme',
        title: 'Acme',
        children: [
          createWorkspace({ id: 'acme/general', title: '# general', tabs: [tab('g1')] }),
          createWorkspace({
            id: 'acme/eng',
            title: '# eng',
            children: [createWorkspace({ id: 'acme/eng/infra', title: '# infra' })],
          }),
        ],
      }),
      createWorkspace({ id: 'globex', title: 'Globex' }),
    ],
  });
}

describe('tabs', () => {
  test('open inserts after the active tab and focuses it', () => {
    const store = zed();
    store.focusTab('a');
    const id = store.openTab({ title: 'New', kind: 'file' });
    expect(ids(store.activeGroup())).toEqual(['a', id, 'b', 'c']);
    expect(store.activeTab()?.id).toBe(id);
    expect(store.activeTab()?.data).toBeNull();
  });

  test('open with an existing ID focuses the open tab, even in another workspace', () => {
    const store = zed();
    expect(store.openTab({ id: 's1', title: 'again', kind: 'file' })).toBe('s1');
    expect(store.getState().activeId).toBe('site');
    expect(ids(store.activeGroup())).toEqual(['s1']);
  });

  test('open in the background keeps focus', () => {
    const store = zed();
    store.openTab({ id: 'bg', title: 'bg', kind: 'file' }, { background: true });
    expect(store.activeTab()?.id).toBe('a');
    expect(ids(store.activeGroup())).toContain('bg');
  });

  test('close focuses the right neighbour, then the left one', () => {
    const store = zed();
    store.focusTab('b');
    store.closeTab();
    expect(store.activeTab()?.id).toBe('c');
    store.closeTab('c');
    expect(store.activeTab()?.id).toBe('a');
    store.closeTab();
    expect(store.activeGroup()?.activeId).toBeNull();
  });

  test('update changes fields but not the ID', () => {
    const store = zed();
    store.updateTab('a', { title: 'main.ts', dirty: true });
    expect(store.activeTab()).toMatchObject({ id: 'a', title: 'main.ts', dirty: true });
  });

  test('move reorders within a group', () => {
    const store = zed();
    store.moveTab('c', { index: 0 });
    expect(ids(store.activeGroup())).toEqual(['c', 'a', 'b']);
  });

  test('move across groups focuses the tab there and closes the emptied group', () => {
    const store = zed();
    const right = store.splitPane(undefined, 'row');
    store.moveTab('b', { groupId: right });
    expect(store.activeGroup()?.id).toBe(right);
    expect(store.activeTab()?.id).toBe('b');
    store.moveTab('b', { groupId: 'app/main', index: 0 });
    expect(ids(store.activeGroup())).toEqual(['b', 'a', 'c']);
    expect('tabs' in layoutOf(store, 'app')).toBe(true);
  });

  test('pin keeps pinned tabs first and clamps moves to their section', () => {
    const store = zed();
    store.pinTab('c');
    expect(ids(store.activeGroup())).toEqual(['c', 'a', 'b']);
    store.moveTab('a', { index: 0 });
    expect(ids(store.activeGroup())).toEqual(['c', 'a', 'b']);
    store.pinTab('b');
    expect(ids(store.activeGroup())).toEqual(['c', 'b', 'a']);
    store.pinTab('c', false);
    expect(ids(store.activeGroup())).toEqual(['b', 'c', 'a']);
    expect(store.activeGroup()?.tabs[1].pinned).toBeUndefined();
  });
});

describe('panes', () => {
  test('split wraps the group, and splitting again in the same direction adds a sibling', () => {
    const store = zed();
    const second = store.splitPane('app/main', 'row', 'c');
    let layout = layoutOf<Split>(store, 'app');
    expect(layout.direction).toBe('row');
    expect(layout.sizes).toEqual([0.5, 0.5]);
    expect(store.activeTab()?.id).toBe('c');
    store.splitPane(second, 'row');
    layout = layoutOf<Split>(store, 'app');
    expect(layout.panes).toHaveLength(3);
    expect(layout.sizes).toEqual([0.5, 0.25, 0.25]);
  });

  test('split in the other direction nests a split', () => {
    const store = zed();
    const right = store.splitPane('app/main', 'row');
    store.splitPane(right, 'column');
    const layout = layoutOf<Split>(store, 'app');
    expect((layout.panes[1] as Split).direction).toBe('column');
  });

  test('resize normalises sizes', () => {
    const store = zed();
    store.splitPane('app/main', 'row');
    const layout = layoutOf<Split>(store, 'app');
    store.resizeSplit(layout.id, [3, 1]);
    expect(layoutOf<Split>(store, 'app').sizes).toEqual([0.75, 0.25]);
    store.resizeSplit(layout.id, [1, 0]);
    expect(layoutOf<Split>(store, 'app').sizes).toEqual([0.75, 0.25]);
  });

  test('close collapses the split, and the last group is emptied instead', () => {
    const store = zed();
    const right = store.splitPane('app/main', 'row', 'a');
    store.closePane(right);
    const layout = layoutOf<TabGroup>(store, 'app');
    expect(ids(layout)).toEqual(['b', 'c']);
    expect(store.activeGroup()?.id).toBe('app/main');
    store.closePane();
    expect(ids(store.activeGroup())).toEqual([]);
  });

  test('focus pane makes it receive new tabs', () => {
    const store = zed();
    const right = store.splitPane('app/main', 'row');
    store.focusPane('app/main');
    const id = store.openTab({ title: 'x', kind: 'file' });
    expect(ids(store.activeGroup())).toContain(id);
    expect(store.activeGroup(undefined)?.id).not.toBe(right);
  });
});

describe('workspaces and nesting', () => {
  test('switching to a parent reopens its last active child, at any depth', () => {
    const store = slack();
    store.switchWorkspace('acme/eng/infra');
    expect(store.findWorkspace('acme')?.activeChildId).toBe('acme/eng');
    expect(store.findWorkspace('acme/eng')?.activeChildId).toBe('acme/eng/infra');
    store.switchWorkspace('globex');
    store.switchWorkspace('acme');
    expect(store.getState().activeId).toBe('acme/eng/infra');
    store.switchWorkspace('acme', true);
    expect(store.getState().activeId).toBe('acme');
  });

  test('tabs live in nested workspaces', () => {
    const store = slack();
    store.switchWorkspace('acme/general');
    const id = store.openTab({ title: '@ada', kind: 'chat', data: { user: 'ada' } });
    expect(ids(layoutOf<TabGroup>(store, 'acme/general'))).toEqual(['g1', id]);
    store.focusTab('g1');
    expect(store.activeTab()?.id).toBe('g1');
  });

  test('add, rename and remove', () => {
    const store = slack();
    store.addWorkspace(createWorkspace({ id: 'acme/random', title: '# random' }), {
      parentId: 'acme',
      index: 0,
    });
    expect(store.findWorkspace('acme')?.children[0].id).toBe('acme/random');
    store.addWorkspace(createWorkspace({ id: 'initech', title: 'Initech' }));
    expect(store.getState().workspaces.map((ws) => ws.id)).toEqual(['acme', 'globex', 'initech']);
    store.renameWorkspace('initech', 'Initech Ltd');
    expect(store.findWorkspace('initech')?.title).toBe('Initech Ltd');
    store.switchWorkspace('acme/eng/infra');
    store.removeWorkspace('acme/eng');
    expect(store.findWorkspace('acme/eng/infra')).toBeUndefined();
    expect(store.getState().activeId).toBe('acme');
    expect(store.findWorkspace('acme')?.activeChildId).toBeUndefined();
  });

  test('subscribers hear every change', () => {
    const store = slack();
    let calls = 0;
    const stop = store.subscribe(() => calls++);
    store.renameWorkspace('globex', 'Globex Corp');
    store.renameWorkspace('globex', 'Globex Corp');
    stop();
    store.renameWorkspace('globex', 'Globex');
    expect(calls).toBe(1);
  });
});

describe('history', () => {
  test('back and forward move between focused tabs and workspaces', () => {
    const store = zed();
    store.focusTab('b');
    store.switchWorkspace('site');
    store.goBack();
    expect([store.getState().activeId, store.activeTab()?.id]).toEqual(['app', 'b']);
    store.goBack();
    expect(store.activeTab()?.id).toBe('a');
    store.goForward();
    store.goForward();
    expect(store.getState().activeId).toBe('site');
    expect(store.getState().forward).toEqual([]);
  });

  test('closed tabs are skipped and new navigation clears forward', () => {
    const store = zed();
    store.focusTab('b');
    store.focusTab('c');
    store.closeTab('b');
    store.goBack();
    expect(store.activeTab()?.id).toBe('a');
    store.focusTab('c');
    expect(store.getState().forward).toEqual([]);
  });
});

describe('keyboard', () => {
  test('default shortcuts', () => {
    let opened = 0;
    const store = createWorkspaceStore({
      storage: null,
      workspaces: [createWorkspace({ id: 'w', title: 'W', tabs: [tab('a'), tab('b'), tab('c')] })],
      newTab: () => ({ id: `new${++opened}`, title: 'Untitled', kind: 'file' }),
    });
    const press = (key: string, mods: { shiftKey?: boolean; ctrlKey?: boolean } = {}) =>
      store.handleKey({ key, metaKey: !mods.ctrlKey, ...mods });
    expect(press('3')).toBe(true);
    expect(store.activeTab()?.id).toBe('c');
    press('Tab', { ctrlKey: true });
    expect(store.activeTab()?.id).toBe('a');
    press('Tab', { ctrlKey: true, shiftKey: true });
    expect(store.activeTab()?.id).toBe('c');
    press('1');
    press('9');
    expect(store.activeTab()?.id).toBe('c');
    press('t');
    expect(store.activeTab()?.id).toBe('new1');
    press('w');
    expect(ids(store.activeGroup())).toEqual(['a', 'b', 'c']);
    expect(store.handleKey({ key: 't' })).toBe(false);
  });

  test('custom keymap', () => {
    const store = createWorkspaceStore({
      storage: null,
      workspaces: [createWorkspace({ id: 'w', title: 'W', tabs: [tab('a'), tab('b')] })],
      keymap: { 'Alt+ArrowRight': 'nextTab' },
    });
    expect(store.handleKey({ key: 'ArrowRight', altKey: true })).toBe(true);
    expect(store.activeTab()?.id).toBe('b');
    expect(store.handleKey({ key: '1', metaKey: true })).toBe(false);
  });
});

describe('persistence', () => {
  const initial = (): Workspace[] => [
    createWorkspace({ id: 'one', title: 'One', tabs: [tab('a')] }),
    createWorkspace({ id: 'two', title: 'Two' }),
  ];

  test('each top-level workspace is stored under its own key and restored', () => {
    const storage = memoryStorage();
    const first = createWorkspaceStore({ storage, workspaces: initial() });
    first.switchWorkspace('two');
    first.openTab({ id: 'b', title: 'B', kind: 'file', data: { path: 'b.ts' } });
    expect([...storage.entries.keys()].sort()).toEqual([
      'joinbud.workspace',
      'joinbud.workspace/two',
    ]);

    const second = createWorkspaceStore({ storage, workspaces: initial() });
    expect(second.getState().activeId).toBe('two');
    expect(second.activeTab()).toMatchObject({ id: 'b', data: { path: 'b.ts' } });
    second.removeWorkspace('two');
    expect(storage.entries.has('joinbud.workspace/two')).toBe(false);
  });

  test('stored order wins and corrupt entries fall back to the initial workspace', () => {
    const storage = memoryStorage({
      'app.ws': JSON.stringify({ order: ['two', 'one'], activeId: 'gone' }),
      'app.ws/one': '{not json',
    });
    const store = createWorkspaceStore({ storage, storageKey: 'app.ws', workspaces: initial() });
    expect(store.getState().workspaces.map((ws) => ws.id)).toEqual(['two', 'one']);
    expect(store.findWorkspace('one')?.title).toBe('One');
    expect(store.getState().activeId).toBeNull();
  });

  test('defaults to localStorage when present', () => {
    const storage = memoryStorage();
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
    try {
      createWorkspaceStore({ workspaces: initial() }).renameWorkspace('one', 'Uno');
      expect(storage.entries.has('joinbud.workspace/one')).toBe(true);
    } finally {
      if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});
