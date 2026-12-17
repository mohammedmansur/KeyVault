// Keeps this PC's vault and vault.json in step. Rules that protect your data:
// a missing, older or unreadable file is never read as "everything was deleted",
// and a sync that pauses or fails changes nothing.

import { createVault, createSyncedVault, openVault, sealVault, decryptItems, parseSyncedVault, toBase64, fromBase64 } from './crypto.js';
import { newSecretKey, normalizeSecretKey } from './secretkey.js';
import { withVaultLock } from './syncstore.js';
import { mergeThree, needsConfirm, keepRemoved } from './merge3.js';
import { mergeItems, contents } from './merge.js';
import { SyncError } from './github.js';

export const HISTORY_SIZE = 5;
const ATTEMPTS = 3;
const SYNC_NAMES = ['secretKey', 'sync', 'syncToken', 'syncBase', 'history'];
const encoder = new TextEncoder();
const tokenAad = encoder.encode('keyvault|token');

export async function sealToken(key, token) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: tokenAad }, key, encoder.encode(token));
  return { iv: toBase64(iv), data: toBase64(data) };
}

export async function openToken(key, blob) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(blob.iv), additionalData: tokenAad }, key, fromBase64(blob.data));
  return new TextDecoder().decode(plain);
}

const fingerprint = (items) => JSON.stringify(items.map((i) => `${i.id} ${contents(i)}`).sort());
const sameItems = (a, b) => fingerprint(a) === fingerprint(b);

const paused = (reason, extra = {}) => ({ state: 'paused', reason, ...extra });

function readRemote(file) {
  try {
    return parseSyncedVault(file.text);
  } catch {
    return null;
  }
}

const tryDecrypt = (vault, key) => decryptItems(vault, key).catch(() => null);

async function remember(store, vault) {
  const history = (await store.get('history')) || [];
  await store.set({ history: [vault, ...history].slice(0, HISTORY_SIZE) });
}

async function stamp(store) {
  await store.set({ sync: { ...(await store.get('sync')), lastSynced: Date.now() } });
}

export async function syncOnce({ store, remote, key, resolution }) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await attemptSync({ store, remote, key, resolution });
    } catch (error) {
      if (error.code !== 'conflict' || attempt >= ATTEMPTS) throw error;
    }
  }
}

async function attemptSync({ store, remote, key, resolution }) {
  const vault = await store.get('vault');
  const base = await store.get('syncBase');
  const file = await remote.read();
  if (!file) return paused('missing');
  const theirs = readRemote(file);
  if (!theirs) return paused('damaged');
  if (base && theirs.salt === base.salt && theirs.revision < base.revision) return paused('older');
  const theirItems = await tryDecrypt(theirs, key);
  if (!theirItems) return theirs.salt === vault.salt ? paused('damaged') : { state: 'needs-password' };

  const mine = await decryptItems(vault, key);
  // Without a readable base nothing can count as deleted.
  const baseItems = (base && (await tryDecrypt(base, key))) || [];
  const merged = mergeThree(baseItems, mine, theirItems);
  const incoming = merged.incomingRemovals.length;
  const outgoing = merged.outgoingRemovals.length;
  const removed = incoming + outgoing;
  if (!resolution && needsConfirm(removed, merged.items.length + removed)) return paused('removals', { incoming, outgoing });
  const items = resolution === 'keep' ? keepRemoved(merged) : merged.items;

  let agreed = theirs;
  const upload = !sameItems(items, theirItems);
  if (upload) {
    const revision = Math.max(base?.revision || 0, theirs.revision) + 1;
    agreed = await sealVault({ ...theirs, revision }, key, items);
    await remote.write(JSON.stringify(agreed), file.sha);
  }

  // Something may have been saved here while we were talking to GitHub. Merge it
  // on top, using what this sync started from as the common ancestor.
  const changedHere = await withVaultLock(async () => {
    const current = await store.get('vault');
    const now = current.iv === vault.iv ? mine : await decryptItems(current, key);
    const final = now === mine ? items : mergeThree(mine, now, items).items;
    const rewrite = !sameItems(final, now) || current.salt !== agreed.salt;
    const update = base?.iv === agreed.iv ? {} : { syncBase: agreed };
    if (rewrite) {
      await remember(store, current);
      update.vault = sameItems(final, items) ? agreed : await sealVault(agreed, key, final);
    }
    if (Object.keys(update).length) await store.set(update);
    return rewrite;
  });
  await stamp(store);
  return upload || changedHere ? { state: 'synced', incoming, outgoing } : { state: 'unchanged' };
}

async function settle(store, { vault, key, secretKey, owner, repo, token, expires }) {
  await store.set({
    vault,
    syncBase: vault,
    secretKey,
    sync: { owner, repo, expires, lastSynced: Date.now() },
    syncToken: await sealToken(key, token),
  });
}

