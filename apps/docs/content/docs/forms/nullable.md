# Nullable

A nullable node is either `null` or one subtree built from its item descriptor, so a whole section of a form can be absent until the user adds it. A shipping address that defaults to the billing address is a typical case.

## When to use nullable

Use `nullable(item)` when the absence of a section is meaningful, and the section has its own controls when present: an optional address, an optional company profile, a contact method the customer hasn't picked yet.

If the value is a single nullable value edited by one control, such as a number input that may be empty, use `field<number | null>()` instead. A nullable field is simpler and has no branch node.

## Example

`branch()` returns the present subtree's node, or `null`. Setting a value builds the subtree; setting `null` removes it:

::example forms-shapes#nullable

Nullable composes with every other node kind. The contact preferences from the [overview](index.md#node-kinds) hold a nullable [variant](variant.md), so the preferred method is `null`, an email group or a phone group:

::example contact-fields#edit

## How nullable relates to other nodes

- The nullable node and its branch are separate nodes. The nullable node's value is the branch's value, or `null`, and its state summarizes the branch.
- Writing a new non-null value while a branch exists updates that branch in place, so its nodes and state survive. Only a change from or to `null` creates or disposes of the subtree.
- Validation paths skip the nullable layer: an issue at `['shipping', 'city']` lands on the city field inside the branch.

## Pitfalls

- Setting `null` disposes of the branch and everything in it. If the user may switch back, keep the old value yourself and write it back later, or the user has to start again.
- `branch()` is a signal. Read it again after a change rather than keeping the old result: the subtree you held may be disposed of.
- Use optional chaining on `branch()`, as in `shipping.branch()?.fields.city`, because TypeScript knows it may be `null`.

## API reference

- [`nullable`](/docs/api/forms/nullable)
- [`NodeFor`](/docs/api/forms/NodeFor)
