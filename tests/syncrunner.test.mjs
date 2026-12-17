import test from 'node:test';
import assert from 'node:assert/strict';
import { createSyncRunner, fromExtensionPage } from '../keyvault/lib/syncrunner.js';
import { createSyncedVault } from '../keyvault/lib/crypto.js';
import { newSecretKey } from '../keyvault/lib/secretkey.js';
import { sealToken } from '../keyvault/lib/syncengine.js';
import { startSession, lock } from '../keyvault/lib/session.js';

function area() {
  const data = {};
  return {
    data,
    get: async (names) => Object.fromEntries([].concat(names).filter((n) => n in data).map((n) => [n, data[n]])),
    set: async (values) => Object.assign(data, values),
    remove: async (names) => { for (const n of [].concat(names)) delete data[n]; },
  };
}
globalThis.chrome = { storage: { local: area(), session: area() } };

const { key } = await createSyncedVault('correct horse battery', newSecretKey(), []);
const local = chrome.storage.local.data;
const session = chrome.storage.session.data;
const log = [];
const runner = createSyncRunner({
  makeRemote: ({ token }) => ({ check: async () => { log.push(`check ${token}`); return { expires: 'later' }; } }),
  run: async () => { log.push('start'); await new Promise((r) => setTimeout(r, 20)); log.push('end'); return { state: 'unchanged' }; },
});

test('nothing happens while sync is off or the vault is locked', async () => {
  assert.equal((await runner()).state, 'off');
  local.sync = { owner: 'u', repo: 'r' };
  local.syncToken = await sealToken(key, 'tok');
  await lock();
  assert.equal((await runner()).state, 'locked');
  assert.deepEqual(log, []);
});

test('syncs run one after another and never postpone the auto-lock', async () => {
  await startSession(key);
  session.lastActive = Date.now() - 60_000;
  const before = session.lastActive;
  await Promise.all([runner(), runner()]);
  assert.deepEqual(log, ['check tok', 'start', 'end', 'check tok', 'start', 'end']);
  assert.equal(session.lastActive, before);
  assert.equal(session.syncStatus.state, 'unchanged');
  assert.equal(local.sync.expires, 'later');
});

test('an error is reported, not thrown', async () => {
  const failing = createSyncRunner({ makeRemote: () => ({ check: async () => { throw new Error('GitHub refused the token.'); } }) });
  assert.deepEqual(await failing(), { state: 'error', error: 'GitHub refused the token.' });
});

test('only the extension’s own pages may ask for a sync', () => {
  const runtime = { id: 'me', getURL: () => 'chrome-extension://me/' };
  assert.ok(fromExtensionPage({ id: 'me', url: 'chrome-extension://me/popup.html' }, runtime));
  assert.ok(!fromExtensionPage({ id: 'me', url: 'https://evil.example/', tab: {} }, runtime));
  assert.ok(!fromExtensionPage({ id: 'other', url: 'chrome-extension://me/popup.html' }, runtime));
});