// First PC: create the synced vault from what is here.
// The Secret Key is put aside before uploading, so if the answer is lost or the
// window closes, turning on again picks up the vault that did arrive.
export async function turnOn({ store, remote, password, items, owner, repo, token }) {
  const { expires } = await remote.check();
  const pending = await store.get('pendingSecretKey');
  if (await remote.read()) {
    const used = new Error('This repository already holds a vault. Use Connect instead.');
    if (!pending) throw used;
    const joined = await connect({ store, remote, password, secretKey: pending, localItems: items, owner, repo, token }).catch(() => { throw used; });
    await store.remove('pendingSecretKey');
    return { ...joined, secretKey: pending };
  }
  const secretKey = pending || newSecretKey();
  await store.set({ pendingSecretKey: secretKey });
  const { vault, key } = await createSyncedVault(password, secretKey, items);
  await remote.write(JSON.stringify(vault));
  await withVaultLock(() => settle(store, { vault, key, secretKey, owner, repo, token, expires }));
  await store.remove('pendingSecretKey');
  return { key, items, secretKey };
}

// Another PC: join the synced vault. Nothing is removed from either side.
// \`localItems\` may be a function, so it is read at the last moment.
export const connect = (options) => withVaultLock(() => join(options));

async function join({ store, remote, password, secretKey: typed, localItems = [], owner, repo, token }) {
  const secretKey = normalizeSecretKey(typed);
  const mine = typeof localItems === 'function' ? await localItems() : localItems;
  const { expires } = await remote.check();
  const file = await remote.read();
  if (!file) throw new Error('There is no synced vault in that repository yet. Turn sync on from your first PC.');
  const theirs = parseSyncedVault(file.text);
  const opened = await openVault(theirs, password, secretKey);
  const { items } = mergeItems(opened.items, mine, undefined, 'from this PC');

  let vault = theirs;
  if (!sameItems(items, opened.items)) {
    vault = await sealVault({ ...theirs, revision: theirs.revision + 1 }, opened.key, items);
    await remote.write(JSON.stringify(vault), file.sha);
  }
  if (mine.length) await remember(store, await sealVault(theirs, opened.key, mine));
  await settle(store, { vault, key: opened.key, secretKey, owner, repo, token, expires });
  return { key: opened.key, items };
}

// The explicit way out of a missing, older or damaged file.
export const replaceRemote = (options) => withVaultLock(() => overwrite(options));

async function overwrite({ store, remote, key }) {
  const vault = await store.get('vault');
  const base = await store.get('syncBase');
  const file = await remote.read();
  const theirs = file && readRemote(file);
  const revision = Math.max(vault.revision, base?.revision || 0, theirs?.revision || 0) + 1;
  const next = await sealVault({ ...vault, revision }, key, await decryptItems(vault, key));
  await remote.write(JSON.stringify(next), file?.sha);
  await store.set({ vault: next, syncBase: next });
  await stamp(store);
}

// Moves everything stored here from one key to another.
async function rekey(store, oldKey, newKey, head, keepBase, extra = {}) {
  const reseal = async (sealed) => sealVault(head, newKey, await decryptItems(sealed, oldKey));
  const base = await store.get('syncBase');
  const history = (await store.get('history')) || [];
  const token = await openToken(oldKey, await store.get('syncToken'));
  await store.set({
    vault: await reseal(await store.get('vault')),
    history: await Promise.all(history.map(reseal)),
    syncToken: await sealToken(newKey, token),
    syncBase: keepBase && base ? await reseal(base) : null,
    ...extra,
  });
}

// The password or Secret Key was changed on another PC.
export const adoptPassword = ({ store, remote, key, password, secretKey: typed }) => withVaultLock(async () => {
  const secretKey = normalizeSecretKey(typed);
  const file = await remote.read();
  if (!file) throw new SyncError('notfound');
  const theirs = parseSyncedVault(file.text);
  const opened = await openVault(theirs, password, secretKey);
  // A new Secret Key means a rebuilt vault: without the base, nothing is removed.
  const sameKey = secretKey === normalizeSecretKey(await store.get('secretKey'));
  await rekey(store, key, opened.key, theirs, sameKey, { secretKey });
  return { key: opened.key };
});

export async function changePassword({ store, remote, key, newPassword }) {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const before = await syncOnce({ store, remote, key });
    if (before.state !== 'synced' && before.state !== 'unchanged') break;
    const done = await withVaultLock(async () => {
      const file = await remote.read();
      const theirs = parseSyncedVault(file.text);
      const items = await decryptItems(await store.get('vault'), key);
      // Something moved since that sync, here or there: sync again first.
      if (!sameItems(items, await decryptItems(theirs, key))) return null;
      const created = await createSyncedVault(newPassword, await store.get('secretKey'), items, theirs.revision + 1);
      // Upload first: if this fails, the old password still works everywhere.
      await remote.write(JSON.stringify(created.vault), file.sha);
      await rekey(store, key, created.key, created.vault, false, { vault: created.vault, syncBase: created.vault });
      await stamp(store);
      return { key: created.key };
    });
    if (done) return done;
  }
  throw new Error('Finish syncing first, then change the password.');
}

export const disconnect = ({ store, password }) => withVaultLock(async () => {
  const { items } = await openVault(await store.get('vault'), password, await store.get('secretKey'));
  const { vault, key } = await createVault(password, items);
  // Vault and switches change in one write; the removal is only tidying.
  await store.set({ vault, ...Object.fromEntries(SYNC_NAMES.map((name) => [name, null])) });
  await store.remove(SYNC_NAMES);
  return { key, items };
});
