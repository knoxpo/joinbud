# JoinBud Native React

Mount React components against the versioned JoinBud GPUI host contract.

```js
import { createElement } from 'react';
import { mount } from '@joinbud/native-react';

const root = mount(createElement('button', { onClick: () => console.log('clicked') }, 'Save'), {
  onCommit: (commit) => console.log(JSON.stringify(commit)),
  onError: (error) => console.error(error),
});
```

Provide `onCommit` to receive native tree snapshots. Pass a host click to `root.dispatch(event)` with the element ID and commit revision. IDs and revisions belong to their mount. Use `root.update(element)` to reconcile new content and `root.unmount()` to dispose the tree.

The supported host tags are `div`, `span`, `p`, `strong`, and `button`, plus the native widgets `native-surface`, `native-split`, `native-filter`, `native-table`, and `native-timeline`. Host elements accept children, a native class name string, an accessibility label, and a ref to their stable native identity. Buttons accept `onClick`, `disabled`, and `type="button"`. A filter takes `value`, `placeholder`, and `onInput`. A table takes `columns`, `rows`, `selectedId`, and `onSelect`. A timeline takes `steps`. Any other prop, or table and timeline data of the wrong shape, throws when the element renders.

React is a peer dependency. For native-only TSX, set `jsxImportSource` to `@joinbud/native-react` in the native TypeScript project and install `@types/react` alongside React. The JSX runtimes forward to React. Keep the conventional React JSX configuration for a web entry.

The renderer source lives in `src/`. Run `bun run build:packages` from the repository root to compile it and its native type dependency. The package exports the generated ES modules and declarations from `dist/`.
