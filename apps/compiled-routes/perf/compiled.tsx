import { signal } from '@joinbud/signals';
import { Button, type Counters } from './leaf-view';
export function CompiledLeaf({ counts }: { counts: Counters }) {
  'use joinbud';
  const local = signal(0);
  return <Button counts={counts} value={local()} inc={() => local.update((n) => n + 1)} />;
}
