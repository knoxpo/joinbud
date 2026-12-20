import { useState } from 'react';
import './theme.css';

export default function App() {
  const [count, setCount] = useState(0);
  return (
    <native-surface theme="light">
      <div className="flex flex-col gap-4 p-4">
        <strong className="text-sm">Counter: {count}</strong>
        <button type="button" onClick={() => setCount((n) => n + 1)}>
          Increment
        </button>
      </div>
    </native-surface>
  );
}
