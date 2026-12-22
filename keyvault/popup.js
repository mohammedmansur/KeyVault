import { createVault, openVault, decryptItems, parseVaultFile } from './lib/crypto.js';
import { startSession, sessionKey, lock, touch, lockMinutes } from './lib/session.js';
import { siteMatches, hostOf, openableUrl } from './lib/url.js';
import { generatePassword } from './lib/generator.js';
import { fillLogin } from './lib/fill.js';
import { importCsv } from './lib/import.js';
import { mergeItems } from './lib/merge.js';
import { applyEdit } from './lib/merge3.js';
import { changeVault, withVaultLock } from './lib/syncstore.js';
import { syncSection, connectForm, problemView, statusText, syncConfig, savedSecretKey, changeSyncedPassword } from './popup-sync.js';
import { exportVault } from './lib/backup.js';
import { otpOf, notesWithoutOtp, parseOtp, totpCode } from './lib/totp.js';
import { h, icon, dial, ring, monogram } from './lib/dom.js';
import { cleanCard, maskedNumber, groupedNumber, cardFillAllowed } from './lib/cards.js';
import { pinMatches, afterPinAttempt, PIN_MIN, PIN_MAX, MAX_WRONG_PINS } from './lib/pin.js';
import { fillCard } from './lib/fillcard.js';
import { formatNumber, formatExpiry, formatAsYouType } from './lib/cardformat.js';
import { packFile, unpackFile, sizeLabel, checkKeyContent } from './lib/keyfile.js';

const MIN_MASTER = 10;
const app = document.getElementById('app');
let items = [];
let key = null;
let filter = 'all';
let redraw = null; // set while the list is on screen

// ---------- building blocks ----------

const show = (...children) => app.replaceChildren(...children.filter(Boolean));
const button = (text, onclick, className = '') => h('button', { type: 'button', textContent: text, onclick, className });
const iconButton = (name, label, onclick) =>
  h('button', { type: 'button', className: 'icon', 'aria-label': label, title: label, onclick }, icon(name));
const field = (label, props, tag = 'input') => {
  const input = h(tag, props);
  return { input, el: h('label', {}, h('span', { textContent: label }), input) };
};
const password = (label, name, autocomplete) =>
  field(label, { type: 'password', name, autocomplete, required: true });

// A full screen: fixed top bar, scrolling middle, optional fixed bottom bar.
function screen({ title, back, actions = [], body, footer }) {
  redraw = null;
  show(
    h('header', { className: 'bar' },
      back ? iconButton('back', 'Back', back) : h('span', { className: 'brand' }, dial(24)),
      h('h1', { textContent: title }),
      ...actions,
    ),
    h('div', { className: 'scroll' }, ...body),
    footer && h('footer', { className: 'bar' }, ...footer),
  );
}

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

// ---------- vault ----------

const loadVault = async () => (await chrome.storage.local.get('vault')).vault;

// `base` is the list the change was made from. A sync may have moved on since.
async function save(nextItems, base = items) {
  if (!(await sessionKey())) {
    key = null;
    await start();
    throw new Error('The vault locked. Unlock it and try again.');
  }
  items = await changeVault(key, (current) => applyEdit(base, current, nextItems));
  await touch();
}

// The list as it looked to a screen showing `item`, however old that screen is.
const asShown = (item) => (item.id ? items.map((i) => (i.id === item.id ? item : i)) : items);

async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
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

// ---------- locked screens ----------

function door(title, text, ...children) {
  redraw = null;
  show(
    h('div', { className: 'door' }, dial(80), h('h1', { textContent: title }), h('p', { textContent: text })),
    h('div', { className: 'scroll' }, ...children),
  );
}

