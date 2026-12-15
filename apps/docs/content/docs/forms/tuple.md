# Tuples

A tuple is a node with a fixed number of positions, where each position has its own descriptor and type, like a TypeScript tuple type. A weight with its unit, a start and end time, or a latitude and longitude pair are tuples.

## When to use a tuple

Use `tuple([a, b])` when a value is an ordered pair (or triple) with a fixed length and the positions mean different things. If the items are all alike and the list can grow, use an [array](array.md). If the parts deserve names, a [group](group.md) is usually clearer.

## Example

`controls()` returns the position nodes in order, each with its own type:

::example forms-shapes#tuple

TypeScript infers a literal such as `[2.5, 'kg']` as an array, not a pair. Add a type assertion in the initial value, as the example does, or annotate the factory's return type.

## How tuples relate to other nodes

- A tuple's value is an array of its positions' values, and its `dirty`, `touched` and `status` summarize them.
- Unlike an [array](array.md), a tuple has no `append`, `move` or `remove`. Its positions are created with the tuple and live as long as it does.
- In validation issue paths, positions appear as numbers, for example `['weight', 1]` for the unit.

## Pitfalls

- `setValue` must receive exactly as many items as the tuple has positions. Any other length throws `Invalid ordered form shape`.
- Use a tuple only for short, fixed shapes. Readers of your code see `controls()[1]` rather than a name, so a group with named fields is often easier to follow.

## API reference

- [`tuple`](/docs/api/forms/tuple)
- [`NodeFor`](/docs/api/forms/NodeFor)
