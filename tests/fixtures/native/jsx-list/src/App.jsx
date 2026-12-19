import { useState } from 'react';

function Row({ item }) {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount((value) => value + 1)}>
      {item} clicks {count}
    </button>
  );
}

export default function App() {
  const [items, setItems] = useState(['Alpha', 'Beta']);
  return (
    <div className="gap-2">
      <span>Keyed JSX list</span>
      {items.map((item) => (
        <Row key={item} item={item} />
      ))}
      <button type="button" onClick={() => setItems((current) => [...current].reverse())}>
        Reverse order
      </button>
    </div>
  );
}
