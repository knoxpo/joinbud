import { signal } from '@joinbud/signals';

const value = signal(0);
export const count = value.asReadonly();
export function increment() {
  value.update((previous) => previous + 1);
}
