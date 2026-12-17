import test from 'node:test';
import assert from 'node:assert/strict';
import { createVault, decryptItems, sealVault, openVault } from '../keyvault/lib/crypto.js';
import { newSecretKey } from '../keyvault/lib/secretkey.js';
import { SyncError } from '../keyvault/lib/github.js';
import { syncOnce, turnOn, connect, replaceRemote, adoptPassword, changePassword, disconnect, openToken } from '../keyvault/lib/syncengine.js';
import { changeVault } from '../keyvault/lib/syncstore.js';

const PASSWORD = 'correct horse battery';
const item = (id, password = 'p') => ({ id, type: 'login', title: `item ${id}`, url: `${id}.example`, username: 'u', password, notes: '' });

function memoryStore() {
  const data = {};
  return {
    data,
    get: async (name) => structuredClone(data[name]),
    set: async (values) => Object.assign(data, structuredClone(values)),
    remove: async (names) => { for (const n of [].concat(names)) delete data[n]; },
  };
}

function fakeRemote() {
  const remote = {
    file: null,
    writes: 0,
    conflicts: 0,
    onWrite: null,
    check: async () => ({ expires: null }),
    read: async () => structuredClone(remote.file),
    write: async (text, sha) => {
      if (remote.conflicts > 0) { remote.conflicts--; throw new SyncError('conflict'); }
      if (sha !== remote.file?.sha) throw new SyncError('conflict');
      remote.file = { text, sha: `sha${++remote.writes}` };
      await remote.onWrite?.();
      return { sha: remote.file.sha };
    },
  };
  return remote;
}

const where = { owner: 'u', repo: 'r', token: 'tok' };
const itemsOf = async (pc) => (await decryptItems(pc.store.data.vault, pc.key)).sort((a, b) => a.id.localeCompare(b.id));
const ids = async (pc) => (await itemsOf(pc)).map((i) => i.id);
const edit = async (pc, change) => {
  pc.store.data.vault = await sealVault(pc.store.data.vault, pc.key, change(await decryptItems(pc.store.data.vault, pc.key)));
};
const sync = (pc, resolution) => syncOnce({ store: pc.store, remote: pc.remote, key: pc.key, resolution });

async function twoPcs(items = [item('a'), item('b')]) {
  const remote = fakeRemote();
  const one = { store: memoryStore(), remote };
  const two = { store: memoryStore(), remote };
  const first = await turnOn({ store: one.store, remote, password: PASSWORD, items, ...where });
  one.key = first.key;
  const second = await connect({ store: two.store, remote, password: PASSWORD, secretKey: first.secretKey, ...where });
  two.key = second.key;
  return { remote, one, two, secretKey: first.secretKey };
}

test('turning on uploads a vault nothing readable can be seen in, and refuses a used repository', async () => {
  const { remote, one, two } = await twoPcs();
  assert.ok(!/item a|correct horse|tok/.test(remote.file.text));
  assert.equal(await openToken(one.key, one.store.data.syncToken), 'tok');
  await assert.rejects(turnOn({ store: two.store, remote, password: PASSWORD, items: [], ...where }), /already holds a vault/);
});

test('edits on both PCs converge and a quiet sync writes nothing', async () => {
  const { remote, one, two } = await twoPcs();
  await edit(one, (items) => [...items, item('c')]);
  await edit(two, (items) => [...items, item('d')]);
  await sync(one);
  await sync(two);
  await sync(one);
  assert.deepEqual(await ids(one), ['a', 'b', 'c', 'd']);
  assert.deepEqual(await ids(two), ['a', 'b', 'c', 'd']);
  const writes = remote.writes;
  const before = one.store.data.vault.iv;
  assert.equal((await sync(one)).state, 'unchanged');
  assert.equal(remote.writes, writes);
  assert.equal(one.store.data.vault.iv, before);
});

test('connecting a PC that has the same login under another id leaves one copy', async () => {
  const remote = fakeRemote();
  const { secretKey } = await turnOn({ store: memoryStore(), remote, password: PASSWORD, items: [item('a')], ...where });
  const pc = { store: memoryStore(), remote };
  pc.store.data.vault = (await createVault('another password', [])).vault;
  const out = await connect({ store: pc.store, remote, password: PASSWORD, secretKey, localItems: [{ ...item('a'), id: 'zzz' }, item('n')], ...where });
  pc.key = out.key;
  assert.deepEqual(await ids(pc), ['a', 'n']);
});

test('connect with a wrong password or key changes nothing', async () => {
  const { remote, secretKey } = await twoPcs();
  const store = memoryStore();
  await assert.rejects(connect({ store, remote, password: 'wrong password!', secretKey, ...where }), /Wrong/);
  await assert.rejects(connect({ store, remote, password: PASSWORD, secretKey: newSecretKey(), ...where }), /Wrong/);
  assert.deepEqual(store.data, {});
});

