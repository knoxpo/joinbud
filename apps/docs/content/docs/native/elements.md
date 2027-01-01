# Native elements

A native app can use any HTML element. Each tag starts from browser-like defaults (headings are large and bold, lists have markers, links are blue and underlined), and Tailwind classes apply on top. React props, refs and events work as they do with React DOM. There is no browser underneath: GPUI draws every element, and a partial DOM answers the most common `document` and element calls.

## What each tag draws

| Tags                                                                                                                                                 | Drawn as                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `div`, `section`, `main`, `header`, `footer`, `nav`, `article`, `aside`, `form`, `fieldset`, `figure`, `details`, `dialog` and any other unknown tag | A box that stacks its children, or wraps them like a line of text when they are all inline                                      |
| `p`, `span`, `strong`, `b`, `em`, `i`, `u`, `s`, `small`, `mark`, `code`, `kbd`, `sub`, `sup`, `label`, ...                                          | Text with the browser's emphasis, weight and spacing                                                                            |
| `h1` to `h6`                                                                                                                                         | Headings, announced with their level                                                                                            |
| `a`                                                                                                                                                  | A link; clicking it opens `href` in the default browser unless a handler calls `preventDefault()`                               |
| `ul`, `ol`, `li`, `dl`, `dt`, `dd`                                                                                                                   | Lists with bullets or numbers (`start` is honoured)                                                                             |
| `table`, `thead`, `tbody`, `tr`, `th`, `td`                                                                                                          | Rows of equal-width cells                                                                                                       |
| `button`, `input type="submit"`                                                                                                                      | A button; in a `form`, a button without `type="button"` submits it                                                              |
| `input` (text, password, email, search, url, tel, number)                                                                                            | A text field with a caret, arrow keys, Home, End, Backspace, Delete, select-all and paste                                       |
| `textarea`                                                                                                                                           | A multi-line field; `rows` sets its height                                                                                      |
| `input type="checkbox"`, `input type="radio"`                                                                                                        | Toggles; radios with the same `name` clear each other                                                                           |
| `select`, `option`, `optgroup`                                                                                                                       | A field that opens a list of its options                                                                                        |
| `img`                                                                                                                                                | The image at `src`: an `https://` address, or a path inside the app folder (absolute paths, `..` and other schemes are refused) |     |
| `progress`, `meter`                                                                                                                                  | A bar filled to `value` / `max`                                                                                                 |
| `hr`, `br`                                                                                                                                           | A rule and a line break                                                                                                         |
| `svg`                                                                                                                                                | An empty box of its `width` and `height`; inline SVG drawing is not supported yet                                               |

`hidden` hides an element, and `disabled` dims a control and stops its clicks.

## Events

React handlers receive an event object with `type`, `target`, `currentTarget`, `preventDefault()` and `stopPropagation()`, plus `key` and the modifier flags on keyboard events. Events bubble through ancestors, and `on...Capture` handlers run first, as in React DOM.

| React prop                     | When                                                                        |
| ------------------------------ | --------------------------------------------------------------------------- |
| `onClick`, `onDoubleClick`     | Pointer click, or Enter and Space on a focused button or link               |
| `onChange`, `onInput`          | Every edit of a text field; a toggle or a choice in a select                |
| `onKeyDown`, `onKeyUp`         | Keys on a focused element                                                   |
| `onFocus`, `onBlur`            | Focus moves with the pointer, Tab, or `ref.current.focus()`                 |
| `onSubmit`                     | A submit button is clicked, or Enter is pressed in a text field of the form |
| `onMouseEnter`, `onMouseLeave` | The pointer enters or leaves the element                                    |

Controlled fields work as usual: pass `value` and update it from `onChange` with `event.target.value`. Uncontrolled fields keep what the user typed or ticked, and `defaultValue` / `defaultChecked` set where they start.

## The DOM in a native app

The worker installs `window` and `document` before your code runs, so libraries that look for a browser find one. What works:

- `document.getElementById`, `querySelector(All)` with tag, `#id`, `.class`, `[attr]` and `[attr="v"]` selectors joined by spaces or `>`, `activeElement`, `body`, `addEventListener`.
- Element refs: `focus()`, `blur()`, `click()`, `getBoundingClientRect()` and the `offset`/`client` sizes, `closest`, `matches`, `contains`, `getAttribute`, `dataset`, `classList.contains`, `value`, `checked`.
- `window.innerWidth`/`innerHeight`, `matchMedia` for width and `prefers-color-scheme`, `resize` listeners, `requestAnimationFrame`, `localStorage` and `sessionStorage` (kept in memory), `location` and `history` stubs.
- `react-dom`: `createPortal` draws above the page (modals, menus, toasts), `flushSync`, and `createRoot(el).render(<App />)` in an entry written for the browser.

Sizes come from the window after each frame, so a measurement taken during the first render is zero and settles one frame later. APIs that would build or rewrite the DOM outside React (`createElement`, `appendChild`, `innerHTML`, shadow roots) throw `NotSupportedError` naming the call.

Delta's [`hostListener`](../delta/scopes.md#host-events) works here with the same code as on the web. The host sends each key press to the element with keyboard focus, or to the document when nothing has it, and the event bubbles from there: a `document` `keydown` listener hears every key press. `keyup` arrives only while an element has focus. Other events come only from elements with a React handler for them; `window` `resize` always arrives.

## Native widgets

These are drawn by GPUI code written for the purpose, with their own focus and keyboard handling. `NativeTabs`, `NativeSplit` and `NativeWebView` from `@joinbud/native-react` are the same elements as components, for files whose JSX is typed by React DOM. Windows and web views have their own pages: [windows](windows.md) and [web views](webview.md).

### native-surface

Fills the window and sets the color scheme for everything inside it.

| Prop    | Type                | Meaning                    |
| ------- | ------------------- | -------------------------- |
| `theme` | `'light' \| 'dark'` | Required. The color scheme |

### native-split

Lays out its children as panes side by side. Without `sizes`, the first pane fills the space and the others take 35% of the width each. With `sizes`, the user can drag the dividers between panes.

| Prop        | Type                         | Meaning                                                                 |
| ----------- | ---------------------------- | ----------------------------------------------------------------------- |
| `sizes`     | `number[]`                   | Share of each pane, as fractions that add up to 1, such as `[0.3, 0.7]` |
| `direction` | `'horizontal' \| 'vertical'` | Panes side by side or stacked. Defaults to `horizontal`                 |
| `onResize`  | `(sizes: number[]) => void`  | The user let go of a divider; store the sizes to keep them              |

The split keeps the dragged sizes until new `sizes` arrive, so the panes follow the pointer smoothly even if `onResize` is not handled. A pane cannot be dragged smaller than 5% of the split.

### native-tabs

A tab strip: click a tab to choose it, use its × button or a middle click to close it, and drag it to a new place. A strip with more tabs than fit scrolls sideways.

| Prop        | Type                                  | Meaning                                                                       |
| ----------- | ------------------------------------- | ----------------------------------------------------------------------------- |
| `tabs`      | `{ id, title, dirty?, pinned? }[]`    | Required. Tabs in order; `dirty` shows a dot, `pinned` hides the close button |
| `activeId`  | `string`                              | The highlighted tab                                                           |
| `onSelect`  | `(id: string) => void`                | The user chose a tab                                                          |
| `onClose`   | `(id: string) => void`                | The user closed a tab                                                         |
| `onReorder` | `(id: string, index: number) => void` | The user dropped tab `id` at position `index`                                 |

Like the table, the strip keeps no state of its own: store the tabs and the active ID, and update them in the callbacks. A callback naming a tab that is not in `tabs` is ignored.

### native-filter

A single-line search field. It is controlled: the text shown is `value`, and typing calls `onInput` with the new text.

| Prop          | Type                                       | Meaning                        |
| ------------- | ------------------------------------------ | ------------------------------ |
| `value`       | `string`                                   | Required. The current text     |
| `placeholder` | `string`                                   | Shown while the field is empty |
| `onInput`     | `(value: string) => void \| Promise<void>` | Required. Called on each edit  |

Select all and paste use Command on macOS and Control on Linux and Windows.

### native-table

A scrolling table with one selected row. Rows have a uniform height and are drawn only when visible, so tens of thousands of rows are practical.

