// The small window that stands in for the browser's own sign-in box.
// It lists the logins saved for the waiting site. Passwords stay in the background.

import { openVault } from './lib/crypto.js';
import { startSession } from './lib/session.js';
import { localStore } from './lib/syncstore.js';
import { h, dial, monogram } from './lib/dom.js';

const CLICK_DELAY_MS = 400; // the window can appear under a click or key press meant for the page
const AWAKE_MS = 20_000;
const app = document.getElementById('app');
const token = location.hash.slice(1);
let shownAt = 0;

const ask = (type, data = {}) => chrome.runtime.sendMessage({ ...data, from: 'signin', type, token }).catch(() => ({ gone: true }));
const settled = () => Date.now() - shownAt >= CLICK_DELAY_MS;
const send = async (type, data) => { if (settled()) show(await ask(type, data)); };

function loginList(items) {
  return h('ul', {}, ...items.map((item) => h('li', {},
    h('button', { type: 'button', className: 'open', onclick: () => send('choose', { id: item.id }) },
      monogram(item.title),
      h('span', { className: 'text' },
        h('span', { className: 'title', textContent: item.title }),
        h('span', { className: 'sub', textContent: item.username || 'No username' }))))));
}

function unlockForm() {
  const master = h('input', { type: 'password', name: 'master', autocomplete: 'current-password', required: true });
  const error = h('p', { className: 'error', role: 'alert' });
  const submit = h('button', { type: 'submit', className: 'primary wide', textContent: 'Unlock' });
  return h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      error.textContent = '';
      submit.disabled = true;
      try {
        const opened = await openVault(await localStore.get('vault'), master.value, await localStore.get('secretKey'));
        await startSession(opened.key);
        show(await ask('state'));
      } catch (e) {
        error.textContent = e.message;
      } finally {
        submit.disabled = false;
      }
    },
  }, h('label', {}, h('span', { textContent: 'Master password' }), master), error, submit);
}

function show(view) {
  if (!view || view.gone) return window.close();
  shownAt = Date.now();
  app.replaceChildren(
    h('header', { className: 'bar' }, h('span', { className: 'brand' }, dial(24)), h('h1', { textContent: `Sign in to ${view.host}` })),
    h('div', { className: 'scroll' },
      h('p', { className: 'lead', textContent: view.locked ? 'KeyVault is locked. Unlock it to use a saved login for this site.' : 'This site is asking for a username and password. Choose a login to send.' }),
      !view.secure && h('p', { className: 'error', textContent: 'This connection is not encrypted. Others on the network could read the password.' }),
      view.locked ? unlockForm() : loginList(view.items)),
    h('footer', { className: 'bar' },
      h('button', { type: 'button', textContent: "Use browser's box", onclick: () => send('browser') }),
      h('button', { type: 'button', textContent: 'Cancel', onclick: () => send('cancel') })),
  );
  app.querySelector('input, .open')?.focus();
}

// Unlocked from the toolbar instead, or locked again while waiting.
chrome.storage.session.onChanged.addListener(async (changes) => {
  if (changes.key && Boolean(changes.key.newValue) !== Boolean(changes.key.oldValue)) show(await ask('state'));
});
setInterval(async () => { if ((await ask('awake'))?.gone) window.close(); }, AWAKE_MS);
show(await ask('state'));
