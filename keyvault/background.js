// Locks the vault after inactivity or when the screen locks,
// wipes the clipboard after you copy a secret, and serves the in-page dropdown.

import { lock, lockIfExpired } from './lib/session.js';
import { listenToPages } from './lib/inpage.js';

listenToPages();

const ensureAlarm = () => chrome.alarms.create('autolock', { periodInMinutes: 0.5 });
chrome.runtime.onInstalled.addListener(ensureAlarm);
chrome.runtime.onStartup.addListener(ensureAlarm);

chrome.idle.onStateChanged.addListener((state) => {
  if (state === 'locked') lock();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'autolock') await lockIfExpired();
  if (alarm.name === 'clear-clipboard') await clearClipboard();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || message?.type !== 'copied') return;
  ensureAlarm();
  chrome.alarms.create('clear-clipboard', { delayInMinutes: 0.5 });
  sendResponse(true);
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