function setupView() {
  const first = password('Master password', 'new', 'new-password');
  const again = password('Type it again', 'confirm', 'new-password');
  const meter = h('p', { className: 'hint', textContent: `At least ${MIN_MASTER} characters. A few random words works well.` });
  first.input.addEventListener('input', () => {
    const n = first.input.value.length;
    meter.textContent = n < MIN_MASTER ? `${MIN_MASTER - n} more characters needed` : n < 16 ? 'Good. Longer is stronger.' : 'Strong length.';
  });
  door('Create your vault', 'Your master password is never saved. If you forget it, nobody can recover your data.',
    form('Create vault', [first.el, meter, again.el], async () => {
      if (first.input.value.length < MIN_MASTER) throw new Error(`Use at least ${MIN_MASTER} characters.`);
      if (first.input.value !== again.input.value) throw new Error("The two passwords don't match.");
      const { vault, key: newKey } = await createVault(first.input.value);
      await chrome.storage.local.set({ vault });
      await unlocked(newKey, []);
    }),
    section('Connect to my synced vault', connectForm(syncUi, false)),
    section('Restore from an export file', restoreForm()),
  );
  first.input.focus();
}

function unlockView() {
  const master = password('Master password', 'master', 'current-password');
  door('KeyVault is locked', 'Your data stays encrypted on this computer.',
    form('Unlock', [master.el], async () => {
      const opened = await openVault(await loadVault(), master.input.value, await savedSecretKey());
      await unlocked(opened.key, opened.items);
    }),
  );
  master.input.focus();
}

// ---------- using an item ----------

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
      'no-fields': 'No sign-in boxes found. Use the copy buttons.',
      moved: 'The page changed. Try again.',
    }[result]);
  } catch {
    toast("Chrome doesn't allow filling this page. Use the copy buttons.");
  }
}

// Live authenticator codes. The ring empties as the code runs out.
const liveCodes = new Map();
async function refreshCodes() {
  for (const [el, secret] of liveCodes) {
    if (!el.isConnected) { liveCodes.delete(el); continue; }
    const [meter, digits] = el.children;
    try {
      const { code, secondsLeft } = await totpCode(secret);
      const half = Math.ceil(code.length / 2);
      digits.textContent = `${code.slice(0, half)} ${code.slice(half)}`;
      meter.style.setProperty('--left', secondsLeft / parseOtp(secret).period);
      el.classList.toggle('ending', secondsLeft <= 5);
      el.title = `Copy code (${secondsLeft}s left)`;
    } catch {
      digits.textContent = 'Fix this authenticator key';
    }
  }
}
setInterval(refreshCodes, 1000);

function codeButton(secret) {
  const el = h('button', {
    type: 'button',
    className: 'code',
    'aria-label': 'Copy authenticator code',
    onclick: async () => copy((await totpCode(secret)).code, 'Code'),
  }, ring(), h('span'));
  liveCodes.set(el, secret);
  return el;
}

// ---------- list ----------

const subtitle = (item) => {
  if (item.type === 'login') return item.username || hostOf(item.url) || 'No username';
  if (item.type === 'card') return maskedNumber(item.number);
  if (item.type === 'passkey') return `Passkey: ${item.username || item.rpId}`;
  return item.file ? item.file.name : 'API key or secret';
};

