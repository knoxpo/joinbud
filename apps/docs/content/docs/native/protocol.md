# Host protocol

The GPUI host and the React worker are separate processes. This page describes what they send each other. You need it to debug with `JOINBUD_NATIVE_TRACE=1`, to drive the renderer in a test, or to write another host.

## Transport

The host starts the worker as `node worker.cjs` and connects to its standard input and output. Each message is one line of JSON ending in a newline. Every message carries `"protocol": 2`. The worker's standard error is passed through to the terminal, so `console.error` in your app is visible and `console.log` must not be used for output on the protocol stream.

## Sequence

```mermaid
sequenceDiagram
  participant Host as GPUI host
  participant Worker as React worker
  Host->>Worker: start node worker.cjs
  Worker->>Host: commit, revision 1
  Note over Host: draw the tree
  Host->>Worker: click, id 4, revision 1
  Note over Worker: run onClick, React renders
  Worker->>Host: commit, revision 2
  Host->>Worker: close standard input
  Note over Worker: unmount and exit
```

## Worker to host

A commit is the complete element tree after a React render:

```json
{
  "protocol": 2,
  "kind": "commit",
  "revision": 2,
  "children": [
    {
      "id": 4,
      "tag": "button",
      "className": "p-2",
      "children": [{ "id": 5, "tag": "text", "text": "Increment" }]
    }
  ]
}
```

`revision` starts at 1 and increases by one per commit. The host ignores a commit whose revision is not newer than the one it is showing. Each node has an `id` that stays the same for as long as the element is mounted, including across reordering of keyed children.

A failure is reported as:

```json
{ "protocol": 2, "kind": "error", "message": "Unsupported GPUI prop style on <div>" }
```

## Host to worker

Every event carries the `id` of the element and the `revision` the user was looking at:

```json
{ "protocol": 2, "kind": "input", "id": 9, "revision": 2, "value": "Ada" }
```

| `kind`                      | Extra fields                | Sent when                                                                                  |
| --------------------------- | --------------------------- | ------------------------------------------------------------------------------------------ |
| `click`, `dblclick`         |                             | A pointer click, or Enter or Space on a focused button or link                             |
| `input`                     | `value`                     | The text of a field changes                                                                |
| `change`                    | `value` or `checked`        | A toggle flips or a select option is chosen                                                |
| `keydown`, `keyup`          | `key`, `modifiers`          | A key on a focused element that listens for it; Enter in a text field always               |
| `focus`, `blur`             |                             | Keyboard focus moves                                                                       |
| `mouseenter`, `mouseleave`  |                             | The pointer crosses an element that listens for it                                         |
| `select`                    | `rowId`                     | A `native-table` row or a `native-tabs` tab is chosen                                      |
| `reorder`                   | `rowId`, `index`            | A tab is dropped at a new place in a `native-tabs` strip                                   |
| `close`                     | `data` for a tab            | A window's close button, or a tab's close button with the tab ID in `data`                 |
| `resize`                    | `width`, `height` or `data` | A window's content size changes, or a split divider is let go with the new sizes in `data` |
| `focus`, `blur` on a window |                             | A `native-window` becomes or stops being the active window                                 |
| `navigate`                  | `url`, `allowed`            | A web view is about to navigate, or a navigation or new window was blocked                 |
| `load`                      | `url`                       | A web view finished loading a page                                                         |
| `message`                   | `url`, `data`               | A page on an allowed origin called `window.joinbud.postMessage(data)`                      |
| `layout`                    | `rects`, `viewport`         | After a frame, for elements whose bounds changed, as `[id, x, y, width, height]`           |

The worker drops a click whose revision is older than its latest commit, because the button the user pressed may no longer mean the same thing. [How it works](how-it-works.md#interaction-cycle) has a demo of this. Other events may name an older revision.

## Commands

The worker can ask the host for things only the window can do:

```json
{ "protocol": 2, "kind": "command", "action": "focus", "id": 12 }
```

`focus` and `blur` move keyboard focus (from `ref.current.focus()`); `focus` with a `native-window`'s ID brings that window to the front. `open-url` opens an `http`, `https` or `mailto` link in the default browser, and `post-message` delivers `data` to a web view's page if the page is on an allowed origin.

## Windows

A `native-window` element stays in the tree like any other. The host opens an operating-system window for each one when it first appears, updates its title when `title` changes, and closes it when the element leaves the tree. Its children are drawn in that window, not in place. A window without a `close` listener closes when the user closes it, and the host does not reopen it while the element stays in the tree.

## Shutdown

When the window closes, the host closes the worker's standard input. The worker unmounts the React tree, which runs effect cleanups, and exits. If the worker exits first, the window shows an error in place of the last tree.

## Driving the renderer yourself

`mount` from `@joinbud/native-react` is the renderer without the process around it. Commits arrive in a callback and events are passed in by hand, which is how the renderer is tested:

::example native-mount

## API reference

- [`mount`](/docs/api/native-react/mount), [`protocolVersion`](/docs/api/native-react/protocolVersion), [`hostTags`](/docs/api/native-react/hostTags), [`NativeMount`](/docs/api/native-react/NativeMount), [`NativeMountOptions`](/docs/api/native-react/NativeMountOptions)
- [`NativeCommit`](/docs/api/native-types/NativeCommit), [`NativeHostNode`](/docs/api/native-types/NativeHostNode), [`NativeEvent`](/docs/api/native-types/NativeEvent), [`NativeClick`](/docs/api/native-types/NativeClick), [`NativeInput`](/docs/api/native-types/NativeInput), [`NativeSelect`](/docs/api/native-types/NativeSelect), [`NativeRenderError`](/docs/api/native-types/NativeRenderError)
