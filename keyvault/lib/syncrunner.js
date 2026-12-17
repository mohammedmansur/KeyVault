// Runs a sync when the vault is unlocked. It never calls touch(), so syncing
// in the background can't keep the vault from locking itself.

import { syncOnce, openToken } from './syncengine.js';
import { createGitHub } from './github.js';
import { sessionKey } from './session.js';
import { localStore, withSyncLock } from './syncstore.js';

export function createSyncRunner({ run = syncOnce, makeRemote = createGitHub, getKey = sessionKey, store = localStore } = {}) {
  async function once(resolution) {
    if (!(await store.get('sync'))) return { state: 'off' };
    const key = await getKey();
    if (!key) return { state: 'locked' };
    let status;
    try {
      const sync = await store.get('sync');
      const token = await openToken(key, await store.get('syncToken'));
      const remote = makeRemote({ owner: sync.owner, repo: sync.repo, token });
      // Checked every time: syncing must stop if the repository is ever made public.
      const { expires } = await remote.check();
      status = await run({ store, remote, key, resolution });
      await store.set({ sync: { ...(await store.get('sync')), expires } });
    } catch (error) {
      status = { state: 'error', error: error.message };
    }
    await chrome.storage.session.set({ syncStatus: { ...status, at: Date.now() } });
    return status;
  }
  return (resolution) => withSyncLock(() => once(resolution));
}

export const fromExtensionPage = (sender, runtime) => sender.id === runtime.id && !!sender.url?.startsWith(runtime.getURL(''));
