// The engine's view of chrome.storage.local, and the locks that keep the popup,
// the background worker and the in-page save from overwriting each other.

import { decryptItems, sealVault } from './crypto.js';

export const localStore = {
  get: async (name) => (await chrome.storage.local.get(name))[name],
  set: (values) => chrome.storage.local.set(values),
  remove: (names) => chrome.storage.local.remove(names),
};

const queues = new Map(); // only where Web Locks are missing (older Node in tests)

function locked(name, work) {
  if (globalThis.navigator?.locks) return navigator.locks.request(name, work);
  const run = () => work();
  const next = (queues.get(name) || Promise.resolve()).then(run, run);
  queues.set(name, next);
  return next;
}

// One sync-related change at a time.
export const withSyncLock = (work) => locked('keyvault-sync', work);

// Held for every read-then-write of the vault. Never take the sync lock inside it.
export const withVaultLock = (work) => locked('keyvault-vault', work);

export const changeVault = (key, change, store = localStore) => withVaultLock(async () => {
  const vault = await store.get('vault');
  const items = change(await decryptItems(vault, key));
  await store.set({ vault: await sealVault(vault, key, items) });
  return items;
});
