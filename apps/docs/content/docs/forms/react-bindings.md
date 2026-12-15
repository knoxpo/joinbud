# React bindings

`@joinbud/forms/react` connects form nodes to native controls, with labels, error messages and accessibility attributes linked for you. The form itself stays outside React; components bind to the nodes they display and re-render only when those nodes change.

## Binding a field

`useField(node)` subscribes a component to one node and returns a binding. The node publishes everything the binding needs as one snapshot, so each bound control holds a single subscription:

| Member     | Meaning                                                                     |
| ---------- | --------------------------------------------------------------------------- |
| `value`    | The node's current value                                                    |
| `control`  | `id`, `disabled`, `hidden`, `aria-invalid`, `aria-describedby` and `onBlur` |
| `errorId`  | The ID to put on the element that shows the messages                        |
| `messages` | The messages of the node's own issues                                       |
| `write(v)` | Writes a user edit, unless the node is disabled, read-only or disposed of   |

An input helper turns the binding into props for a native control. Put `control.id` on the label and `errorId` on the message element, and the three are linked:

::example form-controls#field

`onBlur` marks the node touched, and `write` passes `{ source: 'user' }`, so the node's `dirty` and `touched` state work without extra code.

## Input helpers

| Helper                        | Control                             | Field type       |
| ----------------------------- | ----------------------------------- | ---------------- |
| `useTextInput(binding)`       | Text, email, date or password input | `string`         |
| `useNumberInput(binding)`     | Text input with a decimal keyboard  | `number \| null` |
| `checkboxInput(binding)`      | Checkbox                            | `boolean`        |
| `radioInput(binding, option)` | One radio option                    | `string`         |
| `selectInput(binding)`        | Single select                       | `string`         |
| `multiSelectInput(binding)`   | Multiple select                     | `string[]`       |
| `fileInput(binding)`          | File input                          | `File[]`         |

`useTextInput` keeps text local while an input method editor composes a character, and writes when composition ends. `useNumberInput` writes `null` while the text is empty or not a number yet, and keeps what the user typed on screen. Both are hooks, so call them at the top level of the component.

The other helpers are plain functions:

::example forms-inputs#choices

For a control with no helper, read `binding.value` and call `binding.write`:

::example forms-inputs#custom

## Lists of rows

Render the rows of an [array](array.md) from its `controls` signal, and key each row by its node's `id`. The ID moves with the row, so React keeps each row's component state, focus and input text when rows are reordered:

::example forms-inputs#rows

`useSignalValue` comes from `@joinbud/react`. It re-renders the list when rows are added, removed or moved, while each row re-renders only for its own fields.

## Submitting from React

`handleSubmit(form, save, finish?)` returns an `onSubmit` handler for a `<form>` element. It prevents the browser's submission, calls [`submit(save)`](submitting.md), and when validation fails, focuses the first mounted control whose node has an issue. Closed `<details>` elements around that control are opened first, and disabled or hidden controls are skipped. `finish` receives the result:

::example form-controls#submit

## Pitfalls

- Create forms in a module or a [service](../dependency-injection/index.md), never during render. A form built in a component body is rebuilt, with fresh IDs and lost edits, every time the component renders.
- Automatic validation needs an active form. Call `activate()` when the editor mounts, for example in an effect or in a service's activation hook, and `deactivate()` when it leaves. See [Validation](validation.md#when-validation-runs).
- `handleSubmit` doesn't turn an error from `save` into a result. A rejecting `save` is reported to the page's global `error` event and `finish` is not called. Catch errors inside `save` if your API can fail, or call `submit` yourself, as shown in [Submitting](submitting.md#server-errors).
- `fileInput` leaves the native input uncontrolled, and `File` values can't go into a [snapshot](state.md#snapshots).

## API reference

- [`useField`](/docs/api/forms/react/useField), [`useTextInput`](/docs/api/forms/react/useTextInput), [`useNumberInput`](/docs/api/forms/react/useNumberInput)
- [`checkboxInput`](/docs/api/forms/react/checkboxInput), [`radioInput`](/docs/api/forms/react/radioInput), [`selectInput`](/docs/api/forms/react/selectInput), [`multiSelectInput`](/docs/api/forms/react/multiSelectInput), [`fileInput`](/docs/api/forms/react/fileInput)
- [`handleSubmit`](/docs/api/forms/react/handleSubmit)
