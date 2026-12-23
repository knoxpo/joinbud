import { useSyncExternalStore } from 'react';

const query = '(max-width: 767px)';

/** Whether the page is narrower than Tailwind's `md`, where the sidebar becomes a sheet. */
export const useIsMobile = () =>
  useSyncExternalStore(
    (changed) => {
      const media = matchMedia(query);
      media.addEventListener('change', changed);
      return () => media.removeEventListener('change', changed);
    },
    () => matchMedia(query).matches,
    () => false,
  );
