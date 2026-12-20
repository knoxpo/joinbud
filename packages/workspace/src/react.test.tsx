import { describe, expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import { renderToString as render } from 'react-dom/server';
import { createWorkspace, createWorkspaceStore, type Tab } from './index.ts';
import {
  registerTabKind,
  type TabProps,
  useActiveTab,
  useTabs,
  useWorkspace,
  WorkspaceProvider,
} from './react.tsx';
import {
  SplitView,
  type SplitViewProps,
  TabBar,
  type TabBarProps,
  TabPanel,
  WorkspaceSwitcher,
  WorkspaceView,
} from './ui.tsx';

/** Server-rendered HTML without React's text separators. */
const renderToString = (node: ReactNode) => render(node).replaceAll('<!-- -->', '');

const tab = (id: string, kind = 'file', extra: Partial<Tab> = {}): Tab => ({
  id,
  title: `${id}.ts`,
  kind,
  data: { text: `contents of ${id}` },
  ...extra,
});

function File({ tab }: TabProps<{ text: string }>) {
  return <pre>{tab.data.text}</pre>;
}
registerTabKind('file', File);

const zed = () =>
  createWorkspaceStore({
    storage: null,
    workspaces: [
      createWorkspace({
        id: 'app',
        title: 'App',
        tabs: [tab('main'), tab('lib', 'file', { dirty: true })],
      }),
      createWorkspace({ id: 'site', title: 'Site' }),
    ],
  });

function HooksProbe() {
  const { workspace, state } = useWorkspace();
  const { tabs, activeId } = useTabs();
  const active = useActiveTab();
  return (
    <p>
      {workspace?.title}|{state.workspaces.length}|{tabs.map((t) => t.id).join(',')}|{activeId}|
      {active?.title}
    </p>
  );
}
function IdProbe() {
  return <p>{useWorkspace().workspace?.id}</p>;
}
const CustomSwitcher = () => <aside>custom switcher</aside>;
const CustomPanel = () => <div>custom panel</div>;
const StarredTabBar = (props: TabBarProps) => (
  <TabBar {...props} renderTab={(t, { active }) => `${t.title}${active ? '*' : ''}`} />
);
const CustomSplit = (props: SplitViewProps) => <SplitView {...props} className="custom-split" />;

describe('hooks', () => {
  test('read the store, tabs and active tab', () => {
    const store = zed();
    const html = renderToString(
      <WorkspaceProvider store={store}>
        <HooksProbe />
      </WorkspaceProvider>,
    );
    expect(html).toContain('App|2|main,lib|main|main.ts');
  });

  test('the provider creates a store from options', () => {
    const html = renderToString(
      <WorkspaceProvider
        storage={null}
        workspaces={[createWorkspace({ id: 'solo', title: 'Solo' })]}
      >
        <IdProbe />
      </WorkspaceProvider>,
    );
    expect(html).toContain('solo');
  });

  test('throw outside a provider', () => {
    expect(() => renderToString(<IdProbe />)).toThrow('WorkspaceProvider');
  });

  test('registerTabKind returns an unregister function', () => {
    const store = zed();
    store.openTab({ id: 'notes', title: 'Notes', kind: 'note', data: 'hello' });
    const render = () =>
      renderToString(
        <WorkspaceProvider store={store}>
          <TabPanel />
        </WorkspaceProvider>,
      );
    const off = registerTabKind<string>('note', ({ tab }) => <em>{tab.data}</em>);
    expect(render()).toContain('<em>hello</em>');
    off();
    expect(render()).toContain('No component registered for “note”');
  });
});

describe('default UI', () => {
  test('WorkspaceView draws the switcher, tab bar and active tab', () => {
    const html = renderToString(
      <WorkspaceProvider store={zed()}>
        <WorkspaceView skin="native" />
      </WorkspaceProvider>,
    );
    expect(html).toContain('aria-label="Workspaces"');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-label="Close main.ts"');
    expect(html).toContain('aria-label="Unsaved changes"');
    expect(html).toContain('contents of main');
    expect(html).not.toContain('contents of lib');
  });

  test('splits render each group with a separator', () => {
    const store = zed();
    store.splitPane(undefined, 'row', 'lib');
    const html = renderToString(
      <WorkspaceProvider store={store}>
        <WorkspaceView components={{ Switcher: null }} />
      </WorkspaceProvider>,
    );
    expect(html).not.toContain('aria-label="Workspaces"');
    expect(html.match(/role="tablist"/g)).toHaveLength(2);
    expect(html).toContain('role="separator"');
    expect(html).toContain('aria-valuenow="50"');
    expect(html).toContain('contents of main');
    expect(html).toContain('contents of lib');
  });

  test('the switcher nests children of the active top-level workspace', () => {
    const store = createWorkspaceStore({
      storage: null,
      workspaces: [
        createWorkspace({
          id: 'acme',
          title: 'Acme',
          children: [
            createWorkspace({ id: 'general', title: 'general', icon: '#' }),
            createWorkspace({
              id: 'eng',
              title: 'eng',
              children: [createWorkspace({ id: 'infra', title: 'infra' })],
            }),
          ],
        }),
        createWorkspace({ id: 'globex', title: 'Globex', icon: 'G' }),
      ],
      activeId: 'infra',
    });
    const html = renderToString(
      <WorkspaceProvider store={store}>
        <WorkspaceSwitcher />
      </WorkspaceProvider>,
    );
    expect(html).toContain('# general');
    expect(html).toContain('infra');
    expect(html.match(/aria-current="true"/g)).toHaveLength(2);
  });

  test('every part is replaceable', () => {
    const store = zed();
    store.pinTab('main');
    const html = renderToString(
      <WorkspaceProvider store={store}>
        <WorkspaceView
          tabActions={(group) => <button type="button">split {group.id}</button>}
          components={{
            Switcher: CustomSwitcher,
            TabPanel: CustomPanel,
            TabBar: StarredTabBar,
            SplitView: CustomSplit,
          }}
        />
      </WorkspaceProvider>,
    );
    expect(html).toContain('custom switcher');
    expect(html).toContain('custom panel');
    expect(html).toContain('main.ts*');
    expect(html).toContain('split app/main');
  });

  test('pinned tabs have no close button', () => {
    const store = zed();
    store.pinTab('main');
    const html = renderToString(
      <WorkspaceProvider store={store}>
        <TabBar />
      </WorkspaceProvider>,
    );
    expect(html).toContain('aria-label="Pinned"');
    expect(html).not.toContain('Close main.ts');
  });
});
