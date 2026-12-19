import addon from '@tailwindcss/oxide-darwin-arm64';
import { useEffect, useState } from 'react';
import { runProbes } from './probes.mjs';

export default function App() {
  const [summary, setSummary] = useState('Running compatibility probes');
  useEffect(() => {
    let alive = true;
    runProbes(addon.Scanner).then(
      (checks) => {
        if (alive) setSummary(`Compatibility probes: ${checks.length} passed`);
      },
      (error) => {
        if (alive) setSummary(`Compatibility probe failed: ${error.message}`);
      },
    );
    return () => {
      alive = false;
    };
  }, []);
  return <p>{summary}</p>;
}
