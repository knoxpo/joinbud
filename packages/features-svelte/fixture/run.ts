// Browser fixture for @joinbud/features-svelte in Chrome. Run with
// `bun run --cwd packages/features-svelte test:browser` after building @joinbud/features.
import assert from 'node:assert/strict';
import { compile } from 'svelte/compiler';
import { withFixture } from '../../../scripts/delta/browser.ts';
import type { Fixture } from './main.ts';

declare global {
  var featuresSvelte: Fixture;
}

await withFixture(
  import.meta.dir,
  'featuresSvelte',
  async (page) => {
    const call = <T>(run: () => T | Promise<T>) => page.evaluate(run);
    assert.deepEqual(await call(() => featuresSvelte.mount()), { text: 'classic', active: 1 });
    assert.deepEqual(await call(() => featuresSvelte.choose('modern')), {
      text: 'modern',
      active: 1,
    });
    assert.deepEqual(await call(() => featuresSvelte.deny()), { text: 'off', active: 1 });
    // Another reader, for example after a change of user: the first one keeps no subscription.
    assert.deepEqual(await call(() => featuresSvelte.swap()), { text: 'classic', active: 0 });
    assert.deepEqual(await call(() => featuresSvelte.unmount()), { text: '', active: 0 });
    console.log('features-svelte browser fixture: all checks passed');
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
