import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

const rows = Array.from({ length: 1000 }, (_, i) => `Row ${i + 1}`);
// Electron forwards console output to its main process; Tauri exposes invoke with withGlobalTauri.
const mark = (name) =>
  window.__TAURI__ ? window.__TAURI__.core.invoke('mark', { name }) : console.log(`bench:${name}`);

function App() {
  const [count, setCount] = useState(0);
  const button = useRef(null);
  useEffect(() => {
    requestAnimationFrame(() => mark('paint'));
    // The same 100 clicks as the native app, 12 s after mount, as real DOM clicks.
    const start = setTimeout(function click(left = 100) {
      button.current.click();
      if (left > 1) setTimeout(click, 10, left - 1);
    }, 12_000);
    return () => clearTimeout(start);
  }, []);
  useEffect(() => {
    if (count !== 100) return;
    mark('clicked');
    requestAnimationFrame(() => mark('frame'));
  }, [count]);
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: 16,
        height: '100vh',
        boxSizing: 'border-box',
      }}
    >
      <strong>Counter: {count}</strong>
      <button type="button" ref={button} onClick={() => setCount((n) => n + 1)}>
        Increment
      </button>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          minHeight: 0,
          overflowY: 'scroll',
        }}
      >
        {rows.map((row) => (
          <span key={row}>{row}</span>
        ))}
      </div>
    </div>
  );
}
createRoot(document.getElementById('root')).render(<App />);
