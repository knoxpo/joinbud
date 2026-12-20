import { useEffect, useState } from 'react';
import { runBunProbes } from './probes.mjs';

export default function App() {
  const [summary, setSummary] = useState('Running Bun probes');
  useEffect(() => {
    let alive = true;
    runBunProbes().then(
      (checks) => {
        if (alive) setSummary(`Bun probes: ${checks.length} passed`);
      },
      (error) => {
        if (alive) setSummary(`Bun probe failed: ${error.message}`);
      },
    );
    return () => {
      alive = false;
    };
  }, []);
  return <p>{summary}</p>;
}