test('a missing, older or altered file pauses and changes nothing', async () => {
  const { remote, one } = await twoPcs();
  const old = structuredClone(remote.file);
  await edit(one, (items) => [...items, item('c')]);
  await sync(one);
  const good = structuredClone(remote.file);
  const vault = structuredClone(one.store.data.vault);
  const altered = JSON.parse(good.text);
  altered.data = (altered.data[0] === 'A' ? 'B' : 'A') + altered.data.slice(1);
  for (const [file, reason] of [[null, 'missing'], [old, 'older'], [{ text: JSON.stringify(altered), sha: 'x' }, 'damaged'], [{ text: 'junk', sha: 'y' }, 'damaged']]) {
    remote.file = file;
    assert.deepEqual(await sync(one), { state: 'paused', reason });
    assert.deepEqual(one.store.data.vault, vault);
    assert.deepEqual(remote.file, file);
  }
  remote.file = old;
  await replaceRemote({ store: one.store, remote, key: one.key });
  assert.equal((await sync(one)).state, 'unchanged');
  assert.deepEqual(await ids(one), ['a', 'b', 'c']);
});

test('removing everything asks first, then deletes on both or keeps on both', async () => {
  for (const [resolution, expected] of [['delete', []], ['keep', ['a', 'b']]]) {
    const { one, two } = await twoPcs();
    await edit(one, () => []);
    assert.deepEqual(await sync(one), { state: 'paused', reason: 'removals', incoming: 0, outgoing: 2 });
    await sync(one, resolution);
    await sync(two, resolution);
    assert.deepEqual(await ids(one), expected);
    assert.deepEqual(await ids(two), expected);
  }
});

test('an edit made while uploading is kept, without a copy', async () => {
  const { remote, one, two } = await twoPcs();
  await edit(two, (items) => [...items, item('d')]);
  await sync(two);
  await edit(one, (items) => items.map((i) => (i.id === 'a' ? item('a', 'v1') : i)));
  remote.onWrite = async () => {
    remote.onWrite = null;
    await edit(one, (items) => items.map((i) => (i.id === 'a' ? item('a', 'v2') : i)));
  };
  await sync(one);
  assert.deepEqual((await itemsOf(one)).map((i) => [i.id, i.password]), [['a', 'v2'], ['b', 'p'], ['d', 'p']]);
  await sync(one);
  await sync(two);
  assert.deepEqual((await itemsOf(two)).map((i) => [i.id, i.password]), [['a', 'v2'], ['b', 'p'], ['d', 'p']]);
});

test('a conflict is retried, then given up', async () => {
  const { remote, one } = await twoPcs();
  await edit(one, (items) => [...items, item('c')]);
  remote.conflicts = 2;
  assert.equal((await sync(one)).state, 'synced');
  await edit(one, (items) => [...items, item('d')]);
  remote.conflicts = 3;
  await assert.rejects(sync(one), (e) => e.code === 'conflict');
});

test('history keeps at most five earlier vaults', async () => {
  const { one, two } = await twoPcs();
  for (let i = 0; i < 7; i++) {
    await edit(one, (items) => [...items, item(`n${i}`)]);
    await sync(one);
    await sync(two);
  }
  assert.equal(two.store.data.history.length, 5);
  assert.equal((await decryptItems(two.store.data.history[0], two.key)).length, 8);
});

test('a password change reaches the other PC, which keeps its unsynced item', async () => {
  const { remote, one, two, secretKey } = await twoPcs();
  await edit(two, (items) => [...items, item('mine')]);
  one.key = (await changePassword({ store: one.store, remote, key: one.key, newPassword: 'a whole new passphrase' })).key;
  assert.equal((await sync(two)).state, 'needs-password');
  await assert.rejects(adoptPassword({ store: two.store, remote, key: two.key, password: 'nope nope nope', secretKey }), /Wrong/);
  two.key = (await adoptPassword({ store: two.store, remote, key: two.key, password: 'a whole new passphrase', secretKey })).key;
  await sync(two);
  await sync(one);
  assert.deepEqual(await ids(one), ['a', 'b', 'mine']);
  assert.equal(await openToken(two.key, two.store.data.syncToken), 'tok');
});

test('disconnect leaves a password-only vault and nothing else', async () => {
  const { one } = await twoPcs();
  await assert.rejects(disconnect({ store: one.store, password: 'wrong password!' }), /Wrong/);
  await disconnect({ store: one.store, password: PASSWORD });
  assert.deepEqual(Object.keys(one.store.data), ['vault']);
  assert.equal((await openVault(one.store.data.vault, PASSWORD)).items.length, 2);
});

// ---- cases found in review ----

