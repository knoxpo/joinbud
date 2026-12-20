# Styling native apps

Native elements are styled with Tailwind CSS v4 class names. The build compiles the classes it finds into a list of style rules for GPUI. No CSS engine runs in the window, so only a subset of Tailwind is available, and anything outside it is an error at analysis time, not a silent no-op.

## Set up

Import a stylesheet from the entry. It must import Tailwind:

```css
/* src/theme.css */
@import "tailwindcss";
```

```tsx
import './theme.css';
```

## Write classes as literals

The build reads class names from the source, so each `className` must be a string literal or a conditional between literals:

```tsx
<div className="flex flex-col gap-2" />
<span className={muted ? 'text-white' : 'text-sky-500'} />
```

A template string with an expression, a variable, or a helper such as `clsx(...)` is reported as `Native className requires string literals or conditional literals`.

## Supported properties

A class works when everything Tailwind generates for it is in this table.

| Property                                       | Accepted values                                                                     | Example classes            |
| ---------------------------------------------- | ----------------------------------------------------------------------------------- | -------------------------- |
| `display`                                      | `block`, `flex`, `none`                                                             | `flex`, `hidden`           |
| `flex-direction`                               | `row`, `row-reverse`, `column`, `column-reverse`                                    | `flex-row`, `flex-col`     |
| `align-items`                                  | `flex-start`, `center`, `flex-end`, `stretch`, `baseline`                           | `items-center`             |
| `justify-content`                              | `flex-start`, `center`, `flex-end`, `space-between`, `space-around`, `space-evenly` | `justify-between`          |
| `text-align`                                   | `left`, `center`, `right`                                                           | `text-center`              |
| `gap`, `column-gap`, `row-gap`                 | lengths                                                                             | `gap-4`                    |
| `padding` and its sides                        | lengths                                                                             | `p-2`, `px-4`, `py-3`      |
| `margin` and its sides                         | lengths                                                                             | `m-2`, `mt-4`              |
| `width`, `height`, `max-width`, `max-height`   | lengths and percentages                                                             | `w-full`, `h-10`           |
| `border-width`, `border-style`, `border-color` | lengths; `solid` only; colors                                                       | `border`                   |
| `border-radius`                                | lengths                                                                             | `rounded-md`               |
| `background-color`, `color`                    | colors                                                                              | `bg-sky-500`, `text-white` |
| `font-size`, `line-height`                     | lengths                                                                             | `text-sm`                  |
| `font-weight`                                  | weights                                                                             | `font-semibold`            |

Lengths become pixels. A percentage width or height becomes a fraction of the parent.

## Theme tokens

Add your own colors, radii and base spacing with `@theme`. Values must be literals:

```css
@import "tailwindcss";

@theme {
  --color-brand: #1266aa;
  --radius-card: 12px;
}
```

`bg-brand`, `text-brand` and `rounded-card` are then available. The accepted tokens are `--color-*`, `--radius-*` and `--spacing`.

## Not supported

- **Variants.** `hover:`, `focus:`, `dark:`, `md:` and every other prefix. Switch classes with a condition in React instead, and use `native-surface` for light and dark colors.
- **Other CSS.** A stylesheet may contain `@import "tailwindcss"` and `@theme` only. Custom selectors, `@source`, `@apply`, `@media` and plain rules are reported.
- **Grid, positioning, transforms, shadows, transitions and animation.**
- **The `style` prop.**

Each unsupported class is reported once with the file, line and column of its first use:

```text
src/App.tsx:12:7 NATIVE_STYLE Unsupported native Tailwind class "hover:underline"
```

## Live style updates

While [`joinbud dev`](../cli/dev.md#native-target) is running, an edit that changes only the compiled styles is applied to the open window without restarting it. That covers changing classes on existing elements and editing `@theme` tokens.
