# joinbud forms

Copy editable Form UI widgets into the app.

```sh
joinbud forms init
joinbud forms add <kind> [--as NAME]
```

## Flags

| Flag        | Effect                                                           |
| ----------- | ---------------------------------------------------------------- |
| `--as NAME` | Add a named widget, selected by a descriptor's `variant` setting |

## Behaviour

Run these commands in a React application with `@joinbud/forms` installed. [`joinbud add forms`](features.md) installs it and runs `init`. `init` creates a shared Form UI entry and a project stylesheet. `add` copies the widget implementation and its styles into the app.

The commands put widget source and styles under `src/form-ui/widgets` and manage registrations in `src/form-ui/registry.generated.ts`. Import from `src/form-ui/index.ts` to use the shared preset. An unnamed widget overrides its kind across the preset. A named widget is selected by its descriptor's `variant` setting. The custom starter includes a local value type and renderer to adapt.

The copied code belongs to the application. Repeating a generation command preserves edits to its files. See [Form UI](../forms/form-ui.md) for bindings and array rows.

## Examples

```sh
joinbud forms init
joinbud forms add select
joinbud forms add select --as customer-picker
joinbud forms add custom --as date-range
```

## Exit status

0 when the files were written, non-zero otherwise.