async function listView() {
  const tabUrl = (await currentTab())?.url || '';
  const matches = (item) => item.type === 'login' && siteMatches(item.url, tabUrl);
  const search = h('input', { type: 'search', placeholder: 'Search your vault', 'aria-label': 'Search your vault' });
  const results = h('div');

  const row = (item) => {
    const secret = otpOf(item);
    let quick;
    if (matches(item)) quick = button('Fill', () => fill(item), 'primary small');
    else if (item.type === 'card') quick = null; // a card is never used without its PIN
    else if (!item.password) quick = null; // only a file, nothing to copy
    else quick = iconButton('copy', item.type === 'login' ? `Copy password for ${item.title}` : `Copy key ${item.title}`,
      () => copy(item.password, item.type === 'login' ? 'Password' : 'Key'));
    return h('li', {},
      h('button', { type: 'button', className: 'open', onclick: () => detailView(item) },
        monogram(item.title),
        h('span', { className: 'text' },
          h('span', { className: 'title', textContent: item.title }),
          h('span', { className: 'sub', textContent: subtitle(item) }))),
      quick,
      secret && codeButton(secret),
    );
  };

  const group = (heading, list) => list.length
    ? [heading && h('h2', { textContent: heading }), h('ul', {}, ...list.map(row))]
    : [];

  const render = () => {
    const query = search.value.trim().toLowerCase();
    const found = items
      .filter((i) => filter === 'all' || i.type === filter)
      .filter((i) => `${i.title} ${i.username || ''} ${i.url || ''} ${i.file?.name || ''}`.toLowerCase().includes(query))
      .sort((a, b) => a.title.localeCompare(b.title));
    const here = found.filter(matches);
    const rest = found.filter((i) => !matches(i));
    results.replaceChildren(...[
      ...group('For this site', here),
      ...group(here.length ? 'Everything else' : '', rest),
    ].filter(Boolean));
    if (!found.length) {
      results.append(items.length
        ? h('p', { className: 'empty', textContent: 'Nothing matches. Try a different search or filter.' })
        : h('div', { className: 'empty' },
          h('p', { textContent: 'Your vault is empty. Add your first login below, or bring your passwords with you.' }),
          button('Import from 1Password or a browser', () => settingsView('import'))));
    }
    refreshCodes();
  };
  search.addEventListener('input', () => { touch(); render(); });

  const tabs = h('div', { className: 'segmented', role: 'group', 'aria-label': 'Show' },
    ...[['all', 'All'], ['login', 'Logins'], ['key', 'Keys'], ['card', 'Cards'], ['passkey', 'Passkeys']].map(([value, label]) => {
      const tab = button(label, () => {
        filter = value;
        for (const other of tabs.children) other.setAttribute('aria-pressed', String(other === tab));
        render();
      });
      tab.setAttribute('aria-pressed', String(filter === value));
      return tab;
    }));

  const statusLine = h('button', { type: 'button', className: 'syncline', hidden: true, onclick: () => problemView(syncUi) });

  screen({
    title: 'KeyVault',
    actions: [iconButton('settings', 'Settings', () => settingsView()), iconButton('lock', 'Lock', lockNow)],
    body: [h('div', { className: 'find' }, search, tabs), statusLine, results],
    footer: [
      button('Add login', () => editView({ type: 'login', url: /^https?:/.test(tabUrl) ? new URL(tabUrl).origin : '' }), 'primary'),
      button('Add key', () => editView({ type: 'key' })),
      button('Add card', () => editView({ type: 'card' })),
    ],
  });
  render();
  redraw = () => { render(); paintStatus(statusLine); };
  paintStatus(statusLine);
  search.focus();
}

async function paintStatus(line) {
  const status = await statusText();
  line.hidden = !status;
  if (!status) return;
  line.textContent = status.text;
  line.classList.toggle('alert', status.alert);
}

// ---------- one item ----------

// Saves a copy of a stored key file to disk. That copy is not encrypted.
async function download(file) {
  const link = h('a', {
    href: URL.createObjectURL(new Blob([unpackFile(file)], { type: 'application/octet-stream' })),
    download: file.name,
  });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  await touch();
  toast('Downloaded. That copy is not encrypted, so delete it when you are done.');
}

function detailRow(label, value, actions, className = '') {
  return h('div', { className: 'detail' },
    h('div', { className: 'text' }, h('span', { className: 'label', textContent: label }), h('span', { className: `value ${className}`, textContent: value })),
    ...actions);
}

// The saved website, as a link that opens in a new tab.
function websiteLine(item, isLogin) {
  const href = openableUrl(item.url);
  if (!href) return h('p', { textContent: hostOf(item.url) || (isLogin ? 'No website' : 'API key or secret') });
  return h('p', {}, h('a', {
    href,
    target: '_blank',
    rel: 'noopener noreferrer',
    title: `Open ${href} in a new tab`,
    textContent: hostOf(item.url),
    onclick: async (event) => {
      event.preventDefault();
      await chrome.tabs.create({ url: href });
      await touch();
    },
  }));
}

