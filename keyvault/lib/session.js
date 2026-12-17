// The unlocked key is kept in chrome.storage.session: memory only, never written
// to disk, invisible to web pages, and gone when the browser closes.

import { exportKey, importKey } from './crypto.js';

export const DEFAULT_LOCK_MINUTES = 5;

export async function lockMinutes() {
  const { minutes } = await chrome.storage.local.get('minutes');
  return minutes || DEFAULT_LOCK_MINUTES;
}

export async function startSession(key) {
  await chrome.storage.session.set({ key: await exportKey(key), lastActive: Date.now() });
}

export async function lock() {
  await chrome.storage.session.remove(['key', 'lastActive', 'pinWrong', 'syncStatus']);
}

export async function lockIfExpired() {
  const { key, lastActive } = await chrome.storage.session.get(['key', 'lastActive']);
  if (key && Date.now() - lastActive >= (await lockMinutes()) * 60_000) await lock();
}

export async function sessionKey() {
  await lockIfExpired();
  const { key } = await chrome.storage.session.get('key');
  return key ? importKey(key) : null;
}

export async function touch() {
  const { key } = await chrome.storage.session.get('key');
  if (key) await chrome.storage.session.set({ lastActive: Date.now() });
}
