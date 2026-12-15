# Variants

A variant is a node that holds one of several groups at a time, where a discriminator field in the value says which group is active. A payment method that is either a card or a bank transfer is a variant.

## When to use a variant

Use `variant(key, { ... })` when different choices need different fields: card number and expiry for a card, an IBAN for a bank transfer. Each choice is a [group](group.md), and TypeScript sees the value as a discriminated union.

If the choices share their fields and differ only in a value, use a plain field for the choice instead.

## Example

The first argument names the discriminator, and every branch group includes that field with a literal type. `branch()` returns the active group's node:

::example forms-shapes#variant

`branch()` is typed as a union of the branch nodes. Narrow it with a check on its fields, such as `'iban' in branch.fields`, before you use a branch's own fields.

## Switching branches

Write the variant's value with a new discriminator to switch. The old branch and everything in it is disposed of, and a new group is built for the new branch. Writing a value with the same discriminator updates the current branch in place.

A discriminator that matches no branch throws `Unknown form branch`.

## How variants relate to other nodes

- Every branch is a group, so everything on the [Groups](group.md) page applies to it.
- Wrap a variant in [`nullable`](nullable.md) when no choice is a valid state, as the contact preferences on the [overview](index.md#node-kinds) do.
- Validation paths skip the variant layer: an issue at `['payment', 'iban']` lands on the IBAN field of the active branch.
- To validate one branch differently, attach a rule to that branch's group or fields with [`validateWith`](validation.md#rules-on-nodes). Only the active branch is validated, because the inactive branches have no nodes.

## Pitfalls

- Switch branches through the variant node, not by editing the discriminator field inside the branch. TypeScript prevents the second, because each branch's discriminator has a single literal type.
- Switching disposes of the old branch's values and state. Keep the old value yourself if the user may switch back.
- Each branch's group must include the discriminator field, with every other key in its value. A value with missing or extra keys for its branch throws.

## API reference

- [`variant`](/docs/api/forms/variant)
- [`NodeFor`](/docs/api/forms/NodeFor)
