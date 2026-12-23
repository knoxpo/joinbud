# Workspaces

`@joinbud/workspace` gives a desktop-style app its structure: several workspaces in one window, each with panes and tabs. Use it for an editor with several open projects, like Zed, or for a chat app with organisations and channels, like Slack.

The package has three parts. Use only the ones you need.

```layers The three parts of the package
# @joinbud/workspace/ui | Optional: a default UI, of which you can replace any part
- [WorkspaceView](#headless-use-and-the-default-ui): The whole window: the switcher and the panes of the active workspace
- [Switcher](#headless-use-and-the-default-ui): WorkspaceSwitcher lists the workspaces and their children
- [TabBar and TabPanel](#headless-use-and-the-default-ui): The tabs of one pane, and the content of the active tab
- [SplitView](#headless-use-and-the-default-ui): Panes side by side or stacked, with dividers
# @joinbud/workspace/react | Optional: connects the model to your components
- [Provider](#headless-use-and-the-default-ui): WorkspaceProvider gives your components the store
- [Hooks](#headless-use-and-the-default-ui): useWorkspace, useTabs and useActiveTab
- [registerTabKind](#headless-use-and-the-default-ui): Chooses the component that draws a kind of tab
# * @joinbud/workspace | The model: plain TypeScript, with no React and no DOM
- [Workspaces, panes and tabs](#concepts): The state, and the operations on it
- [Persistence](#persistence): Restores each workspace on the next start
- [History](#history): Back and forward through what had the focus
- [Keyboard shortcuts](#keyboard-shortcuts): Commands bound to keys, which you can change
```

::pm add @joinbud/workspace

## Concepts

A **workspace** is one context of the window: a project, an organisation or a channel. It has a title, an optional icon, a layout and child workspaces. Workspaces nest to any depth.

A workspace's **layout** is a tree of panes:

- A **tab group** is a pane with a row of tabs. One tab is active, and its content fills the pane.
- A **split** places two or more panes side by side (`row`) or stacked (`column`). Each pane takes a share of the space, set in `sizes`. Splits can contain other splits.

A **tab** has an ID, a title, a `kind` and app data. The kind selects the React component that draws the tab. A tab can be **dirty** (it has unsaved changes) or **pinned** (it stays at the start of its group).

IDs of workspaces, groups and tabs are unique across the whole store. Opening a tab with an ID that is already open focuses that tab instead of opening a second one.

The **store** holds the state and runs every operation. Each workspace remembers its active group and, if it has children, the child that was active last.

| Area       | Operations                                                              |
| ---------- | ----------------------------------------------------------------------- |
| Tabs       | `openTab`, `focusTab`, `closeTab`, `updateTab`, `moveTab`, `pinTab`     |
| Panes      | `splitPane`, `closePane`, `focusPane`, `resizeSplit`                    |
| Workspaces | `addWorkspace`, `removeWorkspace`, `switchWorkspace`, `renameWorkspace` |
| History    | `goBack`, `goForward`                                                   |
| Keyboard   | `handleKey`, `run`                                                      |

`moveTab` works within a group and across groups, also in another workspace. Closing the last tab of a group closes the group, unless it is the workspace's only group. A split left with one pane is replaced by that pane.

::demo routing-workspace Open files, split panes and close tabs, and watch the layout tree change. A split wraps the pane in the tree, or adds a pane beside it when the pane is already in a split of that direction. Closing the last tab of a pane removes that pane unless it is the only one, and each workspace keeps its own layout. Back returns to what had the focus before.

## Zed: projects, panes and tabs

In an editor, each open project is a top-level workspace. A project starts with one group of tabs. `createWorkspace` builds a workspace with that layout.

::example workspace-zed#projects

Split a pane to show two files side by side. `splitPane` returns the new group's ID, so you can open more tabs there. Pinned tabs stay first in their group.

::example workspace-zed#panes

Register a component for each kind of tab, then draw the whole window with `WorkspaceView`:

::example workspace-zed#view

## Slack: organisations, channels and chat tabs

In a chat app, each organisation is a top-level workspace and its channels are child workspaces. A channel can have children of its own, such as the channels of a section. Each channel has its own tabs, for example its main thread and the direct messages opened from it.

::example workspace-slack#organisations

When you switch to an organisation, the store reopens the channel that was open there last. Pass `true` as the second argument of `switchWorkspace` to show the organisation's own layout instead.

::example workspace-slack#conversations

## Headless use and the default UI

The model works without React. Create a store with `createWorkspaceStore`, call its operations, and read the state with `getState()`. Call `subscribe` to hear about changes. Every change produces a new state object, so you can compare states by identity.

In React, wrap the app in `WorkspaceProvider`. Pass a `store` you created, or pass the store's options and the provider creates one. Then read the state with the hooks:

| Hook             | Returns                                                                      |
| ---------------- | ---------------------------------------------------------------------------- |
| `useWorkspace()` | The store, the current state and the workspace on screen                     |
| `useTabs(id?)`   | A tab group, its tabs and the active tab's ID. Defaults to the active group. |
| `useActiveTab()` | The focused tab of the active workspace                                      |

`registerTabKind(kind, Component)` chooses the component for a kind of tab. The component receives the `tab` and its `groupId`. Only the active tab of each group is mounted. Keep state that must survive a tab switch in `tab.data` or in a store. Call `updateTab` to change a tab's title, data or dirty flag.

The default UI is made of plain HTML elements styled with Tailwind classes. It works in the browser and in a JoinBud Native window, which renders every HTML element and supports Tailwind. Each part is replaceable:

- `WorkspaceView` draws the switcher and the active workspace's panes. Pass `components` to replace the `Switcher`, `TabBar`, `TabPanel` or `SplitView`. Set `Switcher: null` to hide the sidebar.
- `WorkspaceSwitcher` takes `renderItem` to change how an entry looks.
- `TabBar` takes `renderTab` to change how a tab looks, and `actions` for buttons at the end of the bar.
- `SplitView` takes `renderPane` and a `className`.

You can also compose the parts yourself. This window has no splits, only a switcher and one tab bar:

::example workspace-slack#layout

In the browser, drag a tab to reorder it or to move it to another pane's tab bar, and drag a divider to resize panes. Focus a divider and press the arrow keys to resize from the keyboard.

### Skins

`WorkspaceView`, `TabBar` and `SplitView` accept `skin`: `'html'` (the default) or `'native'`. The `native` skin is reserved for the host's own tab and split widgets in JoinBud Native. Until those widgets are available, `native` renders the same as `html`, so you can set it now.

In JoinBud Native, the `html` skin has no tab dragging and no divider dragging yet, because the native window does not send drag or mouse-move events. Tabs still move with `moveTab`, and dividers resize from the keyboard.

## Persistence

The store saves each top-level workspace, with its children, layout and tabs, under its own storage key after every change. On the next start, it restores each workspace by ID, in the stored order, and reopens the workspace that was active. A workspace in `workspaces` that has no stored copy starts as given.

By default the store uses `localStorage` when it exists. JoinBud Native provides `localStorage` too. Pass another `storage` with `getItem`, `setItem` and `removeItem`, such as `memoryStorage()` for tests or a file-backed store. Pass `storage: null` to turn persistence off.

| Key                      | Holds                                                |
| ------------------------ | ---------------------------------------------------- |
| `joinbud.workspace`      | The order of top-level workspaces and the active one |
| `joinbud.workspace/<id>` | One top-level workspace                              |

Change the prefix with `storageKey`. Keep `tab.data` JSON-serializable so tabs survive a restart. Back and forward history is not saved. An entry that cannot be read is ignored, and the workspace from `workspaces` is used instead.

## History

The store records each change of focus: a different tab, group or workspace. `goBack` and `goForward` move through those locations, like the back and forward buttons of a browser. Locations whose tab or group has closed are skipped. Focusing something new clears the forward history. `state.back` and `state.forward` hold the locations, so you can disable the buttons when they are empty.

## Keyboard shortcuts

`WorkspaceView` runs these shortcuts while focus is inside it. `Mod` is Command on macOS and Control elsewhere; both keys work on every platform.

| Shortcut          | Command       | Effect                                    |
| ----------------- | ------------- | ----------------------------------------- |
| `Mod+T`           | `newTab`      | Open the tab built by the `newTab` option |
| `Mod+W`           | `closeTab`    | Close the active tab                      |
| `Mod+Tab`         | `nextTab`     | Focus the next tab of the active group    |
| `Mod+Shift+Tab`   | `previousTab` | Focus the previous tab                    |
| `Mod+1` – `Mod+8` | `tab1`–`tab8` | Focus the tab at that position            |
| `Mod+9`           | `tab9`        | Focus the last tab                        |

`Mod+T` does nothing until you pass `newTab`, a function that returns the tab to open for the active workspace. macOS keeps Command+Tab for switching apps, so use Control+Tab there.

Browsers reserve some of these shortcuts, such as Command+T and Command+W, and a web page never receives them. In a web app, pass a `keymap` with other keys:

```ts
const store = createWorkspaceStore({
  workspaces,
  keymap: { 'Alt+T': 'newTab', 'Alt+W': 'closeTab', 'Alt+ArrowRight': 'nextTab' },
});
```

Without `WorkspaceView`, call `store.handleKey(event)` from your own key handler. It returns `true` when a command ran, so you can call `preventDefault()`. `store.run(command)` runs a command directly, for example from a menu.
