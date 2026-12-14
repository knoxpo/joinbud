import type { Variant } from './common';
import { measureForms } from './forms';
import { measureRoute } from './router';

declare global {
  interface Window {
    runIntegrated: (
      kind: 'form' | 'route',
      variant: Variant,
      size: number,
    ) => ReturnType<typeof measureForms>;
  }
}
window.runIntegrated = async (kind, variant, size) => {
  const host = document.getElementById('host');
  if (!host) throw new Error('Missing benchmark host');
  return kind === 'form' ? measureForms(host, variant, size) : measureRoute(host, variant);
};
