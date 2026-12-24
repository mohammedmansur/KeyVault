// Answers requests from the script running on web pages.
// The page is untrusted: the site address always comes from the browser (sender),
// never from the message, and a password is only released to its own site.

import { decryptItems } from './crypto.js';
import { changeVault } from './syncstore.js';
import { sessionKey, touch } from './session.js';
import { suggestionsFor, planSave, applySave } from './logins.js';
import { hostOf } from './url.js';
import { otpOf, totpCode } from './totp.js';
import { createPasskey, signAssertion, findPasskeys, addPasskey, rpAllowed, rpHash, replacesPasskey } from './passkey.js';

const PENDING_MS = 3 * 60_000;
const USERNAME_MS = 5 * 60_000;

// Passwords waiting for "Save" live in session storage: memory only.
async function read(name) {
  const entry = (await chrome.storage.session.get(name))[name];
  if (entry && entry.expires < Date.now()) {
    await chrome.storage.session.remove(name);
    return null;
  }
  return entry || null;
}

// Which sites have a passkey, as fingerprints, kept readable while the vault is locked.
export async function refreshPasskeyMarker() {
  const open = await unlockedVault();
  if (!open) return;
  const sites = open.items.filter((i) => i.type === 'passkey').map((i) => rpHash(i.rpId));
  await chrome.storage.local.set({ passkeyRps: [...new Set(await Promise.all(sites))] });
}

async function unlockedVault() {
  const key = await sessionKey();
  if (!key) return null;
  const { vault } = await chrome.storage.local.get('vault');
  return { key, items: await decryptItems(vault, key) };
}

export async function vaultState() {
  if (!(await chrome.storage.local.get('vault')).vault) return { novault: true };
  return (await unlockedVault()) || { locked: true };
}

async function describePending(tabId) {
  const pending = await read(`pending:${tabId}`);
  if (!pending) return null;
  const open = await unlockedVault();
  const base = { host: hostOf(pending.origin), username: pending.username };
  if (!open) return { ...base, locked: true };
  const plan = planSave(open.items, pending.origin, pending.username, pending.password);
  if (plan.mode === 'ignore') {
    await chrome.storage.session.remove(`pending:${tabId}`);
    return null;
  }
  return { ...base, locked: false, ...plan };
}

