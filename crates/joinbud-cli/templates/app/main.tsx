import { useSignalValue } from '@joinbud/react';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { routes } from '../.joinbud/routes';
import { count, increment } from './counter';
import './style.css';

function App() {
  const value = useSignalValue(count);
  return (
    <main>
      <h1>Joinbud counter</h1>
      <button type="button" onClick={increment}>
        Count {value}
      </button>
      <p>Route: {routes[0].id}</p>
    </main>
  );
}
const mount = document.getElementById('root');
if (!mount) throw Error('Missing application mount');
createRoot(mount).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
