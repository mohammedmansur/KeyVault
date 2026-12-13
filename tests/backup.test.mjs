import test from 'node:test';
import assert from 'node:assert/strict';
import { createVault, openVault, parseVaultFile } from '../keyvault/lib/crypto.js';
import { exportVault, EXPORT_ITERATIONS } from '../keyvault/lib/backup.js';

const items = [{ id: '1', type: 'login', title: 'Example', password: 'hunter2-secret', otp: 'JBSWY3DPEHPK3PXP' }];
const master = 'correct horse battery';

test('export refuses a wrong master password', async () => {
  const { vault } = await createVault(master, items);
  await assert.rejects(exportVault(vault, 'not the password'), /Wrong master password/);
});

test('export holds every credential, encrypted more strongly than daily storage', async () => {
  const { vault } = await createVault(master, items);
  const { text, count } = await exportVault(vault, master);
  assert.equal(count, 1);
  for (const secret of ['hunter2-secret', 'Example', 'JBSWY3DPEHPK3PXP', master]) assert.ok(!text.includes(secret), secret);
  const file = parseVaultFile(text);
  assert.equal(file.iterations, EXPORT_ITERATIONS);
  assert.ok(file.iterations > vault.iterations);
  assert.notEqual(file.salt, vault.salt);
  assert.deepEqual((await openVault(file, master)).items, items);
});
