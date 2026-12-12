'use client';
import { useState } from 'react';
export function Editor({ seed }: { seed: string }) {
  const [state, setState] = useState({ seed, draft: seed, dirty: false });
  if (state.seed !== seed)
    setState({ seed, draft: state.dirty ? state.draft : seed, dirty: state.dirty });
  return (
    <section>
      <output aria-label="Server revision">{seed}</output>
      <label>
        Draft
        <input
          value={state.draft}
          onChange={(event) => setState({ seed, draft: event.target.value, dirty: true })}
        />
      </label>
      <button type="button" onClick={() => window.dispatchEvent(new Event('refresh-rsc'))}>
        Refresh from server
      </button>
      <button type="button" onClick={() => setState({ seed, draft: seed, dirty: false })}>
        Use latest revision
      </button>
    </section>
  );
}
