import { useSyncExternalStore } from 'react';

const query = '(max-width: 1023px)';

/** Whether the page is narrower than Tailwind's `lg`, where the sidebar opens over the page. */
export const useIsNarrow = () =>
  useSyncExternalStore(
    (changed) => {
      const media = matchMedia(query);
      media.addEventListener('change', changed);
      return () => media.removeEventListener('change', changed);
    },
    () => matchMedia(query).matches,
    () => false,
  );
