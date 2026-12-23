import {
  createWorkspace,
  createWorkspaceStore,
  type Pane,
  type Tab,
  type TabGroup,
} from '@joinbud/workspace';
import { useState, useSyncExternalStore } from 'react';
import { Action, Badge, Choice, Output } from '../kit';

const file = (project: string, name: string): Tab => ({
  id: `${project}/${name}`,
  title: name,
  kind: 'file',
  data: null,
});
const files = ['server.ts', 'routes.ts', 'db.ts', 'README.md'];
const createEditor = () =>
  createWorkspaceStore({
    workspaces: ['api', 'web'].map((id) =>
      createWorkspace({ id, title: id, tabs: [file(id, files[0]), file(id, files[1])] }),
    ),
    storage: null,
  });

const outline = (pane: Pane, indent = ''): string =>
  'panes' in pane
    ? `${indent}split (${pane.direction})\n${pane.panes.map((child) => outline(child, `${indent}  `)).join('\n')}`
    : `${indent}tab group: ${pane.tabs.map((tab) => tab.title + (tab.id === pane.activeId ? '*' : '')).join(', ') || 'empty'}`;
const groups = (pane: Pane): TabGroup[] => ('panes' in pane ? pane.panes.flatMap(groups) : [pane]);

export default function RoutingWorkspace() {
  const [store] = useState(createEditor);
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const workspace = store.activeWorkspace();
  const focused = store.activeGroup();
  if (!workspace || !focused) return null;
  const panes = groups(workspace.layout);
  const open = (id: string) => panes.some((pane) => pane.tabs.some((tab) => tab.id === id));
  const next = files.map((name) => file(workspace.id, name)).find((tab) => !open(tab.id));

  const draw = (pane: Pane) => {
    if ('panes' in pane)
      return (
        <div
          key={pane.id}
          className={`flex min-w-0 flex-1 gap-2 ${pane.direction === 'row' ? '' : 'flex-col'}`}
        >
          {pane.panes.map(draw)}
        </div>
      );
    const active = pane.id === focused.id;
    return (
      <section
        key={pane.id}
        aria-label={active ? 'Focused pane' : 'Pane'}
        className={`flex min-w-0 flex-1 flex-col gap-2 rounded-lg border bg-fd-background p-2 ${active ? 'border-fd-primary' : ''}`}
      >
        <div className="flex flex-wrap gap-1">
          {pane.tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={tab.id === pane.activeId}
              className={`max-w-full truncate rounded border px-1.5 py-0.5 text-xs ${tab.id === pane.activeId ? 'border-fd-primary bg-fd-accent' : 'text-fd-muted-foreground'}`}
              onClick={() => store.focusTab(tab.id)}
            >
              {tab.title}
            </button>
          ))}
        </div>
        <div className="mt-auto flex min-h-10 items-end">
          {active ? (
            <Badge tone="accent">Focused</Badge>
          ) : (
            <Action onClick={() => store.focusPane(pane.id)}>Focus</Action>
          )}
        </div>
      </section>
    );
  };

  return (
    <div className="grid gap-3">
      <Choice
        label="Workspace"
        options={state.workspaces.map((item) => item.id)}
        value={workspace.id}
        onChange={(id) => store.switchWorkspace(id)}
      />
      <div className="flex flex-wrap gap-2">
        <Action disabled={!next} onClick={() => next && store.openTab(next)}>
          Open a file
        </Action>
        <Action
          disabled={panes.length > 3 || focused.tabs.length < 2}
          onClick={() => store.splitPane(focused.id, 'row', focused.activeId ?? undefined)}
        >
          Split right
        </Action>
        <Action
          disabled={panes.length > 3 || focused.tabs.length < 2}
          onClick={() => store.splitPane(focused.id, 'column', focused.activeId ?? undefined)}
        >
          Split down
        </Action>
        <Action disabled={!focused.activeId} onClick={() => store.closeTab()}>
          Close the tab
        </Action>
        <Action disabled={!state.back.length} onClick={store.goBack}>
          Back
        </Action>
        <Action disabled={!state.forward.length} onClick={store.goForward}>
          Forward
        </Action>
      </div>
      <div className="flex min-h-40">{draw(workspace.layout)}</div>
      <Output label={`Layout of the workspace ${workspace.id}, active tabs marked with *`}>
        {outline(workspace.layout)}
      </Output>
    </div>
  );
}