async function detailView(item) {
  if (item.type === 'card') return cardView(item);
  if (item.type === 'passkey') return passkeyView(item);
  const tabUrl = (await currentTab())?.url || '';
  const isLogin = item.type === 'login';
  const what = isLogin ? 'Password' : 'Key';
  const secretRow = detailRow(what, '••••••••••••', [], 'secret');
  const value = secretRow.querySelector('.value');
  let shown = false;
  const reveal = iconButton('eye', `Show ${what.toLowerCase()}`, () => {
    shown = !shown;
    value.textContent = shown ? item.password : '••••••••••••';
    reveal.setAttribute('aria-label', `${shown ? 'Hide' : 'Show'} ${what.toLowerCase()}`);
    reveal.setAttribute('aria-pressed', String(shown));
    touch();
  });
  secretRow.append(reveal, iconButton('copy', `Copy ${what.toLowerCase()}`, () => copy(item.password, what)));
  const secret = otpOf(item);
  const notes = notesWithoutOtp(item.notes);

  screen({
    title: isLogin ? 'Login' : 'API key',
    back: listView,
    actions: [button('Edit', () => editView(item), 'quiet')],
    body: [
      h('div', { className: 'identity' }, monogram(item.title),
        h('div', {}, h('h2', { textContent: item.title }), websiteLine(item, isLogin))),
      h('div', { className: 'sheet' },
        item.username && detailRow('Username', item.username, [iconButton('copy', 'Copy username', () => copy(item.username, 'Username'))]),
        item.password && secretRow,
        item.file && detailRow('Key file', `${item.file.name} (${sizeLabel(item.file.size)})`,
          [button('Download', () => download(item.file), 'small')]),
        secret && h('div', { className: 'detail' }, h('div', { className: 'text' }, h('span', { className: 'label', textContent: 'Authenticator code' }), codeButton(secret))),
        notes && detailRow('Notes', notes, [], 'notes'),
      ),
    ],
    footer: isLogin && siteMatches(item.url, tabUrl) ? [button('Fill on this page', () => fill(item), 'primary')] : null,
  });
  refreshCodes();
}

// A passkey is made by a website's "create passkey" button, never typed in here.
// Its private key is not shown or copied; the person can only look at it and delete it.
function passkeyView(item) {
  screen({
    title: 'Passkey',
    back: listView,
    body: [
      h('div', { className: 'identity' }, monogram(item.title),
        h('div', {}, h('h2', { textContent: item.title }), h('p', { textContent: 'Passkey' }))),
      h('div', { className: 'sheet' },
        detailRow('Website', item.rpId, []),
        item.username && detailRow('Username', item.username, [iconButton('copy', 'Copy username', () => copy(item.username, 'Username'))]),
        item.displayName && item.displayName !== item.username && detailRow('Name', item.displayName, []),
        item.created && detailRow('Created', new Date(item.created).toLocaleDateString(), []),
        detailRow('Passkey ID', `${item.credentialId.slice(0, 10)}…`, []),
      ),
      h('p', { className: 'hint', textContent: "KeyVault signs you in with this passkey on its own website. The key itself can't be shown or copied." }),
    ],
    footer: [deleteButton(item)],
  });
}

