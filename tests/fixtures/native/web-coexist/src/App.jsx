import React from 'react';

export default function App() {
  const [quantity, setQuantity] = React.useState(1);
  return (
    <div>
      <strong>Orders</strong>
      <p>Items {quantity}</p>
      <button type="button" onClick={() => setQuantity((value) => value + 1)}>
        Add item
      </button>
    </div>
  );
}
