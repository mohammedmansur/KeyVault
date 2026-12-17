// Every screen to do with syncing through your private GitHub repository.

import { openVault, decryptItems } from './lib/crypto.js';
import { normalizeSecretKey } from './lib/secretkey.js';
import { createGitHub, parseRepo } from './lib/github.js';
import * as engine from './lib/syncengine.js';
import { localStore as store, withSyncLock } from './lib/syncstore.js';
import { startSession, touch } from './lib/session.js';
import { mergeItems } from './lib/merge.js';
import { h } from './lib/dom.js';

export const TOKEN_PAGE = 'https://github.com/settings/personal-access-tokens/new?name=KeyVault+sync&contents=write&expires_in=366';
const SOON_DAYS = 14;

export const savedSecretKey = () => store.get('secretKey');
export const syncConfig = () => store.get('sync');
export const requestSync = (resolution) => chrome.runtime.sendMessage({ type: 'sync-now', resolution });

// Runs one change to the sync setup, and hands the new key to the session
// before anything else can sync with the old one.
const exclusive = (work) => withSyncLock(async () => {
  const result = await work();
  if (result?.key) await startSession(result.key);
  return result;
});

const remoteFor = (repoText, token) => {
  const where = parseRepo(repoText);
  const clean = token.trim();
  if (!clean) throw new Error('Paste the GitHub token.');
  return { ...where, token: clean, remote: createGitHub({ ...where, token: clean }) };
};

async function currentRemote(key) {
  const sync = await syncConfig();
  const token = await engine.openToken(key, await store.get('syncToken'));
  const remote = createGitHub({ owner: sync.owner, repo: sync.repo, token });
  await remote.check(); // never upload to a repository that has become public
  return remote;
}

// Throws unless this is the master password of the vault stored here.
const checkPassword = async (password) => openVault(await store.get('vault'), password, await savedSecretKey());

export const changeSyncedPassword = (key, newPassword) => exclusive(async () =>
  engine.changePassword({ store, remote: await currentRemote(key), key, newPassword }));

