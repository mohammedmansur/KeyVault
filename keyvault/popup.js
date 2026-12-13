import { createVault, openVault, sealVault, decryptItems, parseVaultFile } from './lib/crypto.js';
import { startSession, sessionKey, lock, touch, lockMinutes } from './lib/session.js';
import { siteMatches, hostOf } from './lib/url.js';
import { generatePassword } from './lib/generator.js';
import { fillLogin } from './lib/fill.js';
import { importCsv } from './lib/import.js';
import { otpOf, notesWithoutOtp, parseOtp, totpCode } from './lib/totp.js';

const MIN_MASTER = 10;
const app = document.getElementById('app');
let items = [];
let key = null;

// Builds elements without innerHTML, so saved text can never run as code.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value);
    else if (name in el) el[name] = value;
    else el.setAttribute(name, value);
  }
  el.append(...children.filter(Boolean));
  return el;
}

const show = (...children) => app.replaceChildren(...children);
const button = (text, onclick, className = '') => h('button', { type: 'button', textContent: text, onclick, className });
const field = (label, props, tag = 'input') => {
  const input = h(tag, props);
  return { input, el: h('label', {}, label, input) };
};
const password = (label, name, autocomplete) =>
  field(label, { type: 'password', name, autocomplete, required: true });

let toastTimer;
function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.textContent = ''), 3500);
}

// A form that shows errors inline and blocks double submits.
function form(submitText, children, onSubmit) {
  const error = h('p', { className: 'error', role: 'alert' });
  const submit = h('button', { type: 'submit', className: 'primary wide', textContent: submitText });
  return h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      error.textContent = '';
      submit.disabled = true;
      try {
        await onSubmit();
      } catch (e) {
        error.textContent = e.message;
      } finally {
        submit.disabled = false;
      }
    },
  }, ...children, error, submit);
}

const loadVault = async () => (await chrome.storage.local.get('vault')).vault;

async function save(nextItems) {
  if (!(await sessionKey())) {
    key = null;
    await start();
    throw new Error('The vault locked. Unlock it and try again.');
  }
  const vault = await sealVault(await loadVault(), key, nextItems);
  await chrome.storage.local.set({ vault });
  items = nextItems;
  await touch();
}

async function unlocked(newKey, newItems) {
  key = newKey;
  items = newItems;
  await startSession(key);
  // Lets a waiting "Save login?" card on the page refresh itself.
  const tab = await currentTab();
  if (tab) chrome.tabs.sendMessage(tab.id, { type: 'unlocked' }).catch(() => {});
  await listView();
}

async function lockNow() {
  await lock();
  key = null;
  items = [];
  await start();
}

function setupView() {
  const first = password('Master password', 'new', 'new-password');
  const again = password('Type it again', 'confirm', 'new-password');
  show(
    h('h1', { textContent: 'Create your vault' }),
    h('p', { className: 'muted', textContent: `Pick a master password of at least ${MIN_MASTER} characters. A few random words works well. It is never saved, so if you forget it nobody can recover your data.` }),
    form('Create vault', [first.el, again.el], async () => {
      if (first.input.value.length < MIN_MASTER) throw new Error(`Use at least ${MIN_MASTER} characters.`);
      if (first.input.value !== again.input.value) throw new Error("The two passwords don't match.");
      const { vault, key: newKey } = await createVault(first.input.value);
      await chrome.storage.local.set({ vault });
      await unlocked(newKey, []);
    }),
    h('h2', { textContent: 'Already have a backup?' }),
    restoreForm(),
  );
  first.input.focus();
}

function unlockView() {
  const master = password('Master password', 'master', 'current-password');
  show(
    h('h1', { textContent: 'KeyVault is locked' }),
    form('Unlock', [master.el], async () => {
      const opened = await openVault(await loadVault(), master.input.value);
      await unlocked(opened.key, opened.items);
    }),
  );
  master.input.focus();
}

async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function copy(value, what) {
  await navigator.clipboard.writeText(value);
  await chrome.runtime.sendMessage({ type: 'copied' });
  await touch();
  toast(`${what} copied. Clipboard clears in 30 seconds.`);
}

async function fill(item) {
  if (!(await sessionKey())) return lockNow();
  const tab = await currentTab();
  if (!tab?.url || !siteMatches(item.url, tab.url)) return toast("This page doesn't match the saved website.");
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: fillLogin,
      args: [item.username || '', item.password || '', new URL(tab.url).origin],
    });
    await touch();
    toast({
      filled: 'Filled.',
      'username-only': 'Username filled. Go to the next step, then click Fill again.',
      'no-fields': 'No sign-in boxes found. Use the Copy buttons.',
      moved: 'The page changed. Try again.',
    }[result]);
  } catch {
    toast("Chrome doesn't allow filling this page. Use the Copy buttons.");
  }
}