const handlers = {
  async suggest(_message, { url }) {
    const { vault } = await chrome.storage.local.get('vault');
    if (!vault) return { items: [] };
    const open = await unlockedVault();
    return open ? { items: suggestionsFor(open.items, url) } : { locked: true, items: [] };
  },

  async credentials({ id }, { url }) {
    const open = await unlockedVault();
    if (!open || !suggestionsFor(open.items, url).some((s) => s.id === id)) return null;
    const { username, password } = open.items.find((i) => i.id === id);
    await touch();
    return { username, password };
  },

  // Only the current 6-digit code is sent to the page, never the key behind it.
  async code({ id }, { url }) {
    const open = await unlockedVault();
    if (!open || !suggestionsFor(open.items, url).some((s) => s.id === id && s.code)) return null;
    const result = await totpCode(otpOf(open.items.find((i) => i.id === id)));
    await touch();
    return result;
  },

  // First page of a two-step sign-in.
  async username({ username }, { tab, url }) {
    await chrome.storage.session.set({
      [`user:${tab.id}`]: { username: String(username), origin: new URL(url).origin, expires: Date.now() + USERNAME_MS },
    });
  },

  async captured({ username, password }, { tab, url }) {
    if (!password || !(await chrome.storage.local.get('vault')).vault) return null;
    const origin = new URL(url).origin;
    const earlier = await read(`user:${tab.id}`);
    await chrome.storage.session.set({
      [`pending:${tab.id}`]: {
        origin,
        username: String(username || (earlier?.origin === origin ? earlier.username : '')),
        password: String(password),
        expires: Date.now() + PENDING_MS,
      },
    });
    return describePending(tab.id);
  },

  pending(_message, { tab }) {
    return describePending(tab.id);
  },

  async dismiss(_message, { tab }) {
    await chrome.storage.session.remove(`pending:${tab.id}`);
  },

  async save({ mode, targetId, title }, { tab }) {
    const pending = await read(`pending:${tab.id}`);
    if (!pending) return { error: 'This took too long. Sign in again to save.' };
    const open = await unlockedVault();
    if (!open) return { locked: true };
    await changeVault(open.key, (items) => applySave(items, pending, { mode, targetId, title }));
    await chrome.storage.session.remove(`pending:${tab.id}`);
    await touch();
    return { saved: true };
  },

  // ---------- passkeys ----------
  // The site's address comes from the browser. The page's content script has already
  // shown the person a card and waited for a real click before it sends these.

  async 'passkey-find'({ rpId, allow, create, userId }, { url }) {
    // A site naming an address that is not its own gets no card at all; the browser handles it.
    if (!rpAllowed(new URL(url).origin, String(rpId))) return { error: 'This site cannot use that passkey address.' };
    const { vault, passkeyRps } = await chrome.storage.local.get(['vault', 'passkeyRps']);
    if (!vault) return { novault: true, items: [] }; // nothing to unlock: the browser handles it
    const open = await unlockedVault();
    if (!open) {
      // Locked. When sign-in does not involve a site KeyVault holds a passkey for, stay out of the way.
      const unknownHere = Array.isArray(passkeyRps) && !passkeyRps.includes(await rpHash(String(rpId)));
      return !create && unknownHere ? { items: [] } : { locked: true, items: [] };
    }
    return {
      items: findPasskeys(open.items, new URL(url).origin, String(rpId), Array.isArray(allow) ? allow.map(String) : []),
      replaces: Boolean(create) && replacesPasskey(open.items, String(rpId), String(userId)),
    };
  },

  async 'passkey-create'({ rpId, challenge, user, exclude }, { url }) {
    const open = await unlockedVault();
    if (!open) return { locked: true };
    let made;
    try {
      made = await createPasskey({
        origin: new URL(url).origin,
        rpId: String(rpId),
        challenge: String(challenge),
        user: { id: String(user?.id), name: user?.name, displayName: user?.displayName },
      });
    } catch (error) {
      return { failed: String(error?.message || error) };
    }
    const { item, result } = made;
    try {
      await changeVault(open.key, (items) => addPasskey(items, item, Array.isArray(exclude) ? exclude.map(String) : []));
    } catch (error) {
      if (error.code === 'exists') return { exists: true };
      throw error;
    }
    await touch();
    return { result, title: item.title };
  },

  async 'passkey-sign'({ id, challenge }, { url }) {
    const open = await unlockedVault();
    if (!open) return { locked: true };
    const item = open.items.find((i) => i.id === id && i.type === 'passkey');
    if (!item) return { error: 'That passkey no longer exists.' };
    const result = await signAssertion(item, { origin: new URL(url).origin, challenge: String(challenge) });
    await touch();
    return { result };
  },

  async unlock() {
    try {
      await chrome.action.openPopup();
      return true;
    } catch {
      return false;
    }
  },
};

// One request at a time per tab, in the order they arrive. Without this, the page
// after a sign-in can ask for the login before it has finished being stored.
const queues = new Map();
function inTurn(tabId, work) {
  const next = (queues.get(tabId) || Promise.resolve()).then(work, work);
  queues.set(tabId, next);
  return next;
}

export function listenToPages() {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || message?.from !== 'page') return;
    if (!sender.tab || sender.frameId !== 0 || !/^https?:/.test(sender.url)) return;
    if (!Object.hasOwn(handlers, message.type)) return;
    inTurn(sender.tab.id, () => handlers[message.type](message, sender)).then(
      (result) => sendResponse(result ?? null),
      (error) => sendResponse({ error: error.message }),
    );
    return true;
  });

  chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove([`pending:${tabId}`, `user:${tabId}`]));
}
