# Forms

`@joinbud/forms` builds editable forms as a tree of signal-backed nodes. Every field, group and collection is independently addressable, tracks its own dirty, touched and validation state, and keeps its identity when rows are moved or reconciled. Validation uses [Standard Schema](https://standardschema.dev), so you can bring any compatible schema library.

A form is state, so it lives outside your components, in a module or a [service](dependency-injection.md). Here is a billing form with two fields:

::example form-controls#model

A component binds to one field with `useField`, and spreads the props returned by an input helper onto a native control. The label, the input and its error message are linked for you. Without React, every node is a set of signals you read and write directly:

::tabs React=form-controls#field | Without React=form-controls#headless

The rest of this page explains the pieces: how to describe a form, what state each node tracks, and how validation and submission work.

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

An invoice, for example, has a customer and a list of lines. The line shape is described once and reused for every row:

::example forms#structure

`form({ structure, initialValue })` constructs the root. The initial value is a factory, so each form owner gets fresh data. TypeScript infers the node types from the structure. The optional `schema` validates the whole form; this one also turns the editable rows into the summary that is saved (see [Submitting](#submitting)):

::example forms#create

Optional branches, dictionaries and fixed tuples are described the same way. A customer's contact preferences might hold either an email address or a phone number, or nothing yet, plus free-form labels and office hours. (`emailAddress` is a field with its own rule, shown under [Validation](#validation).)

::example contact-fields#shape

Mark passwords and other confidential values with `field({ sensitive: true })`. A form containing a sensitive field refuses to produce a snapshot, so the value never ends up in serialized state.

## Node state

Every node exposes signals for its state: `value`, `dirty`, `modified`, `touched`, `status`, `valid`, `invalid`, `pending` and `errors`. Reach a node through `.fields` on groups and `.at(index)` on arrays, and write it with `setValue`:

::example forms#edit

`dirty` answers "has the user changed anything?", while `modified` answers "does the value differ from the saved one?". They differ when the user changes a value and then changes it back:

| Operation                                    | `dirty`    | `modified`                       | `touched` |
| -------------------------------------------- | ---------- | -------------------------------- | --------- |
| User edits, then restores the original value | Stays true | Becomes false                    | Preserved |
| Program edits or loads data                  | Preserved  | Compared with the accepted value | Preserved |
| Successful save, or `commitBaseline()`       | Cleared    | Cleared                          | Preserved |
| `reset()`                                    | Cleared    | Cleared                          | Cleared   |

Pass `{ source: 'user' }` to `setValue` for edits that come from the user; program edits only affect `modified`. The React bindings mark their writes as user edits for you.

`status` is one of `'valid'`, `'invalid'`, `'pending'`, `'unvalidated'` or `'disabled'`. Disabling a node with `setDisabled` removes it from local validation, while `setReadonly` and `setHidden` only affect presentation.

## Collections

Arrays offer `append`, `prepend`, `insert`, `removeAt`, `remove`, `move`, `swap`, `replaceAt`, `replaceAll`, `clear` and `reconcile`. Moves and swaps keep each row's handle and interaction state.

`reconcile(values, { key })` matches rows by a unique business key and keeps matched rows, which is the right way to merge data loaded from a server. Here the server returns the invoice lines in a new order, with one new line; the desk row the user edited survives, still marked as touched:

::example forms#reconcile

Replacing rows creates fresh handles, and using a removed handle throws `FORM_NODE_DISPOSED`.

Records add `put` for new keys, and records, tuples and arrays all list their child nodes in `controls()`:

::example contact-fields#edit

## Validation

Attach rules to any node with `validateWith(shape, schema)`, or validate the whole form by passing `schema` to `form`. A rule on a node reports its messages on that node, which is where the React bindings display them:

::example contact-fields#rule

A root schema can also transform the value: its output becomes the submitted value while the form keeps the editable input.

Choose when automatic validation runs with the `mode` option: `'change'`, `'blur'` or `'submit'`, optionally with `debounceMs`. Automatic validation runs only while the form is active, so call `activate()` when the editor mounts and `deactivate()` when it leaves. `validate()` and `submit()` work at any time.

Edits immediately supersede validation that is still running, so late results from an earlier revision never attach to the current fields. Each rule settles independently, so one slow rule does not hold back the others.

Errors that only your server can detect, such as a duplicate account, go through `setServerErrors([{ message, path }])`. They appear on the field at `path` like any other message:

::example form-controls#server-errors

By default, an edit to the affected field clears its server error.

## Submitting

`submit(save)` validates the current revision, blocks duplicate submissions while it runs and calls `save` with the validated (and possibly transformed) value. For the invoice above, `save` receives the summary produced by the root schema rather than the editable rows:

::example forms#submit

If the form is still on that revision when `save` succeeds, the form accepts it as its new baseline and `dirty` clears.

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

`handleSubmit(form, save)` returns an `onSubmit` handler that validates, saves and focuses the first invalid mounted field. Completing the billing form from the top of this page:

::example form-controls#submit

## Snapshots

`snapshot()` serializes the form's plain data, node IDs and interaction flags. Pass it as the `snapshot` option when constructing the form elsewhere, for example in the browser after server rendering, to keep the same logical identities. `restore(snapshot)` applies a snapshot to a live form with the same root.

## API reference

- [`form`](/docs/api/forms/form), [`FormOptions`](/docs/api/forms/FormOptions), [`FormActions`](/docs/api/forms/FormActions), [`FormNode`](/docs/api/forms/FormNode)
- [`field`](/docs/api/forms/field), [`group`](/docs/api/forms/group), [`array`](/docs/api/forms/array), [`record`](/docs/api/forms/record), [`tuple`](/docs/api/forms/tuple), [`nullable`](/docs/api/forms/nullable), [`variant`](/docs/api/forms/variant), [`subform`](/docs/api/forms/subform)
- [`validateWith`](/docs/api/forms/validateWith), [`ArrayControls`](/docs/api/forms/ArrayControls), [`ServerIssue`](/docs/api/forms/ServerIssue)
- [`useField`](/docs/api/forms/react/useField), [`useTextInput`](/docs/api/forms/react/useTextInput), [`handleSubmit`](/docs/api/forms/react/handleSubmit)