function editView(item) {
  if (item.type === 'card') return cardEditView(item);
  const isLogin = item.type === 'login';
  const base = asShown(item);
  const title = field('Name', { name: 'title', required: true, value: item.title || '', autocomplete: 'off' });
  const url = field('Website', { name: 'url', value: item.url || '', placeholder: 'github.com', autocomplete: 'off' });
  const user = field('Username or email', { name: 'username', value: item.username || '', autocomplete: 'off' });
  const secret = field(isLogin ? 'Password' : 'Key or secret', { name: 'secret', type: 'password', required: isLogin, value: item.password || '', autocomplete: 'new-password', className: 'secret' });
  const notes = field('Notes', { name: 'notes', value: notesWithoutOtp(item.notes) }, 'textarea');
  const otp = field('Authenticator key (optional)', { name: 'otp', type: 'password', value: otpOf(item), placeholder: 'Setup key or otpauth:// link', autocomplete: 'off', className: 'secret' });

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

  const remove = deleteButton(item);

  // A Key item can also hold a file. `kept` is the one already saved.
  let kept = item.file || null;
  const chooser = !isLogin && field('Key file (optional)', { type: 'file', name: 'file' });
  const current = kept && detailRow('Saved file', `${kept.name} (${sizeLabel(kept.size)})`, [button('Remove', () => {
    kept = null;
    current.remove();
  }, 'small')]);

  screen({
    title: item.id ? 'Edit item' : isLogin ? 'New login' : 'New API key',
    back: item.id ? () => detailView(item) : listView,
    body: [
      form('Save', [
        title.el,
        isLogin && url.el,
        isLogin && user.el,
        secret.el,
        h('div', { className: 'tools' }, reveal, generate),
        isLogin && otp.el,
        current && h('div', { className: 'sheet' }, current),
        chooser && chooser.el,
        chooser && note('Up to 256 KB. If choosing a file closes this window, open KeyVault in a full tab from Settings → Import.'),
        notes.el,
      ], async () => {
        const chosen = chooser && chooser.input.files[0];
        const file = chosen ? await packFile(chosen) : kept;
        if (!isLogin) checkKeyContent(secret.input.value, file);
        const next = {
          id: item.id || crypto.randomUUID(),
          type: item.type,
          title: title.input.value.trim(),
          url: isLogin ? url.input.value.trim() : '',
          username: isLogin ? user.input.value.trim() : '',
          password: secret.input.value,
          notes: notes.input.value,
          otp: isLogin ? otp.input.value.trim() : '',
          ...(file && { file }),
        };
        if (next.otp) parseOtp(next.otp);
        if (!next.title) throw new Error('Give it a name.');
        await save([...base.filter((i) => i.id !== next.id), next], base);
        await listView();
        toast('Saved.');
      }),
      remove,
    ],
  });
  title.input.focus();
}

// ---------- cards ----------

function deleteButton(item) {
  if (!item.id) return null;
  const base = asShown(item);
  let armed = false;
  const remove = button('Delete item', async () => {
    if (!armed) {
      armed = true;
      remove.textContent = 'Click again to delete for good';
      return;
    }
    await save(base.filter((i) => i.id !== item.id), base);
    await listView();
    toast(items.some((i) => i.id === item.id) ? 'Kept: it was changed on your other PC. Delete it again to remove it.' : 'Deleted.');
  }, 'danger wide');
  return remove;
}

// Every use of a card goes through here: asks for the PIN each time, and
// three wrong PINs in a row lock the vault. The PIN is only ever typed in this window.
function withPin(card, purpose, next) {
  const pin = field('PIN', { type: 'password', name: 'pin', inputMode: 'numeric', maxLength: PIN_MAX, autocomplete: 'off', required: true, className: 'secret' });
  screen({
    title: 'Enter PIN',
    back: () => cardView(card),
    body: [
      h('p', { className: 'hint', textContent: `Enter the PIN for ${card.title} to ${purpose}.` }),
      form('Continue', [pin.el], async () => {
        if (!(await sessionKey())) return lockNow();
        // Wrong guesses are counted per card, so a right PIN on one card can't reset another's count.
        const { pinWrong = {} } = await chrome.storage.session.get('pinWrong');
        const result = afterPinAttempt(pinWrong[card.id] || 0, pinMatches(card, pin.input.value));
        if (result.lock) {
          await lockNow();
          return toast('Too many wrong PINs. The vault is locked.');
        }
        if (result.wrong) {
          await chrome.storage.session.set({ pinWrong: { ...pinWrong, [card.id]: result.wrong } });
          pin.input.value = '';
          const left = MAX_WRONG_PINS - result.wrong;
          throw new Error(`Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left before the vault locks.`);
        }
        await clearWrongPins(card);
        await next();
      }),
      button('Forgot PIN?', () => forgotPinView(card), 'quiet wide'),
    ],
  });
  pin.input.focus();
}

async function clearWrongPins(card) {
  const { pinWrong = {} } = await chrome.storage.session.get('pinWrong');
  delete pinWrong[card.id];
  await chrome.storage.session.set({ pinWrong });
}

function forgotPinView(card) {
  const master = password('Master password', 'master', 'current-password');
  screen({
    title: 'Reset PIN',
    back: () => cardView(card),
    body: [
      h('p', { className: 'hint', textContent: 'Enter your master password to choose a new PIN for this card.' }),
      form('Continue', [master.el], async () => {
        await openVault(await loadVault(), master.input.value, await savedSecretKey());
        await clearWrongPins(card);
        await touch();
        cardEditView(card);
      }),
    ],
  });
  master.input.focus();
}

