# Forms

`@joinbud/forms` builds an editable form as a tree of nodes, where every field, group and list keeps its own value, state and identity. Each node is made of [signals](../signals/index.md), so you read its state like any other signal and React components re-render only for the nodes they use. Validation uses [Standard Schema](https://standardschema.dev), so you can bring any compatible schema library.

A form is state, so it lives outside your components, in a module or a [service](../dependency-injection/index.md). Here is a billing form with two fields:

::example form-controls#model

A component binds to one field with `useField`, and spreads the props returned by an input helper onto a native control. The label, the input and its error message are linked for you. Without React, every node is a set of signals you read and write directly:

::tabs React=form-controls#field | Without React=form-controls#headless

This page explains the model: how a form is built from nodes, and how their state moves through the tree. The pages in this section cover each kind of node and each stage of a form's life.

```layers The parts of a form
# Your interface | React components, or any code that reads signals
- [Bindings](react-bindings.md): Connect a node to a native control, with its label, state and messages
- [Interface kit](form-ui.md): Ready-made React fields and editors
# * form() | The root node, which owns the whole tree
- [State](state.md): Baseline, reset and snapshots
- [Validation](validation.md): Runs the rules and puts each issue on its node
- [Submitting](submitting.md): Validates, calls your save function and accepts the saved values
# Containers | Nodes that hold other nodes
- [Group](group.md): Named children
- [Array](array.md): Rows that can grow, shrink and move
- [Record](record.md): Children whose keys are data
- [Tuple](tuple.md): A fixed number of positions
- [Nullable](nullable.md): Null, or one subtree
- [Variant](variant.md): One of several groups
# Fields | The leaves, each with one value
- [Field](field.md): A text, a number, or an object or list that one control edits as a whole
```

## Structure and initial value

You describe a form with two things:

- a **structure**, built from descriptors such as `group`, `array` and `field`, that says which nodes exist;
- an **initial value** factory that returns the data to start with.

An invoice, for example, has a customer and a list of lines. The line shape is described once and reused for every row:

::example forms#structure

`form({ structure, initialValue })` builds the tree. The initial value is a factory, so each owner of the form starts from fresh data. TypeScript infers every node's type from the structure, so `invoice.fields.lines.at(0).fields.quantity` is known to hold a number.

The structure is explicit because the value alone can't say what you mean. An empty array could be a list of rows or one value that happens to be a list, and `null` could hide a whole address group. The descriptor decides.

## The form tree

Each descriptor becomes one node when the form is built. Container nodes (groups, arrays, records, tuples, nullable branches and variants) hold child nodes. Fields are the leaves. An order with line items is a group named `order`. It holds a `customer` field and a `lines` array, and each row of the array is a group with a `product` and a `quantity` field.

The form you get back from `form()` is the root node, with extra methods such as `validate()` and `submit()`. You reach the others from it: `.fields` on a group, `.at(index)` on an array, `.controls()` on records and tuples, and `.branch()` on nullable branches and variants.

Every node has an `id` that stays the same for as long as the node lives, even when its row moves. Use it as a React key.

## How state flows

Every node exposes the same signals, whatever its kind: `value`, `dirty`, `modified`, `touched`, `status`, `errors` and a few more, described in [Node state](state.md). Some of them are computed from the children, and some are passed down from the parents:

::demo data-form-tree Edit a field and watch which nodes report it. Dirty, modified, touched and an invalid status move up to every ancestor and leave the sibling row alone. Disabling the list moves down to every row in it.

- **Up from the leaves:** a container's `value` is assembled from its children's values. `dirty`, `touched` and `modified` are true when they are true for the node or any descendant. `status` combines the node's own validation with its children's statuses, so one invalid field makes every ancestor invalid.
- **Down from the root:** `disabled`, `readonly` and `hidden` are true when they are set on the node or any ancestor. Disable a list and every row in it is disabled.
- **Not propagated:** `errors` holds only the messages that belong to the node itself. To find out whether anything below is wrong, read `status` or `invalid`.

Here a user edits one quantity. The row, the list and the form all become dirty, while the other row stays clean:

::example forms-lifecycle#tree

## Node kinds

Pick the descriptor that matches how the data is edited:

| Descriptor              | Builds                                                       | Page                    |
| ----------------------- | ------------------------------------------------------------ | ----------------------- |
| `field<T>()`            | A leaf holding one value, even an object or array            | [Fields](field.md)      |
| `group({ ... })`        | Named children, under `.fields`                              | [Groups](group.md)      |
| `array(item)`           | An ordered list of rows that can grow, shrink and move       | [Arrays](array.md)      |
| `record(item)`          | A dictionary whose keys are data                             | [Records](record.md)    |
| `tuple([a, b])`         | A fixed number of positions, each with its own type          | [Tuples](tuple.md)      |
| `nullable(item)`        | `null`, or one subtree                                       | [Nullable](nullable.md) |
| `variant(key, { ... })` | One of several groups, picked by a discriminator field       | [Variants](variant.md)  |
| `subform(item)`         | The same descriptor placed again, with fresh nodes and state | [Subforms](subform.md)  |

Descriptors nest freely. A customer's contact preferences might hold an email address or a phone number, or nothing yet, plus free-form labels and office hours. (`emailAddress` is a field with its own rule, shown in [Validation](validation.md).)

::example contact-fields#shape

## Working with forms

- [Node state](state.md): dirty, modified and touched, disabled and read-only nodes, reset, baselines and snapshots.
- [Validation](validation.md): rules on nodes and on the whole form, statuses, and when validation runs.
- [Submitting](submitting.md): the submit lifecycle, server errors and results.
- [React bindings](react-bindings.md): `useField`, the input helpers and `handleSubmit`.

## React bindings

`@joinbud/forms/react` connects nodes to native controls. `useField(node)` subscribes a component to one node and returns a binding with its value, the accessible attributes for the control and the node's messages. Input helpers such as `useTextInput`, `checkboxInput` and `selectInput` turn the binding into props, and `handleSubmit` connects a `<form>` element to `submit()`. See [React bindings](react-bindings.md) for every helper.

## API reference

- [`form`](/docs/api/forms/form), [`FormOptions`](/docs/api/forms/FormOptions), [`FormActions`](/docs/api/forms/FormActions), [`FormNode`](/docs/api/forms/FormNode), [`NodeFor`](/docs/api/forms/NodeFor), [`Shape`](/docs/api/forms/Shape), [`ValueOf`](/docs/api/forms/ValueOf)
- [`field`](/docs/api/forms/field), [`group`](/docs/api/forms/group), [`array`](/docs/api/forms/array), [`record`](/docs/api/forms/record), [`tuple`](/docs/api/forms/tuple), [`nullable`](/docs/api/forms/nullable), [`variant`](/docs/api/forms/variant), [`subform`](/docs/api/forms/subform)
- [`validateWith`](/docs/api/forms/validateWith), [`ArrayControls`](/docs/api/forms/ArrayControls), [`ServerIssue`](/docs/api/forms/ServerIssue)
- [`useField`](/docs/api/forms/react/useField), [`useTextInput`](/docs/api/forms/react/useTextInput), [`handleSubmit`](/docs/api/forms/react/handleSubmit)