| Prop         | Type                                                  | Meaning                                         |
| ------------ | ----------------------------------------------------- | ----------------------------------------------- |
| `columns`    | `readonly string[]`                                   | Required. Column headings                       |
| `rows`       | `readonly { id: string; cells: readonly string[] }[]` | Required. A stable ID and the text of each cell |
| `selectedId` | `string`                                              | The ID of the selected row                      |
| `onSelect`   | `(id: string) => void \| Promise<void>`               | Required. Called with the chosen row's ID       |

Selection is controlled as well: the table reports a choice through `onSelect` and highlights whatever `selectedId` says. Click a row, or focus the table and use the arrow keys, Home and End.

### native-timeline

A vertical list of steps, each complete or pending.

| Prop    | Type                                                              | Meaning                      |
| ------- | ----------------------------------------------------------------- | ---------------------------- |
| `steps` | `readonly { label: string; detail: string; complete: boolean }[]` | Required. The steps in order |

## A screen using them

```tsx
import { useState } from 'react';

const columns = ['Order', 'Customer'];
const orders = [
  { id: 'JB-1', cells: ['JB-1', 'Aurora Supply'] },
  { id: 'JB-2', cells: ['JB-2', 'Riverbend Goods'] },
];

export default function App() {
  const [filter, setFilter] = useState('');
  const [selectedId, setSelectedId] = useState('JB-1');
  const rows = orders.filter((order) => order.cells.join(' ').toLowerCase().includes(filter));

  return (
    <native-surface theme="light">
      <native-split>
        <div className="flex flex-col gap-2">
          <native-filter
            accessibilityLabel="Filter orders"
            value={filter}
            placeholder="Filter"
            onInput={(value) => setFilter(value.toLowerCase())}
          />
          <native-table
            accessibilityLabel="Orders"
            columns={columns}
            rows={rows}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />
        </div>
        <native-timeline
          steps={[
            { label: 'Received', detail: 'Order confirmed', complete: true },
            { label: 'Shipped', detail: 'Awaiting handoff', complete: false },
          ]}
        />
      </native-split>
    </native-surface>
  );
}
```

## What React features work

Components, props, `useState`, `useReducer`, `useMemo`, `useEffect`, `useRef`, context and keys work as in any React app, because the real React reconciler runs them. Reordering keyed children keeps each child's state and its native identity.

Data passed to a table or timeline is checked when it renders. A row without a string `id`, or a cell that is not a string, throws an error naming the element.

## Common mistakes

- **Using `onChange` on the filter.** The prop is `onInput`, and it receives the text, not an event.
- **Forgetting `selectedId` after `onSelect`.** The table does not keep its own selection. Store the ID in state and pass it back.
- **Building `className` from a variable.** Classes must be string literals so they can be compiled before the app runs. See [styling](styling.md).
- **Libraries that create DOM nodes themselves.** Component libraries that only render React elements work; ones that call `document.createElement` or set `innerHTML` throw `NotSupportedError`.
- **Measuring during the first render.** `getBoundingClientRect()` is zero until the host has drawn one frame. Measure in an effect, or on resize.

## API reference

- [`NativeTabs`](/docs/api/native-react/NativeTabs), [`NativeSplit`](/docs/api/native-react/NativeSplit), [`NativeTabsProps`](/docs/api/native-types/NativeTabsProps), [`NativeTab`](/docs/api/native-types/NativeTab), [`NativeSplitProps`](/docs/api/native-types/NativeSplitProps)
- [`NativeElementProps`](/docs/api/native-types/NativeElementProps), [`NativeButtonProps`](/docs/api/native-types/NativeButtonProps), [`NativeSurfaceProps`](/docs/api/native-types/NativeSurfaceProps), [`NativeFilterProps`](/docs/api/native-types/NativeFilterProps), [`NativeTableProps`](/docs/api/native-types/NativeTableProps), [`NativeTableRow`](/docs/api/native-types/NativeTableRow), [`NativeTimelineProps`](/docs/api/native-types/NativeTimelineProps), [`NativeTimelineStep`](/docs/api/native-types/NativeTimelineStep), [`NativeHostRef`](/docs/api/native-types/NativeHostRef)