async function fillCardNow(card) {
  if (!(await sessionKey())) return lockNow();
  const tab = await currentTab();
  if (!cardFillAllowed(tab?.url)) return toast('KeyVault only fills a card into secure (https) pages. Use the copy buttons.');
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: fillCard,
      args: [{ holder: card.holder, number: card.number, expiry: card.expiry, cvc: card.cvc }, new URL(tab.url).origin],
    });
    await touch();
    toast({
      filled: 'Filled.',
      partial: 'Filled some boxes. Use the copy buttons for the rest.',
      'no-fields': 'No card boxes found. Use the copy buttons.',
      moved: 'The page changed. Try again.',
    }[result]);
  } catch {
    toast("Chrome doesn't allow filling this page. Use the copy buttons.");
  }
}

function cardView(item, shown = {}) {
  const secretRow = (label, key, value, shownValue, what) => {
    const row = detailRow(label, shown[key] ? shownValue : value, [], 'secret');
    const eye = iconButton('eye', `${shown[key] ? 'Hide' : 'Show'} ${what}`, () => (shown[key]
      ? cardView(item, { ...shown, [key]: false })
      : withPin(item, `show the ${what}`, () => cardView(item, { ...shown, [key]: true }))));
    eye.setAttribute('aria-pressed', String(!!shown[key]));
    row.append(eye, iconButton('copy', `Copy ${what}`, () => withPin(item, `copy the ${what}`, async () => {
      await copy(item[key], what[0].toUpperCase() + what.slice(1));
      cardView(item, shown);
    })));
    return row;
  };

  screen({
    title: 'Card',
    back: listView,
    actions: [button('Edit', () => withPin(item, 'edit it', () => cardEditView(item)), 'quiet')],
    body: [
      h('div', { className: 'identity' }, monogram(item.title),
        h('div', {}, h('h2', { textContent: item.title }), h('p', { textContent: maskedNumber(item.number) }))),
      h('div', { className: 'sheet' },
        item.holder && detailRow('Name on card', item.holder, []),
        detailRow('Expires', item.expiry, []),
        secretRow('Card number', 'number', maskedNumber(item.number), groupedNumber(item.number), 'number'),
        secretRow('CVC', 'cvc', '•••', item.cvc, 'CVC'),
      ),
    ],
    footer: [button('Fill on this page', () => withPin(item, 'fill the form', async () => {
      await fillCardNow(item);
      if (key) cardView(item);
    }), 'primary')],
  });
}

