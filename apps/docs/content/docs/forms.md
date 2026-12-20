# Forms

`@joinbud/forms` builds editable forms as a tree of signal-backed nodes. Every field, group and collection is independently addressable, tracks its own dirty, touched and validation state, and keeps its identity when rows are moved or reconciled. Validation uses [Standard Schema](https://standardschema.dev), so you can bring any compatible schema library.

## Describing a form

A form has a **structure**, built from descriptors, and an **initial value** factory:

| Descriptor              | Describes                                                          |
| ----------------------- | ------------------------------------------------------------------ |
| `field<T>()`            | One atomic value, including object- or array-valued fields         |
| `group({ ... })`        | Named child controls, exposed under `.fields`                      |
| `array(item)`           | An ordered, dynamic list of controls                               |
| `record(item)`          | A dictionary of controls keyed by string                           |
| `tuple([a, b])`         | Fixed, heterogeneous positions                                     |
| `nullable(item)`        | `null` or a subtree                                                |
| `variant(key, { ... })` | One of several groups, selected by a string discriminator          |
| `subform(item)`         | Reuse a descriptor; each placement gets fresh identities and state |

`form({ structure, initialValue })` constructs the root. The initial value is a factory, so each form owner gets fresh data. TypeScript infers the node types from the structure, and you can annotate the factory with your own model type.

```ts
import { array, field, form, group } from '@joinbud/forms';

const structure = group({ customer: field<string>(), tags: array(field<string>()) });
const invoice = form({ structure, initialValue: () => ({ customer: '', tags: [] }) });
invoice.fields.customer.setValue('Acme', { source: 'user' });
```

Mark passwords and other confidential values with `field({ sensitive: true })`. A form containing a sensitive field refuses to produce a snapshot, so the value never ends up in serialized state.

## Node state

Every node exposes signals for its state: `value`, `dirty`, `modified`, `touched`, `status`, `valid`, `invalid`, `pending` and `errors`.

| Operation                                    | `dirty`    | `modified`                       | `touched` |
| -------------------------------------------- | ---------- | -------------------------------- | --------- |
| User edits, then restores the original value | Stays true | Becomes false                    | Preserved |
| Program edits or loads data                  | Preserved  | Compared with the accepted value | Preserved |
| Successful save, or `commitBaseline()`       | Cleared    | Cleared                          | Preserved |
| `reset()`                                    | Cleared    | Cleared                          | Cleared   |

Pass `{ source: 'user' }` to `setValue` for edits that come from the user; program edits only affect `modified`. The React bindings mark their writes as user edits for you.

`status` is one of `'valid'`, `'invalid'`, `'pending'`, `'unvalidated'` or `'disabled'`. Disabling a node with `setDisabled` removes it from local validation, while `setReadonly` and `setHidden` only affect presentation.

## Collections

Arrays offer `append`, `prepend`, `insert`, `removeAt`, `remove`, `move`, `swap`, `replaceAt`, `replaceAll`, `clear` and `reconcile`. Moves and swaps keep each row's handle and interaction state. `reconcile(values, { key })` matches rows by a unique business key and keeps matched rows, which is the right way to merge data loaded from a server. Replacing rows creates fresh handles, and using a removed handle throws `FORM_NODE_DISPOSED`.

## Validation

Attach rules to any node with `validateWith(shape, schema)`, or validate the whole form by passing `schema` to `form`. A root schema can also transform the value: its output becomes the submitted value while the form keeps the editable input.

Choose when automatic validation runs with the `mode` option: `'change'`, `'blur'` or `'submit'`, optionally with `debounceMs`. Automatic validation runs only while the form is active, so call `activate()` when the editor mounts and `deactivate()` when it leaves. `validate()` and `submit()` work at any time.

Edits immediately supersede validation that is still running, so late results from an earlier revision never attach to the current fields. Each rule settles independently, so one slow rule does not hold back the others.

Server errors go through `setServerErrors([{ message, path }])`. By default, an edit to the affected field clears its server error.

## Submitting

`submit(save)` validates the current revision, blocks duplicate submissions while it runs and calls `save` with the validated (and possibly transformed) value. If the form is still on that revision when `save` succeeds, the form accepts it as its new baseline and `dirty` clears.

The following example edits invoice rows, reconciles them by SKU and submits the total computed by the root schema:

::example forms

Optional branches, dictionaries and fixed tuples work the same way:

::example contact-fields

## React bindings

`@joinbud/forms/react` connects nodes to native controls. `useField(node)` subscribes a component to one node and returns a binding with the value, the control's accessible attributes, an `errorId` for the message element and the current `messages`. Input helpers turn the binding into props:

| Helper                                              | Control                                   |
| --------------------------------------------------- | ----------------------------------------- |
| `useTextInput(binding)`                             | Text, date or password input              |
| `useNumberInput(binding)`                           | Number input for a `number \| null` field |
| `checkboxInput(binding)`                            | Checkbox for a boolean field              |
| `radioInput(binding, option)`                       | One radio option for a string field       |
| `selectInput(binding)`, `multiSelectInput(binding)` | Native select                             |
| `fileInput(binding)`                                | File input for a `File[]` field           |

`handleSubmit(form, save)` returns an `onSubmit` handler that validates, saves and focuses the first invalid mounted field.

::example form-controls

## Snapshots

`snapshot()` serializes the form's plain data, node IDs and interaction flags. Pass it as the `snapshot` option when constructing the form elsewhere, for example in the browser after server rendering, to keep the same logical identities. `restore(snapshot)` applies a snapshot to a live form with the same root.

## API reference

- [`form`](/docs/api/forms/form), [`FormOptions`](/docs/api/forms/FormOptions), [`FormActions`](/docs/api/forms/FormActions), [`FormNode`](/docs/api/forms/FormNode)
- [`field`](/docs/api/forms/field), [`group`](/docs/api/forms/group), [`array`](/docs/api/forms/array), [`record`](/docs/api/forms/record), [`tuple`](/docs/api/forms/tuple), [`nullable`](/docs/api/forms/nullable), [`variant`](/docs/api/forms/variant), [`subform`](/docs/api/forms/subform)
- [`validateWith`](/docs/api/forms/validateWith), [`ArrayControls`](/docs/api/forms/ArrayControls), [`ServerIssue`](/docs/api/forms/ServerIssue)
- [`useField`](/docs/api/forms/react/useField), [`useTextInput`](/docs/api/forms/react/useTextInput), [`handleSubmit`](/docs/api/forms/react/handleSubmit)