const addItem = (pc, id) => changeVault(pc.key, (items) => [...items, item(id)], pc.store);
const onceOn = (store, name, work) => {
  const set = store.set;
  let done = false;
  store.set = async (values) => {
    if (!done && name in values) { done = true; work(); }
    return set(values);
  };
};

test('a save that lands while a sync is writing is not lost', async () => {
  const { one, two } = await twoPcs();
  await addItem(two, 'c');
  await sync(two);
  let saving;
  onceOn(one.store, 'history', () => { saving = addItem(one, 'n'); });
  await sync(one);
  await saving;
  await sync(one);
  await sync(two);
  assert.deepEqual(await ids(one), ['a', 'b', 'c', 'n']);
  assert.deepEqual(await ids(two), ['a', 'b', 'c', 'n']);
});

test('changing the password keeps what the other PC uploads meanwhile', async () => {
  const { remote, one, two, secretKey } = await twoPcs();
  const read = remote.read;
  // Answers the first read, then lets the other PC upload before the next one.
  remote.read = async () => {
    remote.read = read;
    const seen = await read();
    await addItem(two, 'late');
    await sync(two);
    return seen;
  };
  one.key = (await changePassword({ store: one.store, remote, key: one.key, newPassword: 'a whole new passphrase' })).key;
  two.key = (await adoptPassword({ store: two.store, remote, key: two.key, password: 'a whole new passphrase', secretKey })).key;
  await sync(two);
  await sync(one);
  assert.deepEqual(await ids(one), ['a', 'b', 'late']);
  assert.deepEqual(await ids(two), ['a', 'b', 'late']);
});

test('a save during a password change or a replace is not overwritten', async () => {
  const { remote, one } = await twoPcs();
  let saving;
  remote.onWrite = () => { remote.onWrite = null; saving = addItem(one, 'r'); };
  await replaceRemote({ store: one.store, remote, key: one.key });
  await saving;
  assert.deepEqual(await ids(one), ['a', 'b', 'r']);
  await sync(one);
  const oldKey = one.key;
  remote.onWrite = () => { remote.onWrite = null; saving = addItem(one, 's').catch(() => 'refused'); };
  one.key = (await changePassword({ store: one.store, remote, key: oldKey, newPassword: 'a whole new passphrase' })).key;
  // Saved after the key moved, so it is refused (the form stays open) rather than dropped.
  assert.equal(await saving, 'refused');
});

test('the Secret Key is stored one way however it was typed', async () => {
  const { remote, one, secretKey } = await twoPcs();
  const pc = { store: memoryStore(), remote };
  const typed = secretKey.replaceAll('-', '').toLowerCase();
  pc.key = (await connect({ store: pc.store, remote, password: PASSWORD, secretKey: typed, ...where })).key;
  assert.equal(pc.store.data.secretKey, secretKey);
  await changeVault(one.key, (items) => items.filter((i) => i.id !== 'b'), one.store);
  await sync(one);
  one.key = (await changePassword({ store: one.store, remote, key: one.key, newPassword: 'a whole new passphrase' })).key;
  const writes = [];
  const set = pc.store.set;
  pc.store.set = async (values) => { writes.push(Object.keys(values)); return set(values); };
  pc.key = (await adoptPassword({ store: pc.store, remote, key: pc.key, password: 'a whole new passphrase', secretKey: ` ${typed} ` })).key;
  // Everything moves to the new key in one write, so closing the window can't strand it.
  assert.equal(writes.length, 1);
  for (const name of ['vault', 'secretKey', 'syncBase', 'syncToken']) assert.ok(writes[0].includes(name), name);
  await sync(pc);
  assert.deepEqual(await ids(pc), ['a']);
});

test('turning on can be retried after the upload answer is lost', async () => {
  const remote = fakeRemote();
  const pc = { store: memoryStore(), remote };
  const write = remote.write;
  remote.write = async (text, sha) => { await write(text, sha); throw new SyncError('offline'); };
  const args = { store: pc.store, remote, password: PASSWORD, items: [item('a')], ...where };
  await assert.rejects(turnOn(args), /reach GitHub/);
  remote.write = write;
  const out = await turnOn(args);
  pc.key = out.key;
  assert.equal(pc.store.data.secretKey, out.secretKey);
  assert.ok(!('pendingSecretKey' in pc.store.data));
  assert.deepEqual(await ids(pc), ['a']);
});

test('a disconnect cut off half way still leaves sync off and the vault openable', async () => {
  const { one } = await twoPcs();
  one.store.remove = async () => { throw new Error('window closed'); };
  await assert.rejects(disconnect({ store: one.store, password: PASSWORD }), /window closed/);
  assert.ok(!one.store.data.sync && !one.store.data.syncToken && !one.store.data.secretKey);
  assert.equal((await openVault(one.store.data.vault, PASSWORD)).items.length, 2);
});