function cardEditView(item) {
  const base = asShown(item);
  const title = field('Card name', { name: 'title', required: true, value: item.title || '', placeholder: 'Personal Visa', autocomplete: 'off' });
  const holder = field('Name on card', { name: 'holder', value: item.holder || '', autocomplete: 'off' });
  const number = field('Card number', { name: 'number', required: true, value: item.number || '', placeholder: '1234 5678 9012 3456', autocomplete: 'off', inputMode: 'numeric', className: 'secret' });
  const expiry = field('Expiry (MM/YY)', { name: 'expiry', required: true, value: item.expiry || '', placeholder: 'MM/YY', autocomplete: 'off', inputMode: 'numeric' });
  const cvc = field('CVC', { name: 'cvc', type: 'password', required: true, value: item.cvc || '', autocomplete: 'off', inputMode: 'numeric', maxLength: 4, className: 'secret' });
  const pin = field(`PIN (${PIN_MIN} to ${PIN_MAX} digits)`, { name: 'pin', type: 'password', required: true, value: item.pin || '', autocomplete: 'off', inputMode: 'numeric', maxLength: PIN_MAX, className: 'secret' });

  formatAsYouType(number.input, formatNumber);
  formatAsYouType(expiry.input, formatExpiry);
  cvc.input.addEventListener('input', () => { cvc.input.value = cvc.input.value.replace(/\D/g, ''); });

  // A picture of the card that fills in as you type.
  const face = { name: h('span'), number: h('span', { className: 'digits' }), holder: h('span'), expiry: h('span') };
  const card = h('div', { className: 'cardface', 'aria-hidden': 'true' },
    face.name, h('span', { className: 'chip' }), face.number, h('div', {}, face.holder, face.expiry));
  const paint = () => {
    face.name.textContent = title.input.value || 'Card name';
    face.number.textContent = number.input.value || '•••• •••• •••• ••••';
    face.holder.textContent = holder.input.value || 'Name on card';
    face.expiry.textContent = expiry.input.value || 'MM/YY';
  };
  for (const box of [title, holder, number, expiry]) box.input.addEventListener('input', paint);
  paint();

  const reveal = button('Show CVC and PIN', () => {
    const hidden = cvc.input.type === 'password';
    for (const box of [cvc, pin]) box.input.type = hidden ? 'text' : 'password';
    reveal.textContent = hidden ? 'Hide CVC and PIN' : 'Show CVC and PIN';
  });

  screen({
    title: item.id ? 'Edit card' : 'New card',
    back: item.id ? () => cardView(item) : listView,
    body: [
      card,
      form('Save', [
        title.el, holder.el, number.el, h('div', { className: 'pair' }, expiry.el, cvc.el), pin.el,
        h('div', { className: 'tools' }, reveal),
        h('p', { className: 'hint', textContent: "The PIN is asked every time you use this card. Don't reuse your bank card's PIN." }),
      ], async () => {
        const next = cleanCard({
          title: title.input.value,
          holder: holder.input.value,
          number: number.input.value,
          expiry: expiry.input.value,
          cvc: cvc.input.value,
          pin: pin.input.value,
        }, item);
        await save([...base.filter((i) => i.id !== next.id), next], base);
        await listView();
        toast('Saved.');
      }),
      deleteButton(item),
    ],
  });
  title.input.focus();
}

// ---------- settings ----------

function section(title, ...children) {
  return h('details', {}, h('summary', { textContent: title }), h('div', { className: 'inside' }, ...children));
}

const note = (text) => h('p', { className: 'hint', textContent: text });

function restoreForm() {
  const file = field('Export file', { type: 'file', accept: '.json,application/json', required: true });
  const master = password("The file's master password", 'backup', 'off');
  return form('Restore', [file.el, master.el], async () => {
    const chosen = file.input.files[0];
    if (!chosen) throw new Error('Choose an export file.');
    const vault = parseVaultFile(await chosen.text());
    const opened = await openVault(vault, master.input.value);
    await chrome.storage.local.set({ vault });
    await unlocked(opened.key, opened.items);
    toast('Vault restored.');
  });
}

// Erases the vault and everything in it, and starts over at "Create your vault".
function resetForm() {
  const master = password('Your master password', 'reset', 'current-password');
  const word = field('Type ERASE to confirm', { name: 'erase', autocomplete: 'off', required: true });
  return form('Erase everything', [master.el, word.el], async () => {
    if (word.input.value.trim() !== 'ERASE') throw new Error('Type ERASE in capital letters to confirm.');
    await openVault(await loadVault(), master.input.value, await savedSecretKey()); // throws if the password is wrong
    await withVaultLock(() => chrome.storage.local.remove('vault'));
    key = null;
    items = [];
    await lock();
    await start();
    toast('Everything was erased. Create a new vault.');
  });
}

