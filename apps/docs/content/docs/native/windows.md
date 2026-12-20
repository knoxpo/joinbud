# Windows

A native app starts with one window. It can open more: an inspector beside the main window, a document per window, or a settings panel. Every window is part of the same React app, so all windows share state, context and services. A change in one window shows up in the others on the next render.

There are two ways to open a window:

| Use                            | When                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------- |
| `<NativeWindow>`               | The window belongs to some state, such as "the inspector is open"                     |
| `openWindow(element, options)` | Code opens a window in response to something, such as a click on "Open in new window" |

Both draw the same `native-window` element underneath, and the host opens one operating-system window for each.

## A window that follows state

`<NativeWindow>` renders its children in a separate window while it is mounted. Stop rendering it to close the window.

::example native-windows#windows

Closing the window with its close button runs `onClose`. The window stays open until you stop rendering it, so `onClose` can ask "Save changes?" first. A window without `onClose` closes itself, and does not reopen until the component mounts again.

| Prop                    | Type                                 | Meaning                                                      |
| ----------------------- | ------------------------------------ | ------------------------------------------------------------ |
| `title`                 | `string`                             | Title bar text; change it to retitle the window              |
| `width`, `height`       | `number`                             | Initial content size in pixels. Defaults to 800 by 600       |
| `minWidth`, `minHeight` | `number`                             | Smallest size the user can resize to                         |
| `resizable`             | `boolean`                            | `false` fixes the size. Defaults to `true`                   |
| `tabbingId`             | `string`                             | Windows with the same ID open as tabs of one window on macOS |
| `onClose`               | `() => void`                         | The user closed the window                                   |
| `onFocus`, `onBlur`     | `() => void`                         | The window became, or stopped being, the active window       |
| `onResize`              | `(event: { width, height }) => void` | The content size changed, and once when the window opens     |

## Opening a window from code

```tsx
import { openWindow } from '@joinbud/native-react';

function OpenNotes() {
  return (
    <button
      type="button"
      onClick={() => {
        const notes = openWindow(<ReleaseNotes />, { title: 'Release notes', width: 480 });
        notes.closed.then(() => console.log('notes closed'));
      }}
    >
      Release notes
    </button>
  );
}
```

`openWindow` takes the same options as `<NativeWindow>`, apart from `onClose`. It returns a handle:

| Member        | Meaning                                           |
| ------------- | ------------------------------------------------- |
| `id`          | Identity of the window while it is open           |
| `focus()`     | Bring the window to the front                     |
| `close()`     | Close the window                                  |
| `setTitle(t)` | Change the title bar text                         |
| `closed`      | A promise that settles when the window has closed |

A window opened this way closes when the user closes it or when you call `close()`. `useWindows()` returns the handles of the windows that are still open, so a "Window" menu can list them.

## Inside a window

`useWindow()` returns the window a component renders in, or `null` in the main window. A "Done" button can close its own window without knowing how the window was opened:

```tsx
const window = useWindow();
<button type="button" onClick={() => window?.close()}>
  Done
</button>;
```

For a `<NativeWindow>`, `close()` runs its `onClose`, and `setTitle` does nothing: set the `title` prop instead.

## Tabs and panes inside a window

Many desktop apps arrange one window as tabs and panes: an editor with several projects, or a chat app with one tab per conversation. JoinBud Native draws two widgets for this:

- [`native-tabs`](elements.md#native-tabs), a tab strip that can be dragged to reorder tabs and scrolls when it overflows.
- [`native-split`](elements.md#native-split) with `sizes`, panes whose dividers the user can drag.

Together with windows and ordinary state they build the usual layouts. In an editor, for example, each window holds a project, the project is split into panes, and each pane has its own tab strip:

```tsx
<NativeWindow title={project.name} tabbingId="projects" onClose={() => closeProject(project.id)}>
  <NativeSplit sizes={sizes} onResize={setSizes}>
    {panes.map((pane) => (
      <section key={pane.id}>
        <NativeTabs
          tabs={pane.tabs}
          activeId={pane.active}
          onSelect={(id) => focusTab(pane.id, id)}
          onClose={(id) => closeTab(pane.id, id)}
          onReorder={(id, index) => moveTab(pane.id, id, index)}
        />
        <Editor file={pane.active} />
      </section>
    ))}
  </NativeSplit>
</NativeWindow>;
```

A chat app has the same shape one level up: a sidebar of organisations, and for the chosen organisation a tab strip of open conversations. `tabbingId` lets macOS merge project windows into one window with system tabs.

## How it works

```mermaid
flowchart LR
  subgraph Worker["Worker: one React tree"]
    App["App"] --> Main["main window content"]
    App --> W1["native-window: Inspector"]
    App --> W2["native-window: Notes (openWindow)"]
  end
  Worker -->|one commit| Host["GPUI host"]
  Host --> M["Main window"]
  Host --> I["Inspector window"]
  Host --> N["Notes window"]
  I -->|close, resize, focus| Worker
```

The React tree stays in one worker. A `native-window` is an ordinary element in each commit, and the host draws its content in a separate operating-system window instead of in place. Elements keep their IDs wherever they are drawn, so events from any window reach the right handler. The app quits when its last window closes, so closing the main window leaves the others open. The host reports a window's close button, size and focus as `close`, `resize`, `focus` and `blur` events on the `native-window` element. See [the host protocol](protocol.md).

## Common mistakes

- **Expecting `onClose` to close the window.** With `onClose`, the window closes when you stop rendering it. Update the state that renders it.
- **Opening a window during render.** `openWindow` changes state; call it from an event handler or an effect, and close it in the effect's cleanup.
- **Using `window` for the browser global.** In a component, a variable named `window` from `useWindow()` hides the global `window`. Name it `current` or `win` if you need both.
- **Expecting tabs on Windows and Linux.** `tabbingId` is a macOS feature; elsewhere each window opens on its own.

## API reference

- [`NativeWindow`](/docs/api/native-react/NativeWindow), [`openWindow`](/docs/api/native-react/openWindow), [`useWindow`](/docs/api/native-react/useWindow), [`useWindows`](/docs/api/native-react/useWindows), [`NativeWindowHandle`](/docs/api/native-react/NativeWindowHandle), [`NativeWindowOptions`](/docs/api/native-react/NativeWindowOptions), [`NativeWindowProps`](/docs/api/native-types/NativeWindowProps)
