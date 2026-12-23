# Styling native apps

Native elements are styled with Tailwind CSS v4. The build runs Tailwind over your project, translates the CSS it generates into GPUI styles, and writes them to `styles.json` next to the app. No CSS engine runs in the window: what GPUI can draw is translated, and everything else is skipped with a warning that names the class and where it is used.

```steps From a class name to the window
# Find | Tailwind's scanner looks for class names in every script the app imports
# Compile | Tailwind generates the CSS for them, with your theme
# * Translate | Each declaration becomes a GPUI style, or a warning if GPUI cannot draw it
- styles.json: The result, written next to the app
# Resolve | The window looks up each className, token by token, whenever it renders
- Order: Base classes, then responsive, then dark:, then states such as hover:
```

## Set up

Import a stylesheet from the entry. Write it as you would for the web:

```css
/* src/theme.css */
@import "tailwindcss";

@theme {
  --color-brand: #1266aa;
}
```

```tsx
import './theme.css';
```

Without a stylesheet the build still uses Tailwind's default theme.

## Write classes anywhere

The build finds class names with Tailwind's own scanner, in every script the app imports, so classes work wherever Tailwind would find them on the web: string literals, template strings, arrays, objects of variants and helpers such as `clsx` or `cva`.

```tsx
const tones = { primary: 'bg-brand text-white', quiet: 'bg-transparent' };

<button className={clsx('rounded-lg px-4 py-2', tones[tone], wide && 'w-full')} />;
```

As on the web, a class must appear whole somewhere in the source: `bg-${color}-500` is not found. At runtime the window resolves each `className` token by token, and a token with no compiled style is ignored.

## Stylesheets

A stylesheet may use everything Tailwind v4 accepts: `@import "tailwindcss"`, `@theme`, `@source`, `@utility`, `@custom-variant`, `@apply` and plain rules. `@plugin` and `@config` are reported as errors: the analyzer also runs on unsaved editor buffers and does not execute code from them. Plain rules apply when their selector is a class, optionally with a state or variant:

```css
.card {
  @apply rounded-lg p-4 shadow-md;
  background-color: var(--color-brand);
}
```

Rules for element, ID, attribute or descendant selectors (`body`, `#app`, `.list > li`) are skipped with a warning: GPUI styles each element by its own `className`.

## What is translated

| Area                     | Examples                                                                                                                                                                                             | Notes                                                                                       |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Display                  | `flex`, `grid`, `block`, `hidden`, `inline-flex`                                                                                                                                                     | Inline display becomes its block form.                                                      |
| Position                 | `relative`, `absolute`, `fixed`, `inset-0`, `top-4`, `-left-2`                                                                                                                                       | `fixed` is placed like `absolute`. `sticky` is skipped.                                     |
| Overflow and visibility  | `overflow-hidden`, `overflow-y-auto`, `invisible`, `sr-only`                                                                                                                                         |                                                                                             |
| Sizes                    | `w-64`, `w-1/2`, `h-full`, `min-w-0`, `max-w-md`, `size-4`, `aspect-video`                                                                                                                           | `w-screen` and `h-screen` fill the parent. `w-fit`, `w-min` and `w-max` are skipped.        |
| Flexbox                  | `flex-1`, `grow`, `shrink-0`, `basis-1/3`, `flex-wrap`, `flex-col`, `items-center`, `self-end`, `justify-between`, `content-start`                                                                   |                                                                                             |
| Grid                     | `grid-cols-3`, `grid-rows-2`, `col-span-2`, `col-span-full`, `col-start-2`, `row-span-3`                                                                                                             | Tracks are equal (`repeat(n, minmax(0, 1fr))`); custom templates are skipped.               |
| Alignment                | `place-items-center`, `place-content-between`                                                                                                                                                        | `justify-items` and `justify-self` are skipped.                                             |
| Spacing                  | `p-4`, `px-2`, `-mt-2`, `mx-auto`, `gap-4`, `gap-x-2`, `space-x-4`, `space-y-2`                                                                                                                      | `space-x` and `space-y` become a column or row gap, which matches in flex and grid layouts. |
| Borders                  | `border`, `border-t-2`, `border-dashed`, `border-sky-500`, `rounded-md`, `rounded-tl-lg`, `rounded-full`                                                                                             | One border color and style per element. `dotted` and `double` draw dashed.                  |
| Rings, outlines, shadows | `shadow-md`, `shadow-black/20`, `ring-2`, `ring-sky-500`, `outline-2`, `outline-none`                                                                                                                | Rings and outlines are drawn as shadows; offsets are ignored. Inset shadows are skipped.    |
| Color                    | `bg-sky-500`, `bg-red-500/50`, `text-white`, `opacity-75`                                                                                                                                            | Gradients use their first stop (`from-*`) and warn.                                         |
| Text                     | `text-sm`, `text-lg/7`, `font-semibold`, `italic`, `leading-6`, `text-center`, `underline`, `line-through`, `decoration-wavy`, `decoration-sky-500`, `whitespace-nowrap`, `truncate`, `line-clamp-2` |                                                                                             |
| Cursor                   | `cursor-pointer`, `cursor-text`, `cursor-not-allowed`, `cursor-grab`, `cursor-col-resize`                                                                                                            |                                                                                             |

