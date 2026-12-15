# Submitting

`submit(save)` validates the current revision of a form, calls your save function with the validated value, and accepts the saved values as the new baseline. This page covers that lifecycle, errors that only your server can detect, and the results you get back.

## The submit lifecycle

For the invoice from the [overview](index.md), `save` receives the summary produced by the root schema rather than the editable rows:

::example forms#submit

A submission goes through these steps:

```mermaid
sequenceDiagram
  participant App
  participant Form
  participant Rules
  participant Save as save function
  App->>Form: submit(save)
  Form->>Rules: validate the current revision
  Rules-->>Form: valid, with the output
  Form->>Save: save(output)
  Save-->>Form: resolves
  Form->>Form: accept the baseline, clear server errors
  Form-->>App: status valid
```

1. If another submission is still running, `submit` returns `'busy'` straight away. The `submitting` signal is true for the whole attempt, so you can disable the Save button with it.
2. Every applicable rule runs. If any fails, `submit` returns the `'invalid'` or `'failed'` result and never calls `save`.
3. `save` receives the root schema's output, or the form value if there is no root schema.
4. When `save` resolves, and the form is still on the revision that was validated, the form accepts the current values as its baseline: `dirty` and `modified` clear, and server errors are removed.

If the user edits the form while `save` runs, the save still completes, but `submit` returns `'superseded'` and keeps the old baseline. The newer edits stay dirty, ready for the next submission.

If `save` throws or rejects, `submit` rejects with the same error and the baseline stays as it was.

## Server errors

Some errors only your server can detect, such as a username that is already taken. Report them with `setServerErrors([{ message, path }])`. Each one appears on the node at `path`, like any other message:

::example form-controls#server-errors

A typical save function calls the API, reports any problems as server errors, and throws so the form keeps its baseline:

::example forms-lifecycle#submit-server

Each call to `setServerErrors` replaces the previous server errors. By default, an edit to the node an error belongs to clears that error, which is what the user expects after fixing a field. Pass `'successful-submit'` as the second argument to keep errors until the next successful save instead. Errors without a `path`, or with a path that matches no node, attach to the root and stay until they are replaced or a save succeeds.

`validate()` counts server errors as blocking, so it returns `'invalid'` while one is shown. `submit()` doesn't: it sends the values again so the server can check them, and clears the server errors when the save succeeds.

## Results

`submit` resolves with the same kinds of result as `validate()`, plus `'busy'`:

::example forms-lifecycle#results

| `status`       | What happened                                                         |
| -------------- | --------------------------------------------------------------------- |
| `'valid'`      | Saved; the form accepted the saved values                             |
| `'invalid'`    | Validation rejected the value; `save` was not called                  |
| `'failed'`     | A rule threw or timed out; `save` was not called                      |
| `'cancelled'`  | The `abortSignal` fired before validation or the save finished        |
| `'superseded'` | The form changed during validation or the save; the baseline was kept |
| `'busy'`       | Another submission was still running                                  |

Passing `{ abortSignal }` stops the form from waiting, but it can't stop work your save function has already started. Pass the same signal to your own requests if they should stop too.

## Pitfalls

- Server errors set inside `save` are cleared when the save succeeds. Throw after setting them, as the example does, so they stay.
- A rejected `save` rejects `submit`. Catch the error where you call `submit`, or inside `save`.
- With React, [`handleSubmit`](react-bindings.md#submitting-from-react) calls `submit` for you and focuses the first invalid field.

## API reference

- [`FormActions`](/docs/api/forms/FormActions)
- [`ServerIssue`](/docs/api/forms/ServerIssue), [`FormIssue`](/docs/api/forms/FormIssue)
- [`ValidationResult`](/docs/api/forms/ValidationResult), [`ValidationOptions`](/docs/api/forms/ValidationOptions)
