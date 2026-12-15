# Fields

A field is a leaf of the form tree: one node that holds one value, which you read and replace as a whole. Strings, numbers, booleans and dates are fields, and so is any object or array you want to edit as a single value.

## When to use a field

Use `field<T>()` for every value a single control edits: a text input, a checkbox, a select, a date picker. Also use it when a value is an array or object but the user edits it as one thing, such as the selected options of a multi-select or a file list.

The type parameter is the editable type. The form can't infer it from the initial value, so write it out: `field<number | null>()` for a number input that may be empty.

## Example

A signup form is a group of fields. `interests` holds a list, but it is still one field, edited by one multi-select:

::example forms-shapes#field

A field has the state every node has (see [Node state](state.md)): `value`, `dirty`, `touched`, `status`, `errors` and the others. It has no children, so there is no `.fields`, `.at()` or `.controls()`.

## Sensitive fields

Pass `{ sensitive: true }` for passwords, card numbers and other values that must never be written down. A form that contains a sensitive field refuses to create a [snapshot](state.md#snapshots): `snapshot()` throws instead of serializing the value.

## How fields relate to other nodes

- A field is always a leaf. Containers such as [groups](group.md) and [arrays](array.md) hold fields; a field never holds nodes.
- `field<string[]>()` and `array(field<string>())` both hold a list of strings. The field is one node with one `dirty` and `touched` flag for the whole list. The array has a node per item, with its own state and identity, and methods such as `append` and `move`. Choose the field when one control edits the list, and the array when each item has its own control.
- Attach a rule to a field with [`validateWith`](validation.md#rules-on-nodes). The rule's messages appear in that field's `errors`.

## Pitfalls

- `setValue` compares the new value with the current one by content. Writing an equal value does nothing, so it doesn't mark the field dirty either.
- Treat field values as read-only. Build a new value instead of changing the old one, as the example does with `[...interests.value(), 'product-updates']`. In development and in tests, plain objects and arrays that the form hands out are frozen, so a mutation throws. A production build (`NODE_ENV=production`) skips the freeze for speed, and a mutation there would silently corrupt the snapshot.
- Snapshots accept only plain data. A field that holds a `File`, a `Date` or a class instance works while editing, but `snapshot()` throws for it.

## API reference

- [`field`](/docs/api/forms/field)
- [`FormNode`](/docs/api/forms/FormNode)
- [`EditOptions`](/docs/api/forms/EditOptions)
