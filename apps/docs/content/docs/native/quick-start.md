# Native quick start

This page builds a counter into a native window. It assumes the tools and packages from [installation](installation.md).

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
joinbud-native analyze src/App.tsx
```

`analyze` reads the entry and everything it imports, without running any of it. It reports elements, props, classes and imports that the native target does not support, each with a file, line and column. It prints `Native analysis passed` when there is nothing to fix.

## Build and run

```sh
joinbud-native build src/App.tsx
joinbud-native run
```

The first build compiles GPUI and takes several minutes. Later builds reuse the compiled host. `run` opens the last successful build; the window title is the `name` in `package.json`.

## Develop

```sh
joinbud-native dev src/App.tsx
```

`dev` builds, opens the window and watches the project. Saving a change that only affects styles updates the running window. Saving a change to a component rebuilds and reopens the window, so component state starts over. If an edit does not pass analysis, the errors are printed and the last working window stays open.

## Add scripts

```json
{
  "scripts": {
    "analyze": "joinbud-native analyze src/App.tsx",
    "build": "joinbud-native build src/App.tsx",
    "dev": "joinbud-native dev src/App.tsx",
    "start": "joinbud-native run"
  }
}
```

## Next

- [Elements](elements.md): the tags and native widgets you can render.
- [Styling](styling.md): which Tailwind classes work.
- [Command line](cli.md): every command, option and environment variable.
