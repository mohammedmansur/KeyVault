import test from 'node:test';
import assert from 'node:assert/strict';
import { packFile, unpackFile, sizeLabel, checkKeyContent, MAX_FILE_BYTES } from '../keyvault/lib/keyfile.js';
import { createVault, openVault } from '../keyvault/lib/crypto.js';
import { exportVault } from '../keyvault/lib/backup.js';

// Every byte value, so a text-only round trip would show up.
const bytes = Uint8Array.from({ length: 512 }, (_, i) => i % 256);

test('a key file comes back byte for byte, with its name', async () => {
  const saved = await packFile(new File([bytes], 'server.p12'));
  assert.equal(saved.name, 'server.p12');
  assert.equal(saved.size, 512);
  assert.deepEqual(unpackFile(saved), bytes);
});

test('an empty file and an oversized file are refused', async () => {
  await assert.rejects(packFile(new File([], 'empty.pem')), /empty/i);
  await assert.rejects(packFile(new File([new Uint8Array(MAX_FILE_BYTES + 1)], 'video.mp4')), /256 KB/);
  await packFile(new File([new Uint8Array(MAX_FILE_BYTES)], 'just-fits.bin'));
});

test('a key item needs typed text, a file, or both', () => {
  const file = { name: 'a.pem', size: 1, data: 'QQ==' };
  checkKeyContent('secret', null);
  checkKeyContent('', file);
  checkKeyContent('secret', file);
  assert.throws(() => checkKeyContent('', null), /key or choose a file/i);
});

test('sizes are shown in plain units', () => {
  assert.equal(sizeLabel(900), '900 bytes');
  assert.equal(sizeLabel(1), '1 byte');
  assert.equal(sizeLabel(3277), '3.2 KB');
});

test('a key file survives the vault and the export file', async () => {
  const file = await packFile(new File([bytes], 'id_ed25519'));
  const item = { id: '1', type: 'key', title: 'Server', password: '', file };
  const { vault } = await createVault('correct horse battery', [item]);
  const { text } = await exportVault(vault, 'correct horse battery');
  assert.ok(!text.includes('id_ed25519'), 'the file name is not readable in the export');
  const { items } = await openVault(JSON.parse(text), 'correct horse battery');
  assert.deepEqual(unpackFile(items[0].file), bytes);
});
