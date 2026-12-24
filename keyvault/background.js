// Locks the vault after inactivity or when the screen locks,
// wipes the clipboard after you copy a secret, serves the in-page dropdown,
// answers the browser's own sign-in box,
// and keeps the vault in step with your GitHub repository when sync is on.

import { lock, lockIfExpired, touch } from './lib/session.js';
import { listenToPages, refreshPasskeyMarker, vaultState } from './lib/inpage.js';
import { listenForSiteSignIn } from './lib/siteauth.js';
import { createSyncRunner, fromExtensionPage } from './lib/syncrunner.js';

listenToPages();
listenForSiteSignIn({ vaultState, used: touch });

const ensureAlarm = () => {
  chrome.alarms.create('autolock', { periodInMinutes: 0.5 });
  chrome.alarms.create('sync', { periodInMinutes: 5 });
};
chrome.runtime.onInstalled.addListener(ensureAlarm);
chrome.runtime.onStartup.addListener(ensureAlarm);

chrome.idle.onStateChanged.addListener((state) => {
  if (state === 'locked') lock();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'autolock') await lockIfExpired();
  if (alarm.name === 'clear-clipboard') await clearClipboard();
  if (alarm.name === 'sync' || alarm.name === 'sync-soon') await sync();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || message?.type !== 'copied') return;
  ensureAlarm();
  chrome.alarms.create('clear-clipboard', { delayInMinutes: 0.5 });
  sendResponse(true);
});

const sync = createSyncRunner();
let soon;

// A few seconds after a change; the alarm covers the worker being put to sleep first.
chrome.storage.local.onChanged.addListener(async (changes) => {
  if (changes.vault) refreshPasskeyMarker().catch(() => {});
  if (!changes.vault || !(await chrome.storage.local.get('sync')).sync) return;
  clearTimeout(soon);
  soon = setTimeout(sync, 3000);
  chrome.alarms.create('sync-soon', { delayInMinutes: 0.5 });
});

// Right after unlocking.
chrome.storage.session.onChanged.addListener((changes) => {
  if (changes.key?.newValue && !changes.key.oldValue) {
    refreshPasskeyMarker().catch(() => {});
    sync();
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'sync-now' || !fromExtensionPage(sender, chrome.runtime)) return;
  sync(message.resolution).then(sendResponse);
  return true;
});

async function clearClipboard() {
  if (!(await chrome.offscreen.hasDocument())) {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['CLIPBOARD'],
      justification: 'Clear a copied password from the clipboard.',
    });
  }
  await chrome.runtime.sendMessage({ type: 'wipe-clipboard' });
  await chrome.offscreen.closeDocument();
}
