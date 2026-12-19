# Form UI

Use `@joinbud/forms/ui` to render existing form nodes with styled React widgets. Add optional `ui` settings to `field()` to choose the kind, label, and input options. The core package continues to own validation, submission, and values.

::example forms-ui#descriptor

Import `@joinbud/forms/ui/styles.css` once for the default appearance. Import `Field` to render and subscribe to a node. Use `BoundField` when the surrounding component already reads the same binding through `useField`, as in the Notes character count.

::example forms-ui#fields

The widgets support text, textarea, telephone, date, file selection, Markdown rich text, numbers, exact decimal currency, checkbox, switch, radio, select, multi-select, and matrix. File fields store the selected `File[]` and can specify `accept` and `multiple`. An editable string with no kind renders as a textarea. Provide an accessible name when the field has no label. To theme a form, set CSS custom properties such as `--joinbud-control-border`, `--joinbud-control-radius`, and `--joinbud-control-background` on a parent element. Use `Button` for styled native form actions.

Date fields open a styled calendar. Use the Month and Year menus to jump before picking a day. Pick a year from the list, or type any allowed year into the search box and press Enter.

Set `ui.dateFormat` to change how users see and type the date. With `dateFormat: 'DD/MM/YYYY'`, typing or pasting `20122026` displays `20/12/2026` and stores `2026-12-20`. Users can also type the separators themselves. Use `DD`, `MM`, and `YYYY` in day-first, month-first, or year-month-day order, with `/`, `-`, or `.` between each pair of parts. The default display format is `YYYY-MM-DD`. Values and `ui.min` and `ui.max` always use `YYYY-MM-DD`. Clearing a date stores `''`.

## Repeatable items

`FieldArray` reads the row nodes from an array. `FieldArrayItem` labels one live row and scopes its actions. Use the row ID as the React key. Render another `FieldArray` on a child array node to create nested rows. The outer form still owns submission. Each array gets its own focus scope and Add buttons call the item's factory when pressed.

`config={{ reorder: true }}` enables an item's move controls. Spread `dragHandleProps` onto a dedicated button. Drag to the top or bottom half of another row in the same array to place the item before or after it. The handle also responds to Up and Down, and `moveButtonProps` is available for separate buttons. The row's fields and any nested arrays move together. The headless array methods work with or without the UI.

::example forms-ui#positions

## Options and custom renderers

Selects, multi-selects, and radio buttons accept a static option list or a provider with `load({ query, signal })`. A lookup-enabled select also uses `resolveSelected(ids, { signal })` to display saved IDs missing from the current results. Both calls can return labels, subtitles, and typed app data. The model stores values from the option records.

Choice slots can add app components before and after an option's text in the list, selected trigger, or chips. Use the rich layout to display subtitles. Enable `tree` for nested choices. A parent with a value is a selectable option as well as an expandable branch.

Use `createFormUI` once in a shared app module to set default widgets and named variants. A placement can supply its own `widget` to override either. The CLI can copy the complete implementations into the app. See [CLI reference](../cli.md#joinbud-forms).

## Widgets that load on first use

The text, textarea, telephone, file, checkbox and switch widgets are part of the code loaded with the page. The other built-in widgets (number, currency, date, select, multi-select, radio, rich text and matrix) load the first time a field of their kind renders. A form with only text fields never downloads the calendar or the markdown editor.

While a widget loads, its field shows the label, description and errors with a disabled placeholder in the control's place. To skip the placeholder, load the kinds a screen needs before it renders, for example from a route resolver:

::example forms-ui#preload

A synchronous server render such as `renderToString` cannot wait for a widget, so it emits the placeholder for any kind that has not loaded. Await `preloadFormWidgets()` once at server start to render every built-in widget on the server. A streaming render waits for the widget by itself.

A kind you replace through `createFormUI` never loads its built-in widget.

## Loading only the styles you use

`@joinbud/forms/ui/styles.css` contains the styles of every built-in widget. To load less, import the parts a screen renders. Always include `base.css`:

| Stylesheet                               | Needed for                                                                   |
| ---------------------------------------- | ---------------------------------------------------------------------------- |
| `@joinbud/forms/ui/styles/base.css`      | Field layout, labels, errors, buttons and repeatable rows                    |
| `@joinbud/forms/ui/styles/input.css`     | Text, textarea, telephone, number, currency, checkbox, switch, file and date |
| `@joinbud/forms/ui/styles/choice.css`    | Select, multi-select and radio, and the month and year menus of a date field |
| `@joinbud/forms/ui/styles/matrix.css`    | Matrix                                                                       |
| `@joinbud/forms/ui/styles/rich-text.css` | Rich text                                                                    |

```ts
import '@joinbud/forms/ui/styles/base.css';
import '@joinbud/forms/ui/styles/input.css';
```

## Headless usage

The core `@joinbud/forms` entry includes the signal model. `@joinbud/forms/react` includes the React bindings. These entries have no dependency on the optional UI or its stylesheet.
