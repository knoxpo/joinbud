/** A chat window with organisations, nested channels and conversation tabs, like Slack. */
import { createWorkspace, createWorkspaceStore, memoryStorage } from '@joinbud/workspace';
import {
  registerTabKind,
  type TabProps,
  useActiveTab,
  useTabs,
  useWorkspace,
  WorkspaceProvider,
} from '@joinbud/workspace/react';
import { TabBar, TabPanel, WorkspaceSwitcher } from '@joinbud/workspace/ui';
import { renderToString } from 'react-dom/server';

// #region organisations
// Organisations are top-level workspaces; channels are their children and can nest further.
const chat = (id: string, title: string) => ({ id, title, kind: 'chat', data: { channel: id } });
const channel = (id: string, title: string) =>
  createWorkspace({ id, title, icon: '#', tabs: [chat(`${id}/thread`, title)] });
const store = createWorkspaceStore({
  workspaces: [
    createWorkspace({
      id: 'acme',
      title: 'Acme',
      children: [
        channel('acme/general', 'general'),
        createWorkspace({
          id: 'acme/eng',
          title: 'engineering',
          children: [channel('acme/eng/infra', 'infra'), channel('acme/eng/web', 'web')],
        }),
      ],
    }),
    createWorkspace({
      id: 'globex',
      title: 'Globex',
      icon: 'G',
      children: [channel('globex/sales', 'sales')],
    }),
  ],
  activeId: 'acme/general',
  storage: memoryStorage(),
});
// #endregion

// #region conversations
// Open a direct message as a tab beside the channel, then visit another organisation.
store.openTab({ id: 'dm/ada', title: 'Ada', kind: 'chat', data: { channel: 'dm/ada' } });
store.switchWorkspace('globex/sales');
// Switching back to Acme reopens the channel that was open there.
store.switchWorkspace('acme');
// #endregion

// #region layout
interface ChatData {
  channel: string;
}
function Conversation({ tab }: TabProps<ChatData>) {
  return <p className="p-4">Messages in {tab.data.channel}</p>;
}
registerTabKind('chat', Conversation);

// Compose the parts yourself instead of using WorkspaceView.
function Header() {
  const { workspace } = useWorkspace();
  const active = useActiveTab();
  const { tabs } = useTabs();
  return (
    <header className="px-4 py-2 font-semibold">
      {workspace?.title} · {active?.title} ({tabs.length} open)
    </header>
  );
}

function App() {
  return (
    <WorkspaceProvider store={store}>
      <div className="flex h-screen">
        <WorkspaceSwitcher />
        <main className="flex flex-1 flex-col">
          <Header />
          <TabBar />
          <TabPanel />
        </main>
      </div>
    </WorkspaceProvider>
  );
}
// #endregion

if (store.getState().activeId !== 'acme/general' || store.activeTab()?.id !== 'dm/ada')
  throw new Error('Acme should reopen general with the direct message focused');
const html = renderToString(<App />).replaceAll('<!-- -->', '');
if (!html.includes('general · Ada (2 open)') || !html.includes('Messages in dm/ada'))
  throw new Error('The window should show the open channel and conversation');
if (!html.includes('engineering') || !html.includes('infra'))
  throw new Error('The switcher should list nested channels');
