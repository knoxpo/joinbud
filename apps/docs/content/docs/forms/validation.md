# Validation

Forms validate with Standard Schema rules that you attach to individual nodes or to the whole form, and each issue is shown on the node it belongs to. Any library that implements [Standard Schema](https://standardschema.dev), such as Zod, Valibot or ArkType, works, and so does a hand-written object.

## Writing a rule

A rule is any object with a `~standard` property, as Standard Schema defines it. The examples on this page use a small helper that builds one from a check and a message, so they need no schema library:

::example forms-lifecycle#rule

## Rules on nodes

`validateWith(shape, schema)` returns a copy of the descriptor that carries the rule. Its messages appear in that node's `errors`, which is where the [React bindings](react-bindings.md) display them:

::example contact-fields#rule

Attach rules at the level they describe. A rule on a field checks that field; a rule on an [array](array.md) can check the list as a whole, such as "at least one parcel":

::example forms-lifecycle#rules

A node can carry several rules: call `validateWith` again on its result. Each rule runs on its own and settles its node independently, so a slow rule never holds back a fast one.

## A rule for the whole form

Pass `schema` to `form()` to validate the whole value. A root schema can also transform it: its output becomes the value that `submit()` passes to your save function, while the form keeps the editable input. Here the invoice's schema checks the lines and turns them into a summary:

::example forms#create

Issues with a `path` attach to the node at that path, so a root schema can still put messages next to fields. Issues without a path, or with a path that matches no node, attach to the root. Replace the root schema later with `setSchema(schema)`.

## Status

A node's `status` combines its own rules with its children's statuses, from highest precedence to lowest:

| Status          | Meaning                                                            |
| --------------- | ------------------------------------------------------------------ |
| `'disabled'`    | The node, or every child, is disabled and has no issues of its own |
| `'pending'`     | A rule on this node or a descendant is running                     |
| `'invalid'`     | This node or a descendant has an issue                             |
| `'unvalidated'` | A rule has not run since the last edit                             |
| `'valid'`       | Every applicable rule passed, or there are none                    |

A node without rules starts `'valid'`; a node with rules starts `'unvalidated'`. Each validation run moves through these states:

```mermaid
stateDiagram-v2
  [*] --> unvalidated
  unvalidated --> pending: validate
  pending --> valid: rules pass
  pending --> invalid: rules fail
  pending --> unvalidated: edit or cancel
  valid --> unvalidated: edit
  invalid --> unvalidated: edit
  unvalidated --> disabled: setDisabled
  disabled --> unvalidated: re-enable
```

A rule that throws, or that runs past the timeout, makes its node invalid with an issue whose `source` is `'system'`. The validation result then has the status `'failed'` instead of `'invalid'`.

## When validation runs

`validate()` and `submit()` run every applicable rule whenever you call them. To validate automatically as the user works, choose a `mode`:

| `mode`     | Validates                                                  |
| ---------- | ---------------------------------------------------------- |
| `'change'` | After each edit                                            |
| `'blur'`   | After a node is marked touched                             |
| `'submit'` | Only when you call `validate()` or `submit()`; the default |

`debounceMs` delays automatic runs. Automatic validation only runs while the form is active: call `activate()` when the editor mounts and `deactivate()` when it leaves, which also cancels a run in progress.

::example forms-lifecycle#modes

Every edit advances the form's revision, cancels a run in progress and resets the results of every rule in the form. Late results from an older revision are discarded, so a slow check can never put a message on a row that has since moved.

::demo data-form-validation Choose a mode, then edit while the slow username check runs. An edit to either field stops the check and resets both results. In the submit mode nothing runs until you call validate(), and an edit makes that call return superseded.

## Rules that read other state

A rule can read [signals](../signals/index.md), for example a setting that makes a field required. Pass a function that reads them as the third argument of `validateWith`. While the form is active, a change to that state marks the rule's node unvalidated, and the next run uses the new state:

::example forms-lifecycle#dependencies

## Validation results

`validate(options)` resolves with a result rather than throwing:

| `status`       | Meaning                                                     |
| -------------- | ----------------------------------------------------------- |
| `'valid'`      | Every rule passed; `value` holds the root schema's output   |
| `'invalid'`    | A rule rejected the value; `issues` lists every issue       |
| `'failed'`     | A rule threw or timed out; `issues` includes those failures |
| `'cancelled'`  | The `abortSignal` fired, or the form was deactivated        |
| `'superseded'` | An edit or a newer run replaced this one                    |

Each issue carries its `message`, `code`, `path`, the `nodeId` it attached to and the `revision` it describes. Pass `timeoutMs` to change the default timeout of 10 seconds, and `abortSignal` to stop waiting.

## Pitfalls

- Validation results are reset by any edit anywhere in the form. After the user changes one field, earlier messages on other fields disappear until the next run. Use `mode: 'change'` or `'blur'` so a new run follows, or validate again yourself.
- Automatic modes do nothing until you call `activate()`.
- Rules attached with `validateWith` skip disabled nodes, but a root schema receives the whole value, disabled parts included.
- Only the root schema's output reaches `submit()`. A node rule's transformed output is ignored; the form always keeps the editable input.

## API reference

- [`validateWith`](/docs/api/forms/validateWith)
- [`FormOptions`](/docs/api/forms/FormOptions), [`FormStatus`](/docs/api/forms/FormStatus), [`FormIssue`](/docs/api/forms/FormIssue)
- [`ValidationOptions`](/docs/api/forms/ValidationOptions), [`ValidationResult`](/docs/api/forms/ValidationResult)
