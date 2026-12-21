# Basic usage

This page grows the [quick start](quick-start.md) counter into a small order form. Each step adds one thing a desktop app needs and says which cycle from [how it works](how-it-works.md) it uses. Every piece is ordinary React.

## 1. State and events

```tsx
// src/App.tsx
import { useState } from 'react';
import './theme.css';

export default function App() {
  const [quantity, setQuantity] = useState(1);
  return (
    <main className="flex flex-col gap-3 p-4">
      <strong>Quantity: {quantity}</strong>
      <div className="flex gap-2">
        <button type="button" onClick={() => setQuantity((n) => Math.max(1, n - 1))}>
          −
        </button>
        <button type="button" onClick={() => setQuantity((n) => n + 1)}>
          +
        </button>
      </div>
    </main>
  );
}
```

Each click is one turn of the [interaction cycle](how-it-works.md#interaction-cycle): the host sends `click` with the button's id, `onClick` runs, React renders, and the worker sends a new commit.

## 2. Text input

```tsx
const [note, setNote] = useState('');

<input
  className="rounded border px-2 py-1"
  placeholder="Delivery note"
  value={note}
  onChange={(event) => setNote(event.target.value)}
/>;
```

The host owns the caret and selection; the worker owns the value. Every keystroke arrives as an `input` event with the new text. Because the field keeps its id across commits, the caret stays where the user put it.

## 3. Effects and cleanup

```tsx
import { useEffect, useState } from 'react';

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="text-sm">{now.toLocaleTimeString()}</span>;
}
```

Effects run in the worker exactly as in the browser. The cleanup runs when the component unmounts and when the window closes, during [shutdown](how-it-works.md#shutdown).

## 4. A second window

```tsx
import { NativeWindow } from '@joinbud/native-react';

function Summary({ quantity, onClose }: { quantity: number; onClose(): void }) {
  return (
    <NativeWindow title="Order summary" width={320} height={200} onClose={onClose}>
      <p className="p-4">Items: {quantity}</p>
    </NativeWindow>
  );
}

export default function App() {
  const [quantity, setQuantity] = useState(1);
  const [showSummary, setShowSummary] = useState(false);
  return (
    <main className="flex flex-col gap-3 p-4">
      <button type="button" onClick={() => setQuantity((n) => n + 1)}>
        Add one ({quantity})
      </button>
      <button type="button" onClick={() => setShowSummary(true)}>
        Show summary
      </button>
      {showSummary && <Summary quantity={quantity} onClose={() => setShowSummary(false)} />}
    </main>
  );
}
```

The window opens when the element appears in a commit and closes when it leaves. It shares the React tree, so `quantity` updates in both windows at once. See the [view-change cycle](how-it-works.md#view-change-cycle) and [windows](windows.md).

## 5. A calculation in Rust

Add a [compute crate](rust-modules.md#write-a-crate), list it under `"compute"` in `package.json`, then call it:

```tsx
import { useEffect, useState } from 'react';
import { subtotal } from 'virtual:joinbud/compute/pricing';

function Total({ quantity }: { quantity: number }) {
  const [cents, setCents] = useState<number>();
  useEffect(() => {
    let alive = true;
    subtotal(quantity, 499).then((value) => alive && setCents(value));
    return () => {
      alive = false;
    };
  }, [quantity]);
  return <strong>{cents === undefined ? 'Calculating…' : `$${cents / 100}`}</strong>;
}
```

The call is the [computation cycle](how-it-works.md#computation-cycle): the placeholder is committed first, Rust answers in another process, and setting the result commits again.

## 6. Run it

```sh
joinbud analyze   # check without running
joinbud dev       # open the window and watch for changes
```

Change a class name and the window restyles in place; change a component and the window restarts. That is the [development loop](how-it-works.md#development-loop).

## Next

- [Elements](elements.md): tables, tabs, splits and the other native widgets.
- [Styling](styling.md): the Tailwind classes the host draws.
- [JoinBud adapter](joinbud-adapter.md): signals and services in a native app.
