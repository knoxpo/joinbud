// Browser fixture for @joinbud/gate-svelte in Chrome. Run with
// `bun run --cwd packages/gate/svelte test:browser` after building @joinbud/gate.
import assert from 'node:assert/strict';
import { compile } from 'svelte/compiler';
import { withFixture } from '../../../../scripts/delta/browser.ts';
import type { Fixture } from './main.ts';

declare global {
  var gateSvelte: Fixture;
}

await withFixture(
  import.meta.dir,
  'gateSvelte',
  async (page) => {
    const call = <T>(run: () => T | Promise<T>) => page.evaluate(run);
    assert.deepEqual(await call(() => gateSvelte.mount()), { text: 'classic', active: 1 });
    assert.deepEqual(await call(() => gateSvelte.choose('modern')), {
      text: 'modern',
      active: 1,
    });
    assert.deepEqual(await call(() => gateSvelte.deny()), { text: 'off', active: 1 });
    // Another reader, for example after a change of user: the first one keeps no subscription.
    assert.deepEqual(await call(() => gateSvelte.swap()), { text: 'classic', active: 0 });
    assert.deepEqual(await call(() => gateSvelte.unmount()), { text: '', active: 0 });
    console.log('gate-svelte browser fixture: all checks passed');
  },
  [
    {
      name: 'svelte',
      transform(code, filename) {
        if (filename.endsWith('.svelte'))
          return compile(code, { filename, generate: 'client' }).js as { code: string };
      },
    },
  ],
);
