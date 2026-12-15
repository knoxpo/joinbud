/** Save a user profile with an action, refresh the resource that reads it, and add a wishlist item optimistically. */
import assert from 'node:assert/strict';
import { action, resource } from '@joinbud/resource';
import { computed } from '@joinbud/signals';
import { store } from '@joinbud/store';

// #region action
interface Profile {
  name: string;
  email: string;
}
const server = { profile: { name: 'Ada', email: 'ada@example.com' } as Profile };

// An action wraps one write. Each call runs exactly once: no retries, no replays.
const saveProfile = action(async (changes: Partial<Profile>, { idempotencyKey, abortSignal }) => {
  abortSignal?.throwIfAborted();
  // Forward the key to your server so it can recognise a repeated request.
  console.log('PATCH /profile', idempotencyKey);
  server.profile = { ...server.profile, ...changes };
  return server.profile;
});

const saved = await saveProfile({ name: 'Ada Lovelace' }, { idempotencyKey: 'profile-42-1' });
// #endregion

// #region refresh
// A resource reads the profile. After a write, refresh it to read the new data.
const profile = resource({ params: () => 'me', loader: async () => ({ ...server.profile }) });
profile.activate();

async function rename(name: string) {
  await saveProfile({ name });
  await profile.refresh(); // reloads even if a load was in progress
}
// #endregion

// #region optimistic
// Optimistic update: show the change at once, and undo it if the write fails.
const wishlist = store({ skus: ['LAMP-02'] as readonly string[] });
const count = computed(() => wishlist.state().skus.length);

const addToWishlist = action(async (sku: string) => {
  if (sku === 'SOLD-OUT') throw new Error('Item is no longer available');
  return sku;
});

async function add(sku: string) {
  wishlist.patch((state) => ({ skus: [...state.skus, sku] })); // the UI updates now
  try {
    await addToWishlist(sku);
  } catch (error) {
    // Roll back only this change, keeping any made in the meantime.
    wishlist.patch((state) => ({ skus: state.skus.filter((item) => item !== sku) }));
    throw error;
  }
}
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(saved.name, 'Ada Lovelace');
await rename('Countess of Lovelace');
assert.equal(profile.value()?.name, 'Countess of Lovelace');
assert.equal(profile.status(), 'success');
profile.dispose();

const stopped = new AbortController();
stopped.abort();
await assert.rejects(saveProfile({ name: 'x' }, { abortSignal: stopped.signal }), /abort/i);
assert.equal(server.profile.name, 'Countess of Lovelace');

await add('DESK-01');
assert.deepEqual(wishlist.state().skus, ['LAMP-02', 'DESK-01']);
const pending = add('SOLD-OUT');
assert.equal(count(), 3); // shown before the server answers
await assert.rejects(pending, /no longer available/);
assert.equal(count(), 2);
