/** An editor window with several projects, split panes and file tabs, like Zed. */
import {
  createWorkspace,
  createWorkspaceStore,
  memoryStorage,
  type Split,
  type TabGroup,
} from '@joinbud/workspace';
import { registerTabKind, type TabProps, WorkspaceProvider } from '@joinbud/workspace/react';
import { SplitView, type SplitViewProps, WorkspaceView } from '@joinbud/workspace/ui';
import { renderToString } from 'react-dom/server';

// #region projects
// Each project is a top-level workspace. Its layout starts as one group of tabs.
const file = (path: string) => ({
  id: path,
  title: path.split('/').at(-1) ?? path,
  kind: 'file',
  data: { path },
});
const editor = createWorkspaceStore({
  workspaces: [
    createWorkspace({
      id: 'api',
      title: 'api',
      tabs: [file('api/src/server.ts'), file('api/README.md')],
    }),
    createWorkspace({ id: 'web', title: 'web', tabs: [file('web/src/App.tsx')] }),
  ],
  // Restore open projects and tabs on the next start. Leave out to use localStorage.
  storage: memoryStorage(),
  newTab: (project) => ({
    title: 'untitled',
    kind: 'file',
    data: { path: `${project.id}/untitled` },
  }),
});
// #endregion

// #region panes
// Open a file next to the current one, then split it into a pane on the right.
const routes = editor.openTab(file('api/src/routes.ts'));
const right = editor.splitPane(undefined, 'row', routes);
editor.openTab(file('api/src/db.ts'), { groupId: right });
editor.pinTab('api/src/server.ts');
// Drag a tab between bars, or move it in code. A moved tab takes focus in its new pane.
editor.moveTab('api/README.md', { groupId: right, index: 0 });
editor.switchWorkspace('web');
editor.goBack(); // back to README.md in the api project
// #endregion

// #region view
interface FileData {
  path: string;
}
function FileEditor({ tab }: TabProps<FileData>) {
  return <pre className="p-4 font-mono text-sm">{tab.data.path}</pre>;
}
registerTabKind('file', FileEditor);

// Replace one part of the default UI and keep the rest.
function ThinSplit(props: SplitViewProps) {
  return <SplitView {...props} className="gap-px bg-neutral-300" />;
}

function App() {
  return (
    <WorkspaceProvider store={editor}>
      <WorkspaceView
        className="h-screen"
        components={{ SplitView: ThinSplit }}
        tabActions={(group) => (
          <button type="button" onClick={() => editor.splitPane(group.id, 'row')}>
            Split
          </button>
        )}
      />
    </WorkspaceProvider>
  );
}
// #endregion

const api = editor.findWorkspace('api');
const layout = api?.layout as Split;
const [left, rightGroup] = layout.panes as TabGroup[];
if (editor.getState().activeId !== 'api' || editor.activeTab()?.id !== 'api/README.md')
  throw new Error('Going back should return to README.md in the api project');
if (left.tabs[0].id !== 'api/src/server.ts' || !left.tabs[0].pinned)
  throw new Error('The pinned tab should lead the left pane');
if (rightGroup.tabs.map((t) => t.id).join() !== 'api/README.md,api/src/routes.ts,api/src/db.ts')
  throw new Error('The right pane should hold the moved tabs');
const html = renderToString(<App />);
if (!html.includes('role="separator"') || !html.includes('api/README.md'))
  throw new Error('The window should draw both panes and the active file');
