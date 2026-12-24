// Some sites ask for a password through the browser's own sign-in box, not a page.
// Nothing can type into that box, so KeyVault answers before it appears: it opens a
// small window (signin.html), and sends a login only after you click it there.
// Whenever KeyVault has nothing to offer, the browser's box appears as usual.

import { suggestionsFor } from './logins.js';
import { hostOf } from './url.js';

const SCHEMES = ['basic', 'digest'];
const BROWSER_BOX = {}; // an empty answer means "browser, you ask"
const CANCEL = { cancel: true };

export function createSiteSignIn({ vaultState, openWindow, closeWindow, used }) {
  const waiting = new Map(); // token -> a site waiting for your click
  const tried = new Map(); // request -> places a login was already sent, so a wrong one is never repeated

  function finish(entry, answer) {
    if (waiting.get(entry.token) !== entry) return;
    waiting.delete(entry.token);
    for (const [requestId, reply] of entry.requests) {
      if (answer.authCredentials) tried.set(requestId, (tried.get(requestId) || new Set()).add(entry.place));
      reply(answer);
    }
    if (entry.windowId !== undefined) closeWindow(entry.windowId);
  }

  async function challenge(request, reply) {
    const { requestId, url, realm, scheme } = request;
    // Only a page you opened yourself: no proxies, and no pictures or frames inside a page.
    const ours = !request.isProxy && request.type === 'main_frame' && request.tabId >= 0
      && request.documentLifecycle !== 'prerender' && SCHEMES.includes(String(scheme).toLowerCase());
    const { origin } = new URL(url);
    const place = JSON.stringify([origin, realm]);
    if (!ours || tried.get(requestId)?.has(place)) return reply(BROWSER_BOX);

    const same = [...waiting.values()].find((entry) => entry.place === place);
    if (same) return void same.requests.set(requestId, reply);

    const entry = { token: crypto.randomUUID(), origin, place, requests: new Map([[requestId, reply]]) };
    waiting.set(entry.token, entry);
    try {
      const vault = await vaultState();
      if (!vault.locked && !suggestionsFor(vault.items || [], origin).length) return finish(entry, BROWSER_BOX);
      if (!waiting.has(entry.token)) return;
      const windowId = await openWindow(entry.token, request.tabId);
      if (waiting.has(entry.token)) entry.windowId = windowId;
      else closeWindow(windowId); // the page went away while the window was opening
    } catch {
      finish(entry, BROWSER_BOX);
    }
  }

  // Messages from the sign-in window. It never receives a password.
  async function handle(token, message) {
    const entry = waiting.get(token);
    if (!entry) return { gone: true };
    if (message.type === 'browser') finish(entry, BROWSER_BOX);
    if (message.type === 'cancel') finish(entry, CANCEL);
    if (!waiting.has(token)) return { gone: true };

    const view = { host: hostOf(entry.origin), secure: entry.origin.startsWith('https:') };
    const vault = await vaultState();
    if (vault.locked) return { ...view, locked: true };
    const items = suggestionsFor(vault.items || [], entry.origin);
    if (!items.length) {
      finish(entry, BROWSER_BOX);
      return { gone: true };
    }
    if (message.type === 'choose' && items.some((i) => i.id === message.id)) {
      const { username, password } = vault.items.find((i) => i.id === message.id);
      finish(entry, { authCredentials: { username: username || '', password: password || '' } });
      await used();
      return { gone: true };
    }
    return { ...view, locked: false, items };
  }

  // The page loaded, failed, or its tab was closed.
  function ended(requestId) {
    tried.delete(requestId);
    for (const entry of waiting.values()) {
      if (entry.requests.delete(requestId) && !entry.requests.size) finish(entry, CANCEL);
    }
  }

  function windowClosed(windowId) {
    for (const entry of waiting.values()) if (entry.windowId === windowId) finish(entry, CANCEL);
  }

  return { challenge, handle, ended, windowClosed };
}

const WIDTH = 400;
const HEIGHT = 440;

async function openWindow(token, tabId) {
  const { windowId } = await chrome.tabs.get(tabId);
  const over = await chrome.windows.get(windowId);
  const { id } = await chrome.windows.create({
    url: `signin.html#${token}`,
    type: 'popup',
    width: WIDTH,
    height: HEIGHT,
    left: Math.round((over.left ?? 0) + Math.max(0, ((over.width ?? WIDTH) - WIDTH) / 2)),
    top: Math.round((over.top ?? 0) + 90),
  });
  return id;
}

export function listenForSiteSignIn({ vaultState, used }) {
  // Without the permission (an older browser), the browser's own box is all there is.
  if (!chrome.webRequest?.onAuthRequired) return;
  const signIn = createSiteSignIn({ vaultState, used, openWindow, closeWindow: (id) => chrome.windows.remove(id).catch(() => {}) });
  const pages = { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] };
  chrome.webRequest.onAuthRequired.addListener((request, reply) => { signIn.challenge(request, reply); }, pages, ['asyncBlocking']);
  chrome.webRequest.onCompleted.addListener(({ requestId }) => signIn.ended(requestId), pages);
  chrome.webRequest.onErrorOccurred.addListener(({ requestId }) => signIn.ended(requestId), pages);
  chrome.windows.onRemoved.addListener(signIn.windowClosed);

  // Only our own window may ask. Its regular messages also keep this worker awake,
  // because a page waiting for an answer would be forgotten if it went to sleep.
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.from !== 'signin' || sender.id !== chrome.runtime.id) return;
    if (!sender.url?.startsWith(chrome.runtime.getURL('signin.html'))) return;
    signIn.handle(message.token, message).then(sendResponse, () => sendResponse({ gone: true }));
    return true;
  });
}
