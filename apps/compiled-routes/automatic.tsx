'use client';

import { inject as resolveService } from '@joinbud/di';
import { computed, signal as state } from '@joinbud/signals';
import { alternate, type CounterProps, primary, titleKey } from './shared';
// A non-ASCII prefix verifies that native byte offsets reach the right TypeScript positions. 🍎
export function Automatic({ label, second, suspend }: CounterProps) {
  'use joinbud';
  const local = state(0);
  const shown = computed(() => local() + 0);
  const service = resolveService(titleKey);
  return (
    <button type="button" onClick={() => local.update((n) => n + 1)}>
      {suspend ? wait() : label} {service} {second ? alternate() : primary()} {shown()}
    </button>
  );
}
const pending = new Promise<never>(() => {});
function wait(): never {
  throw pending;
}
