# @joinbud/ui

The shared look and components of JoinBud's own web interfaces, such as the Gate console. The package is private. It is never published, and the release and documentation scripts skip it.

The components are copies of [shadcn/ui](https://ui.shadcn.com) in its `base-nova` style, which is built on [Base UI](https://base-ui.com) and Tailwind CSS 4.

## Use it

1. Add `"@joinbud/ui": "workspace:*"` to the application, and `@tailwindcss/vite` to its development dependencies and its Vite plugins.
2. Import the styles once, in the style sheet of the application: `@import "@joinbud/ui/styles.css";`.
3. Import components by file: `import { Button } from '@joinbud/ui/button';`.

There is no build step. The application compiles the source.

## What is in it

- `src/styles.css`: the tokens for colours and corners, in light and dark. Change the look here, and not in an application. The look is black, white and grey. Colour has a meaning: `link` for links and focus, `warning` for what needs attention, `destructive` for danger and `success` for what is new. Edges of inputs are light, and get stronger for people who ask their system for more contrast.
- `src/components`: one file for each shadcn/ui component.
- `form-fields.tsx`: labelled inputs. `TextField`, `AreaField`, `SelectField`, `CheckField` and `ChecksField` are bound to a form of `@joinbud/forms`. `Choice`, `Segments`, `SearchInput` and `LabelledField` work without one. Use `Segments` for a few short choices, and a select for more.
- `suggest.tsx`: `Suggest`, a text with suggestions, and `Tags`, several texts of which each one is a tag. Enter, a comma or leaving the input adds a tag. Both also take values that are not suggested. `SuggestField` and `TagsField` are bound to a form of `@joinbud/forms`. They are made of `combobox.tsx`, from shadcn/ui.
- `date-time.tsx`: `DateTime`, a date with a time, from the calendar of shadcn/ui in a popover. `DateTimeField` is bound to a form of `@joinbud/forms`. The calendar uses [React DayPicker](https://daypicker.dev), under the MIT License.
- `filters.tsx`: `Filters`, a button with a menu of fields, and a tag for each filter that applies. The page keeps the values and filters its list.
- `timeline.tsx`: `Timeline`, entries along a line with a heading for each day.
- `hover-card.tsx`: `HoverCard`, a card about a name in a text. It is rendered when it opens, so it can load what it shows. With a `link`, a click follows the link. Without one, a click opens the card.
- `sortable.tsx`: `Sortable`, a list that people order by dragging, or with the arrow keys. Each `SortableItem` needs a `SortableHandle`.
- `page.tsx`: what pages are made of, such as `PageHeader`, `Section`, `List`, `RowIcon`, `Facts`, `Disclosure` and `CopyField`.
- `sheet.tsx`: a panel at an edge of the window. The one on the right is for forms that create something.
- `chart.tsx`: `Figure`, `Columns`, `Bars` and `Parts`, in one ink. They need no chart library.
- `sidebar.tsx`: a small sidebar beside the page. On a tablet it opens over the page from the left. A phone has a bar at the bottom, which opens the links above it. It replaces the larger one of shadcn/ui.
- `theme.tsx`: `ThemeSwitch` chooses light, dark or what the system says. Call `restoreTheme` before the first render.
- `csp.tsx`: for applications whose content security policy allows no inline style elements.

A link that looks like a button takes `className={buttonVariants()}`.

## Fonts

`styles.css` loads [Geist](https://vercel.com/font) and Geist Mono from the package `geist`. Copyright (c) 2023 Vercel, in collaboration with basement.studio, under the [SIL Open Font License 1.1](https://openfontlicense.org). The application serves two font files of about 70 kB each. Its content security policy needs `font-src 'self'`.

## Add a component

Copy its source from `https://ui.shadcn.com/r/styles/base-nova/<name>.json` into `src/components`. Import `cn` from `../lib/utils.ts` instead of the `cn` package, take icons from `lucide-react`, and use `data-starting-style` and `data-ending-style` for motion instead of `animate-in`.

## License of shadcn/ui

MIT License, Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
