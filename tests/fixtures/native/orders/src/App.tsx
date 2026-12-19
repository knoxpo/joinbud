import Decimal from 'decimal.js';
import { useState } from 'react';
import { subtotal } from './subtotal';
import './theme.css';

const unitPriceCents = 1_250;

export default function App() {
  const [quantity, setQuantity] = useState(1);
  const total = subtotal(quantity, unitPriceCents);
  const displayTotal = new Decimal(total).div(100).toFixed(2);

  return (
    <div className="bg-preview px-4 py-3 rounded-md">
      <span>Order preview</span>
      <p>Quantity {quantity} · Unit price $12.50</p>
      <strong>Subtotal ${displayTotal}</strong>
      <button
        type="button"
        onClick={async () => {
          await new Promise<void>((resolve) => setTimeout(resolve, 15));
          setQuantity((current) => current + 1);
        }}
      >
        Add item
      </button>
    </div>
  );
}
