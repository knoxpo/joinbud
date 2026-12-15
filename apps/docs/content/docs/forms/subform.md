# Subforms

A subform is a descriptor that you define once and place in several parts of a form, or in several forms, where each placement gets its own nodes and state. Billing and delivery addresses that share one address shape are subforms.

## When to use a subform

Use `subform(item)` to make reuse visible: an address, a contact person or a line item that appears in several places. The descriptor holds no state; it only describes the shape. Every place that uses it builds its own nodes when the form is built, so editing one placement never affects another.

`subform` returns the descriptor you pass in, unchanged. Placing the same descriptor twice without it builds the same tree; the call documents that the shape is shared on purpose.

## Example

The address shape is placed twice. Editing the delivery city leaves the billing address clean:

::example forms-shapes#subform

The invoice on the [overview](index.md#structure-and-initial-value) places `subform(invoiceLine)` in an array, so every row is a fresh instance of the line shape.

## Adding rules to one placement

`validateWith` returns a new descriptor and leaves the original unchanged. Add a rule to one placement, and the others don't get it:

::example forms-shapes#subform-rule

Here `to` is validated and `from` is not, although both use `contactAddress`.

## How subforms relate to other nodes

- A subform is whatever its descriptor is: usually a [group](group.md), but any node kind works.
- Sharing a descriptor between forms is safe. Descriptors are frozen, and each `form()` call builds its own nodes.
- Values are never shared. Each placement starts from its own part of the initial value.

## Pitfalls

- Don't share nodes instead of descriptors. A node belongs to one form and one position; pass descriptors around, and read nodes from the form you built.
- Keep reusable descriptors in a module, next to the code that uses them. They are plain data and safe to export.

## API reference

- [`subform`](/docs/api/forms/subform)
- [`validateWith`](/docs/api/forms/validateWith)
- [`Shape`](/docs/api/forms/Shape)
