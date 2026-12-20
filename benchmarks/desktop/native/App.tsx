import { useEffect, useState } from 'react';
import './theme.css';

const rows = Array.from({ length: 1000 }, (_, i) => `Row ${i + 1}`);

export default function App() {
  const [count, setCount] = useState(0);
  const increment = () => setCount((n) => n + 1);
  // ponytail: the benchmark drives its own 100 clicks 12 s after mount, through the button's handler.
  useEffect(() => {
    const start = setTimeout(function click(left = 100) {
      increment();
      if (left > 1) setTimeout(click, 10, left - 1);
    }, 12_000);
    return () => clearTimeout(start);
  }, []);
  // Worker stderr reaches the benchmark through the host; the host's trace reports the frame.
  useEffect(() => {
    if (count === 100) console.error('bench:clicked');
  }, [count]);
  return (
    <native-surface theme="light">
      <div className="flex h-full flex-col gap-2 p-4">
        <strong className="text-sm">Counter: {count}</strong>
        <button type="button" onClick={increment}>
          Increment
        </button>
        <div className="flex min-h-0 flex-1 flex-col flex-nowrap overflow-y-scroll">
          {rows.map((row) => (
            <span key={row}>{row}</span>
          ))}
        </div>
      </div>
    </native-surface>
  );
}