// Live authenticator codes in the list.
const codeLines = new Map();
async function refreshCodes() {
  for (const [line, secret] of codeLines) {
    if (!line.isConnected) { codeLines.delete(line); continue; }
    try {
      const { code, secondsLeft } = await totpCode(secret);
      line.textContent = `${code.slice(0, 3)} ${code.slice(3)}  ·  ${secondsLeft}s`;
    } catch {
      line.textContent = 'Authenticator key is not valid. Edit to fix it.';
    }
  }
}
setInterval(refreshCodes, 1000);

async function copyCode(secret) {
  const { code, secondsLeft } = await totpCode(secret);
  await copy(code, `Code (${secondsLeft}s left)`);
}

async function listView() {
  const tabUrl = (await currentTab())?.url || '';
  const search = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search' });
  const list = h('ul');
  const matches = (item) => item.type === 'login' && siteMatches(item.url, tabUrl);

  const row = (item) => {
    const actions = item.type === 'login'
      ? [
          matches(item) && button('Fill', () => fill(item), 'primary'),
          item.username && button('Copy username', () => copy(item.username, 'Username')),
          button('Copy password', () => copy(item.password, 'Password')),
        ]
      : [button('Copy key', () => copy(item.password, 'Key'), 'primary')];
    const secret = otpOf(item);
    const code = secret && h('div', { className: 'code' });
    if (code) {
      codeLines.set(code, secret);
      actions.push(button('Copy code', () => copyCode(secret)));
    }
    return h('li', { className: matches(item) ? 'match' : '' },
      h('div', { className: 'title', textContent: item.title }),
      h('div', { className: 'sub', textContent: item.type === 'login' ? [item.username, hostOf(item.url)].filter(Boolean).join(' · ') : 'API key / secret' }),
      code,
      h('div', { className: 'actions' }, ...actions, button('Edit', () => editView(item))),
    );
  };

  const render = () => {
    const query = search.value.trim().toLowerCase();
    const found = items
      .filter((i) => `${i.title} ${i.username || ''} ${i.url || ''}`.toLowerCase().includes(query))
      .sort((a, b) => matches(b) - matches(a) || a.title.localeCompare(b.title));
    list.replaceChildren(...found.map(row));
    refreshCodes();
    if (!found.length) {
      list.append(h('p', { className: 'muted', textContent: items.length ? 'Nothing matches your search.' : 'Your vault is empty. Add a login or a key to get started.' }));
    }
  };
  search.addEventListener('input', () => { touch(); render(); });

  show(
    h('header', {},
      h('h1', { textContent: 'KeyVault' }),
      button('Settings', settingsView),
      button('Lock', lockNow),
    ),
    h('div', { className: 'actions' },
      button('+ Login', () => editView({ type: 'login', url: /^https?:/.test(tabUrl) ? new URL(tabUrl).origin : '' }), 'primary'),
      button('+ API key', () => editView({ type: 'key' })),
    ),
    search,
    list,
  );
  render();
  search.focus();
}

function editView(item) {
  const isLogin = item.type === 'login';
  const title = field('Name', { name: 'title', required: true, value: item.title || '', autocomplete: 'off' });
  const url = field('Website', { name: 'url', value: item.url || '', placeholder: 'github.com', autocomplete: 'off' });
  const user = field('Username or email', { name: 'username', value: item.username || '', autocomplete: 'off' });
  const secret = field(isLogin ? 'Password' : 'Key or secret', { name: 'secret', type: 'password', required: true, value: item.password || '', autocomplete: 'new-password' });
  const notes = field('Notes', { name: 'notes', value: notesWithoutOtp(item.notes) }, 'textarea');
  const otp = field('Authenticator key (2FA, optional)', { name: 'otp', type: 'password', value: otpOf(item), placeholder: 'Setup key or otpauth:// link', autocomplete: 'off' });

  const reveal = button('Show', () => {
    const hidden = secret.input.type === 'password';
    secret.input.type = hidden ? 'text' : 'password';
    reveal.textContent = hidden ? 'Hide' : 'Show';
  });
  const generate = isLogin && button('Generate', () => {
    secret.input.value = generatePassword(20);
    secret.input.type = 'text';
    reveal.textContent = 'Hide';
  });

  let armed = false;
  const remove = item.id && button('Delete', async () => {
    if (!armed) {
      armed = true;
      remove.textContent = 'Click again to delete for good';
      return;
    }
    await save(items.filter((i) => i.id !== item.id));
    await listView();
  }, 'danger');

  show(
    h('header', {},
      h('h1', { textContent: item.id ? 'Edit' : isLogin ? 'New login' : 'New API key' }),
      button('Back', listView),
    ),
    form('Save', [
      title.el,
      isLogin && url.el,
      isLogin && user.el,
      h('div', { className: 'row' }, secret.el, reveal, generate),
      isLogin && otp.el,
      notes.el,
    ], async () => {
      const next = {
        id: item.id || crypto.randomUUID(),
        type: item.type,
        title: title.input.value.trim(),
        url: isLogin ? url.input.value.trim() : '',
        username: isLogin ? user.input.value.trim() : '',
        password: secret.input.value,
        notes: notes.input.value,
        otp: isLogin ? otp.input.value.trim() : '',
      };
      if (next.otp) parseOtp(next.otp);
      if (!next.title) throw new Error('Give it a name.');
      await save([...items.filter((i) => i.id !== next.id), next]);
      await listView();
      toast('Saved.');
    }),
    remove && h('p', {}, remove),
  );
  title.input.focus();
}