Lengths become pixels, with `1rem` as 16px. A percentage becomes a fraction of the parent. Arbitrary values work wherever the result is one of these: `w-[123px]`, `bg-[#0af]`, `text-[13px]`, `grid-cols-[repeat(4,minmax(0,1fr))]`.

## Variants

| Variant                                                          | Applied when                                                                                                                                                    |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hover:`, `focus:`, `focus-visible:`, `active:`                  | GPUI reports that state for the element.                                                                                                                        |
| `disabled:`                                                      | The control is disabled.                                                                                                                                        |
| `group-hover:`, `group-hover/name:`                              | The pointer is over the nearest element with the `group` (or `group/name`) class.                                                                               |
| `dark:`                                                          | The system uses the dark appearance, or the app's `native-surface` has `theme="dark"`. A `@custom-variant dark (&:where(.dark, .dark *))` is read the same way. |
| `sm:` to `2xl:`, `max-sm:` to `max-2xl:`, `min-[…]:`, `max-[…]:` | The window width matches, using your `@theme` breakpoints.                                                                                                      |
| `motion-safe:`                                                   | Always. `motion-reduce:`, `print:`, `forced-colors:` and `contrast-more:` never apply.                                                                          |

The window applies base classes first, then responsive classes, then `dark:` classes, then state classes, each in Tailwind's order. Stacked states such as `hover:focus:` and other variants (`first:`, `odd:`, `peer-*:`, `before:`, `placeholder:`, `*:`, `data-*:`, `aria-*:`, `supports-*:`, container queries) are skipped with a warning.

## What is skipped

GPUI cannot draw these, so their declarations are skipped and reported:

- transforms (`rotate-*`, `scale-*`, `translate-*`, `skew-*`)
- filters and backdrop filters (`blur-*`, `brightness-*`, `backdrop-blur-*`)
- blend modes, masks and clip paths
- transitions and animations (`transition`, `duration-*`, `animate-*`)
- pseudo-element content (`before:`, `after:`)
- `z-*` (children paint in tree order), `order-*`, `tracking-*`, `uppercase` and other case transforms, and `font-sans`, `font-mono` and other font families

Only the declarations GPUI cannot draw are skipped; the rest of the class still applies.

## Warnings and strict mode

Each skipped class is reported once, at the file, line and column of its first use, as a warning with the code `NATIVE_STYLE_UNSUPPORTED`. The build still succeeds:

`joinbud analyze`, `build` and `dev` print warnings without failing, `analyze --json` lists them with `"severity": "warning"`, and the editor shows them as warnings.

```text
src/App.tsx:12:7 warning: Native styles skip "rotate-45": GPUI cannot draw transforms (rotate: 45deg)
```

To fail the build instead, set `strictStyles` in `package.json`:

```json
{
  "joinbud": { "strictStyles": true }
}
```

CSS syntax errors and Tailwind compile errors, such as `@apply` of an unknown class, are always errors.

## The `style` prop

Not supported. Use classes, or an arbitrary value such as `w-[137px]`.

## Live style updates

While [`joinbud dev`](../cli/dev.md#native-target) is running, an edit that changes only the compiled styles is applied to the open window without restarting it. That covers changing classes on existing elements and editing stylesheets.
