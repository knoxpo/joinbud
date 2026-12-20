# Native quick start

This page builds a counter into a native window. It assumes the tools from [installation](installation.md).

## Create the app

```sh
joinbud create my-desk --target native
cd my-desk
bun install --ignore-scripts
```

The new `package.json` sets `"joinbud": { "target": "native", "entry": "src/App.tsx" }`, so the commands below need no flag or entry argument. To add native to an existing app, add the same field and the packages from [installation](installation.md).

## Write the entry

The entry is a file that default-exports a React component. Nothing in it is specific to JoinBud:

```tsx
// src/App.tsx
import { useState } from 'react';
import './theme.css';

export default function App() {
  const [count, setCount] = useState(0);
  return (
    <div className="flex flex-col gap-4 p-4">
      <strong className="text-sm">Counter: {count}</strong>
      <button type="button" onClick={() => setCount((n) => n + 1)}>
        Increment
      </button>
    </div>
  );
}
```

```css
/* src/theme.css */
@import "tailwindcss";
```

There is no `createRoot` call and no `index.html`. The command line mounts the default export for you.

## Check it

```sh
joinbud analyze
```

`analyze` reads the entry and everything it imports, without running any of it. It reports elements, props, classes and imports that the native target does not support, each with a file, line and column. It prints `Native analysis passed` when there is nothing to fix.

## Build and run

```sh
joinbud build
joinbud run
```

The first build compiles GPUI and takes several minutes. Later builds reuse the compiled host. `run` opens the last successful build; the window title is the `name` in `package.json`.

## Develop

```sh
joinbud dev
```

`dev` builds, opens the window and watches the project. Saving a change that only affects styles updates the running window. Saving a change to a component rebuilds and reopens the window, so component state starts over. If an edit does not pass analysis, the errors are printed and the last working window stays open.

## Add scripts

```json
{
  "scripts": {
    "analyze": "joinbud analyze",
    "build": "joinbud build",
    "dev": "joinbud dev",
    "start": "joinbud run"
  }
}
```

## Next

- [Elements](elements.md): the tags and native widgets you can render.
- [Styling](styling.md): which Tailwind classes work.
- [Native command line](cli.md): diagnostic codes, build output and environment variables, with links to each [command](../cli/index.md).
