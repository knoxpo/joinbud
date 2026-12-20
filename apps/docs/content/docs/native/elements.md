# Native elements

A native app renders a fixed set of elements. Five use familiar HTML names and five are native widgets. Any other tag is reported by [`joinbud analyze`](../cli/analyze.md#native-target) as `NATIVE_HOST_TAG`. There is no DOM behind them: no `document`, no `style` prop, no `onChange`, no `ref.current.focus()`.

## Basic elements

| Element    | Draws                             |
| ---------- | --------------------------------- |
| `<div>`    | A container                       |
| `<span>`   | Inline text                       |
| `<p>`      | A paragraph of text               |
| `<strong>` | Emphasized text                   |
| `<button>` | A push button with keyboard focus |

Every element accepts these props:

| Prop                 | Type                 | Meaning                                          |
| -------------------- | -------------------- | ------------------------------------------------ |
| `children`           | `ReactNode`          | Nested elements and text                         |
| `className`          | `string`             | [Supported Tailwind classes](styling.md)         |
| `accessibilityLabel` | `string`             | The name read by assistive technology            |
| `ref`                | `Ref<NativeHostRef>` | The element's `id` and `tag` while it is mounted |

A button also accepts:

| Prop       | Type                          | Meaning                           |
| ---------- | ----------------------------- | --------------------------------- |
| `onClick`  | `() => void \| Promise<void>` | Called when the button is pressed |
| `disabled` | `boolean`                     | Ignore presses                    |
| `type`     | `'button'`                    | The only accepted value           |

`onClick` receives no event object. A prop that is not listed throws `Unsupported GPUI prop <name> on <tag>` when the element renders.

## Native widgets

These are drawn by GPUI code written for the purpose, with their own focus and keyboard handling.

### native-surface

Fills the window and sets the color scheme for everything inside it.

| Prop    | Type                | Meaning                    |
| ------- | ------------------- | -------------------------- |
| `theme` | `'light' \| 'dark'` | Required. The color scheme |

### native-split

Lays out its two children as side-by-side panes whose widths follow the window. It takes only the shared props.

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
- **Importing a web component library.** Anything that renders `<input>`, `<a>` or `<svg>`, or that imports `react-dom`, fails analysis.

## API reference

- [`NativeElementProps`](/docs/api/native-types/NativeElementProps), [`NativeButtonProps`](/docs/api/native-types/NativeButtonProps), [`NativeSurfaceProps`](/docs/api/native-types/NativeSurfaceProps), [`NativeFilterProps`](/docs/api/native-types/NativeFilterProps), [`NativeTableProps`](/docs/api/native-types/NativeTableProps), [`NativeTableRow`](/docs/api/native-types/NativeTableRow), [`NativeTimelineProps`](/docs/api/native-types/NativeTimelineProps), [`NativeTimelineStep`](/docs/api/native-types/NativeTimelineStep), [`NativeHostRef`](/docs/api/native-types/NativeHostRef)