function setupSheet(sync, secretKey) {
  const text = [
    'KeyVault setup sheet. Print it or keep it on a USB stick, then delete the copy on your PC.',
    '',
    `Repository:  ${sync.owner}/${sync.repo}`,
    `Secret Key:  ${secretKey}`,
    '',
    'On a new PC you also need a GitHub token for that repository and your master password.',
    'Neither is written here.',
    '',
  ].join('\r\n');
  const link = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: 'keyvault-setup-sheet.txt' });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function ago(time) {
  const minutes = Math.floor((Date.now() - time) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`;
}

export async function statusText() {
  const sync = await syncConfig();
  if (!sync) return null;
  const { syncStatus } = await chrome.storage.session.get('syncStatus');
  if (syncStatus?.state === 'needs-password') return { alert: true, text: 'Sync needs your new password' };
  if (syncStatus?.state === 'paused') return { alert: true, text: 'Sync is paused. Tap to fix it' };
  if (syncStatus?.state === 'error') return { alert: true, text: syncStatus.error };
  const days = sync.expires ? (Date.parse(sync.expires.replace(' UTC', 'Z').replace(' ', 'T')) - Date.now()) / 86_400_000 : Infinity;
  if (days < SOON_DAYS) return { alert: true, text: `GitHub token expires in ${Math.max(0, Math.ceil(days))} days` };
  return { alert: false, text: sync.lastSynced ? `Synced ${ago(sync.lastSynced)}` : 'Waiting to sync' };
}

const tokenHelp = () => h('p', { className: 'hint' },
  'The repository must be private. ',
  h('a', { href: TOKEN_PAGE, target: '_blank', rel: 'noreferrer', textContent: 'Create a token' }),
  ', choose Only select repositories, and pick that one repository.');

const remoteFields = ({ field }) => ({
  repo: field('Private repository', { name: 'repo', placeholder: 'yourname/keyvault-data', autocomplete: 'off', required: true }),
  token: field('GitHub token', { name: 'token', type: 'password', autocomplete: 'off', required: true, className: 'secret' }),
});

// Join a vault that another PC already syncs. `hasVault` is false on the first screen.
export function connectForm(ui, hasVault) {
  const { repo, token } = remoteFields(ui);
  const secret = ui.field('Secret Key', { name: 'secretkey', placeholder: 'KV1-…', autocomplete: 'off', required: true, className: 'secret' });
  const master = ui.password("The synced vault's master password", 'syncpass', 'off');
  return h('div', {},
    hasVault && ui.note('Items on this PC are added to the synced vault; nothing is removed. The synced master password then replaces the one on this PC.'),
    tokenHelp(),
    ui.form('Connect', [repo.el, token.el, secret.el, master.el], async () => {
      const secretKey = normalizeSecretKey(secret.input.value);
      const where = remoteFor(repo.input.value, token.input.value);
      const out = await exclusive(() => engine.connect({
        store, ...where, password: master.input.value, secretKey,
        localItems: hasVault ? async () => decryptItems(await store.get('vault'), ui.key()) : [],
      }));
      await ui.unlocked(out.key, out.items);
      ui.toast('Connected and synced.');
    }));
}

function turnOnForm(ui) {
  const { repo, token } = remoteFields(ui);
  const master = ui.password('Confirm your master password', 'syncon', 'off');
  return h('div', {},
    ui.note('First PC: your vault is encrypted with your password and a new Secret Key, then uploaded.'),
    tokenHelp(),
    ui.form('Turn sync on', [repo.el, token.el, master.el], async () => {
      await checkPassword(master.input.value);
      const where = remoteFor(repo.input.value, token.input.value);
      const out = await exclusive(() => engine.turnOn({ store, ...where, password: master.input.value, items: ui.items() }));
      await ui.adopt(out.key, out.items);
      secretKeyView(ui, out.secretKey);
    }));
}

function secretKeyView(ui, secretKey) {
  ui.screen({
    title: 'Your Secret Key',
    back: () => ui.settingsView('sync'),
    body: [
      ui.note('You need this key, your token and your master password to connect another PC. Print it or keep it somewhere safe.'),
      h('p', { className: 'secretkey', textContent: secretKey }),
      ui.button('Save setup sheet', async () => setupSheet(await syncConfig(), secretKey), 'primary wide'),
    ],
  });
}

async function historyList(ui) {
  const history = (await store.get('history')) || [];
  if (!history.length) return ui.note('Nothing yet. A copy is kept each time a sync changes this PC.');
  const rows = await Promise.all(history.map(async (sealed, i) => {
    const old = await decryptItems(sealed, ui.key()).catch(() => null);
    if (!old) return null;
    return h('p', { className: 'historyrow' },
      h('span', { textContent: `${i + 1} change${i ? 's' : ''} ago: ${old.length} items` }),
      ui.button('Bring back', async () => {
        const { items, added, changed } = mergeItems(ui.items(), old, undefined, 'earlier version');
        await ui.save(items);
        ui.toast(`Brought back ${added + changed} items. Nothing was removed.`);
      }, 'small'));
  }));
  return h('div', {}, ...rows.filter(Boolean));
}

// The Settings → Sync section.
export async function syncSection(ui) {
  const sync = await syncConfig();
  if (!sync) {
    return ui.section('Sync between PCs',
      ui.section('Turn sync on (first PC)', turnOnForm(ui)),
      ui.section('Connect to a vault I already sync', connectForm(ui, true)));
  }

  const status = await statusText();
  const master = () => ui.password('Master password', 'syncconfirm', 'off');
  const show = master();
  const newToken = ui.field('New GitHub token', { name: 'newtoken', type: 'password', autocomplete: 'off', required: true, className: 'secret' });
  const leave = master();

  return ui.section('Sync between PCs',
    ui.note(`${sync.owner}/${sync.repo}. ${status.text}.`),
    ui.button('Sync now', async () => {
      await requestSync();
      await ui.settingsView('sync');
      ui.toast((await statusText()).text);
    }, 'wide'),
    ui.section('Secret Key and setup sheet',
      ui.form('Show Secret Key', [show.el], async () => {
        await checkPassword(show.input.value);
        secretKeyView(ui, await savedSecretKey());
      })),
    ui.section('Replace the GitHub token',
      tokenHelp(),
      ui.form('Save token', [newToken.el], async () => {
        const where = remoteFor(`${sync.owner}/${sync.repo}`, newToken.input.value);
        await where.remote.check();
        await withSyncLock(async () => store.set({ syncToken: await engine.sealToken(ui.key(), where.token) }));
        await touch();
        await requestSync();
        await ui.settingsView('sync');
        ui.toast('Token replaced.');
      })),
    ui.section('Earlier versions', await historyList(ui)),
    ui.section('Disconnect this PC',
      ui.note('Keeps your items here, protected by your master password only, and removes the token and Secret Key. GitHub and your other PC are not changed.'),
      ui.form('Disconnect', [leave.el], async () => {
        const out = await exclusive(() => engine.disconnect({ store, password: leave.input.value }));
        await ui.unlocked(out.key, out.items);
        ui.toast('Disconnected.');
      })),
  );
}

// What to do when a sync could not finish by itself.
export async function problemView(ui) {
  const { syncStatus } = await chrome.storage.session.get('syncStatus');
  const back = ui.listView;
  const done = async () => {
    await requestSync();
    await ui.listView();
  };

  if (syncStatus?.state === 'needs-password') {
    const password = ui.password('New master password', 'adoptpass', 'off');
    const secret = ui.field('Secret Key (only if it changed)', { name: 'adoptkey', type: 'password', autocomplete: 'off', className: 'secret' });
    return ui.screen({
      title: 'Password changed',
      back,
      body: [
        ui.note('The master password or Secret Key was changed on another PC. Enter the new one to keep syncing. Nothing on this PC is lost.'),
        ui.form('Continue', [password.el, secret.el], async () => {
          const secretKey = secret.input.value.trim() ? normalizeSecretKey(secret.input.value) : await savedSecretKey();
          await exclusive(async () => engine.adoptPassword({
            store, remote: await currentRemote(ui.key()), key: ui.key(),
            password: password.input.value, secretKey,
          }));
          await ui.reload();
          await done();
        }),
      ],
    });
  }

  if (syncStatus?.reason === 'removals') {
    const { incoming, outgoing } = syncStatus;
    const resolve = async (resolution) => {
      await requestSync(resolution);
      await ui.listView();
    };
    return ui.screen({
      title: 'Check before deleting',
      back,
      body: [
        ui.note(`Syncing would remove ${incoming} items from this PC and ${outgoing} from GitHub.`),
        ui.button('Delete on both', () => resolve('delete'), 'danger wide'),
        ui.button('Keep them', () => resolve('keep'), 'primary wide'),
      ],
    });
  }

  if (syncStatus?.state === 'paused') {
    const why = {
      missing: 'The repository no longer holds your vault.',
      older: 'GitHub holds an older copy than the one this PC last synced.',
      damaged: "The file on GitHub can't be read. It may be damaged or altered.",
    }[syncStatus.reason];
    const password = ui.password('Master password', 'replacepass', 'off');
    return ui.screen({
      title: 'Sync is paused',
      back,
      body: [
        ui.note(`${why} Nothing on this PC has changed.`),
        ui.form("Replace GitHub's copy with this PC's", [password.el], async () => {
          await checkPassword(password.input.value);
          await exclusive(async () => engine.replaceRemote({ store, remote: await currentRemote(ui.key()), key: ui.key() }));
          await done();
        }),
        syncStatus.reason === 'older' && ui.button('Combine both instead (removes nothing)', async () => {
          await withSyncLock(() => store.remove('syncBase'));
          await done();
        }, 'wide'),
      ],
    });
  }

  return ui.settingsView('sync');
}