function restoreForm() {
  const file = field('Backup file', { type: 'file', accept: '.json,application/json', required: true });
  const master = password("The backup's master password", 'backup', 'off');
  return form('Restore backup', [file.el, master.el], async () => {
    const chosen = file.input.files[0];
    if (!chosen) throw new Error('Choose a backup file.');
    const vault = parseVaultFile(await chosen.text());
    const opened = await openVault(vault, master.input.value);
    await chrome.storage.local.set({ vault });
    await unlocked(opened.key, opened.items);
    toast('Backup restored.');
  });
}

function importForm() {
  const file = field('CSV file from 1Password or your browser', { type: 'file', accept: '.csv,text/csv', required: true });
  return form('Import passwords', [file.el], async () => {
    const chosen = file.input.files[0];
    if (!chosen) throw new Error('Choose a CSV file.');
    const result = importCsv(await chosen.text(), items);
    await save(result.items);
    await listView();
    const notes = [
      result.duplicates && `${result.duplicates} already there`,
      result.archived && `${result.archived} archived skipped`,
      result.empty && `${result.empty} without a password skipped`,
      result.codes && `${result.codes} with authenticator codes`,
    ].filter(Boolean).join(', ');
    toast(`Imported ${result.added}${notes ? `; ${notes}` : ''}. Now delete the CSV file.`);
  });
}

async function exportBackup() {
  const blob = new Blob([JSON.stringify(await loadVault())], { type: 'application/json' });
  const link = h('a', { href: URL.createObjectURL(blob), download: `keyvault-backup-${new Date().toISOString().slice(0, 10)}.json` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function settingsView() {
  const minutes = h('select', {
    onchange: async () => {
      await chrome.storage.local.set({ minutes: Number(minutes.value) });
      await touch();
      toast('Saved.');
    },
  }, ...[1, 5, 15, 60].map((n) => h('option', { value: String(n), textContent: n === 1 ? '1 minute' : `${n} minutes` })));
  minutes.value = String(await lockMinutes());

  const old = password('Current master password', 'old', 'current-password');
  const next = password('New master password', 'next', 'new-password');
  const again = password('Type the new one again', 'again', 'new-password');

  show(
    h('header', {}, h('h1', { textContent: 'Settings' }), button('Back', listView)),
    h('label', {}, 'Lock automatically after', minutes),
    h('h2', { textContent: 'Backup' }),
    h('p', { className: 'muted', textContent: 'The backup file is encrypted with your master password. Keep a copy on a USB stick. If you remove the extension, the vault is erased.' }),
    button('Download backup', exportBackup, 'wide'),
    h('h2', { textContent: 'Import from 1Password or a browser' }),
    h('p', {}, button('Open in a full tab', () => chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') }))),
    h('p', { className: 'muted', textContent: 'Use a full tab if choosing a file closes this window. A CSV file is not encrypted, so delete it after importing.' }),
    importForm(),
    h('h2', { textContent: 'Restore (replaces everything in this vault)' }),
    restoreForm(),
    h('h2', { textContent: 'Change master password' }),
    form('Change password', [old.el, next.el, again.el], async () => {
      await openVault(await loadVault(), old.input.value);
      if (next.input.value.length < MIN_MASTER) throw new Error(`Use at least ${MIN_MASTER} characters.`);
      if (next.input.value !== again.input.value) throw new Error("The new passwords don't match.");
      const created = await createVault(next.input.value, items);
      await chrome.storage.local.set({ vault: created.vault });
      await unlocked(created.key, items);
      toast('Master password changed. Download a new backup.');
    }),
  );
}

async function start() {
  const vault = await loadVault();
  if (!vault) return setupView();
  key = await sessionKey();
  if (!key) return unlockView();
  try {
    items = await decryptItems(vault, key);
  } catch {
    await lock();
    return unlockView();
  }
  await touch();
  await listView();
}

// A login saved from a web page must not be overwritten by this window's older copy.
chrome.storage.local.onChanged.addListener(async (changes) => {
  if (!changes.vault?.newValue || !key) return;
  try {
    items = await decryptItems(changes.vault.newValue, key);
  } catch {
    // Master password changed or backup restored: that code updates the key itself.
  }
});

// If the vault locks while this window is open, clear the screen.
chrome.storage.session.onChanged.addListener((changes) => {
  if (changes.key && !changes.key.newValue && key) {
    key = null;
    items = [];
    unlockView();
  }
});

start();
