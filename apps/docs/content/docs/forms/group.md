# Groups

A group is a node with a fixed set of named children, like the properties of an object, and it is the most common container in a form. Most forms have a group at the root.

## When to use a group

Use `group({ ... })` when the keys are known when you write the code: the fields of a profile, the lines of an address, the settings of an account. If the keys are data that the user can add or remove, use a [record](record.md) instead.

## Example

Reach the children through `.fields`. The group's own value is assembled from its children's values, so it always matches them:

::example forms-shapes#group

`patchValue` updates only the keys you pass. It works on nested groups too: `form.patchValue({ address: { city: 'York' } })` changes the city and leaves the street alone. Arrays inside a patch are replaced as a whole.

`setValue` on a group replaces its whole value, and requires every key. A missing or unknown key throws.

## How groups relate to other nodes

- A group can hold any node kind: fields, arrays, other groups, records and so on. Each key becomes a child node.
- Every [variant](variant.md) branch is a group, which includes the discriminator field.
- To reuse a group in several places, place it more than once, optionally marked with [`subform`](subform.md).
- A group's `dirty`, `touched` and `status` summarize its children; its `errors` hold only issues reported for the group itself, for example by a rule that compares two fields. See [Validation](validation.md).

## Pitfalls

- The model keys sit under `.fields`, never directly on the node. That keeps names such as `value`, `reset` or `status` free for your data: `profile.fields.status` is your field, while `profile.status` is the group's validation status.
- Writing a group value that changes an array inside it rebuilds that array's rows. Edit rows through the [array](array.md) methods to keep their identity and state.

## API reference

- [`group`](/docs/api/forms/group)
- [`NodeFor`](/docs/api/forms/NodeFor)
