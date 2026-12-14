import { service, token } from '@joinbud/di';
import { signal } from '@joinbud/signals';
export interface CounterProps {
  label: string;
  second: boolean;
  suspend: boolean;
}
export const titleKey = token<string>('conformance-owner');
export const primary = signal(1);
export const alternate = signal(10);
// This descriptor is intentionally unreferenced to exercise the native DCE pass.
// biome-ignore lint/correctness/noUnusedVariables: this descriptor must stay unused in the DCE fixture.
const removable = service(() => 1717, { name: 'JOINBUD_DEAD_SENTINEL' });
// The argument has an observable evaluation, regardless of descriptor references.
// biome-ignore lint/correctness/noUnusedVariables: this unused descriptor must preserve its argument side effect.
const observed = token(
  (() => {
    globalThis.console.info('JOINBUD_EVALUATION_SENTINEL');
    return 'effect';
  })(),
);