// Adds what's in another PC's export file without replacing this vault.
function mergeForm() {
  const file = field('Export file', { type: 'file', accept: '.json,application/json', required: true });
  const master = password("The file's master password", 'merge', 'off');
  return form('Merge into this vault', [file.el, master.el], async () => {
    const chosen = file.input.files[0];
    if (!chosen) throw new Error('Choose an export file.');
    const opened = await openVault(parseVaultFile(await chosen.text()), master.input.value);
    const { items: merged, added, changed, same } = mergeItems(items, opened.items);
    await save(merged);
    await listView();
    const notes = [
      changed && `${changed} differed, so both are kept (marked "from file")`,
      same && `${same} already there`,
    ].filter(Boolean).join(', ');
    toast(`Added ${added}${notes ? `; ${notes}` : ''}.`);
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

function exportForm() {
  const master = password('Confirm your master password', 'export', 'off');
  return form('Export all credentials', [master.el], async () => {
    if (!(await sessionKey())) return lockNow();
    const { text, count } = await exportVault(await loadVault(), master.input.value, await savedSecretKey());
    const link = h('a', {
      href: URL.createObjectURL(new Blob([text], { type: 'application/json' })),
      download: `keyvault-backup-${new Date().toISOString().slice(0, 10)}.json`,
    });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    master.input.value = '';
    await touch();
    toast(`Exported ${count} ${count === 1 ? 'item' : 'items'}, encrypted.`);
  });
}

async function settingsView(open = 'export') {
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

  const synced = !!(await syncConfig());
  const sections = {
    export: section('Export',
      note('Saves every login, key and authenticator key into one encrypted file. It can only be opened with your master password. Nothing readable is written.'),
      exportForm()),
    import: section('Import from 1Password or a browser',
      note('A CSV file is not encrypted, so delete it after importing. If choosing a file closes this window, use a full tab.'),
      button('Open in a full tab', () => chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') }), 'wide'),
      importForm()),
    restore: section('Restore from an export file',
      ...(synced
        ? [note('Restoring replaces the whole vault, so disconnect sync first. Merge below adds a file without replacing anything.')]
        : [note('Replaces everything in this vault. To keep what is here, use Merge instead.'), restoreForm()])),
    merge: section('Merge an export file',
      note('Adds the items from a file to this vault. Nothing here is removed or overwritten, and your master password stays the same. If choosing a file closes this window, use a full tab.'),
      button('Open in a full tab', () => chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') }), 'wide'),
      mergeForm()),
    reset: section('Reset: erase everything',
      ...(synced
        ? [note('Disconnect sync first. Otherwise the erase would be copied to your GitHub vault and to your other PCs.')]
        : [note('Deletes every login, key, file and card from this PC for good, then returns to the first screen. Export first if you might need any of it. Your master password and the encrypted export files you saved are not changed.'),
          resetForm()])),
    master: section('Change master password',
      form('Change password', [old.el, next.el, again.el], async () => {
        await openVault(await loadVault(), old.input.value, await savedSecretKey());
        if (next.input.value.length < MIN_MASTER) throw new Error(`Use at least ${MIN_MASTER} characters.`);
        if (next.input.value !== again.input.value) throw new Error("The new passwords don't match.");
        if (synced) {
          const changed = await changeSyncedPassword(key, next.input.value);
          await reload(changed.key);
          await listView();
        } else {
          const [created, current] = await withVaultLock(async () => {
            const stored = await decryptItems(await loadVault(), key);
            const made = await createVault(next.input.value, stored);
            await chrome.storage.local.set({ vault: made.vault });
            return [made, stored];
          });
          await unlocked(created.key, current);
        }
        toast('Master password changed. Export a new file.');
      })),
  };
  const sync = await syncSection(syncUi);
  if (open === 'sync') sync.open = true;
  else sections[open].open = true;

  screen({
    title: 'Settings',
    back: listView,
    body: [
      h('label', { className: 'inline' }, h('span', { textContent: 'Lock automatically after' }), minutes),
      sync,
      ...Object.values(sections),
    ],
  });
}

// Takes over a key that was just changed or created.
async function adopt(newKey, newItems) {
  key = newKey;
  items = newItems;
}

async function reload(newKey) {
  key = newKey || (await sessionKey());
  items = await decryptItems(await loadVault(), key);
}

const syncUi = {
  form, field, password, section, note, button, toast, screen, unlocked, listView, settingsView, save, adopt, reload,
  items: () => items,
  key: () => key,
};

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
    redraw?.();
  } catch {
    // Master password changed or backup restored: that code updates the key itself.
  }
});

chrome.storage.session.onChanged.addListener(async (changes) => {
  if (changes.key?.newValue && key) await reload().catch(() => {});
  if (changes.key?.newValue || changes.syncStatus) redraw?.();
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
