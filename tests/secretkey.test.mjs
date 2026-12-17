import test from 'node:test';
import assert from 'node:assert/strict';
import { newSecretKey, parseSecretKey } from '../keyvault/lib/secretkey.js';
import { createVault, createSyncedVault, openVault, sealVault, parseVaultFile, parseSyncedVault } from '../keyvault/lib/crypto.js';
import { exportVault } from '../keyvault/lib/backup.js';

const items = [{ id: '1', type: 'login', title: 'Example', password: 'hunter2-secret' }];
const master = 'correct horse battery';

test('a secret key is shown grouped and read back however it is typed', () => {
  const k = newSecretKey();
  assert.match(k, /^KV1-[A-Z2-7]{5}-[A-Z2-7]{5}-[A-Z2-7]{5}-[A-Z2-7]{5}-[A-Z2-7]{6}$/);
  assert.equal(parseSecretKey(k).length, 16);
  assert.deepEqual(parseSecretKey(` ${k.toLowerCase().replaceAll('-', '')}\n`), parseSecretKey(k));
  assert.notEqual(newSecretKey(), k);
  for (const bad of ['', 'KV1-AAAA', 'hello world']) assert.throws(() => parseSecretKey(bad), /Secret Key/);
});

test('a synced vault needs both the password and the secret key', async () => {
  const k = newSecretKey();
  const { vault } = await createSyncedVault(master, k, items);
  assert.equal(vault.version, 2);
  assert.equal(vault.revision, 1);
  assert.deepEqual((await openVault(vault, master, k)).items, items);
  await assert.rejects(openVault(vault, master), /Secret Key|Wrong/);
  await assert.rejects(openVault(vault, master, newSecretKey()), /Wrong/);
  assert.ok(!JSON.stringify(vault).includes(k.slice(4, 9)));
});

test('revision survives re-sealing and cannot be edited', async () => {
  const k = newSecretKey();
  const { vault, key } = await createSyncedVault(master, k, items, 7);
  const next = await sealVault(vault, key, items);
  assert.equal(next.revision, 7);
  await assert.rejects(openVault({ ...next, revision: 8 }, master, k));
  await assert.rejects(openVault({ ...next, version: 1 }, master, k));
});

test('export files and synced files are not confused', async () => {
  const k = newSecretKey();
  const synced = (await createSyncedVault(master, k, items)).vault;
  const plain = (await createVault(master, items)).vault;
  assert.throws(() => parseVaultFile(JSON.stringify(synced)), /not a KeyVault/);
  assert.deepEqual(parseSyncedVault(JSON.stringify(synced)), synced);
  assert.throws(() => parseSyncedVault(JSON.stringify(plain)), /not a KeyVault/);
});

test('an export from a synced vault opens with the password alone', async () => {
  const k = newSecretKey();
  const { vault } = await createSyncedVault(master, k, items);
  const file = parseVaultFile((await exportVault(vault, master, k)).text);
  assert.equal(file.version, 1);
  assert.deepEqual((await openVault(file, master)).items, items);
});
