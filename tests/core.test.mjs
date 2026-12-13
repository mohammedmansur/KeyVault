import test from 'node:test';
import assert from 'node:assert/strict';
import { createVault, openVault, sealVault, parseVaultFile } from '../keyvault/lib/crypto.js';
import { siteMatches, hostOf } from '../keyvault/lib/url.js';
import { generatePassword } from '../keyvault/lib/generator.js';

const items = [{ id: '1', type: 'login', title: 'Example', password: 'hunter2-secret' }];

test('vault round-trips with the right password', async () => {
  const { vault } = await createVault('correct horse battery', items);
  const opened = await openVault(vault, 'correct horse battery');
  assert.deepEqual(opened.items, items);
});

test('stored vault contains no readable secrets', async () => {
  const { vault } = await createVault('correct horse battery', items);
  const stored = JSON.stringify(vault);
  for (const secret of ['hunter2-secret', 'Example', 'correct horse']) {
    assert.ok(!stored.includes(secret), secret);
  }
});

test('wrong password is rejected', async () => {
  const { vault } = await createVault('correct horse battery', items);
  await assert.rejects(openVault(vault, 'wrong password here'), /Wrong master password/);
});

test('tampered data is rejected', async () => {
  const { vault } = await createVault('correct horse battery', items);
  const flipped = (vault.data[0] === 'A' ? 'B' : 'A') + vault.data.slice(1);
  await assert.rejects(openVault({ ...vault, data: flipped }, 'correct horse battery'));
});

test('re-sealing uses a fresh IV and keeps the password', async () => {
  const { vault, key } = await createVault('correct horse battery', items);
  const next = await sealVault(vault, key, [...items, { id: '2' }]);
  assert.notEqual(next.iv, vault.iv);
  assert.equal((await openVault(next, 'correct horse battery')).items.length, 2);
});

test('backup files are validated', async () => {
  const { vault } = await createVault('correct horse battery', items);
  assert.deepEqual(parseVaultFile(JSON.stringify(vault)), vault);
  assert.throws(() => parseVaultFile('not json'), /not a KeyVault backup/);
  assert.throws(() => parseVaultFile('{"a":1}'), /not a KeyVault backup/);
  assert.throws(() => parseVaultFile(JSON.stringify({ ...vault, iterations: 1 })), /not a KeyVault backup/);
  assert.throws(() => parseVaultFile(JSON.stringify({ ...vault, iterations: 1e12 })), /not a KeyVault backup/);
});

test('autofill only matches the saved site', () => {
  assert.ok(siteMatches('github.com', 'https://github.com/login'));
  assert.ok(siteMatches('https://www.github.com/x', 'https://github.com/login'));
  assert.ok(!siteMatches('github.com', 'https://github.com.evil.example/login'));
  assert.ok(!siteMatches('github.com', 'https://evilgithub.com/'));
  assert.ok(!siteMatches('github.com', 'https://gist.github.com/'));
  assert.ok(!siteMatches('github.com', 'http://github.com/'), 'no downgrade to http');
  assert.ok(siteMatches('http://localhost:3000', 'http://localhost:3000/login'));
  assert.ok(!siteMatches('http://localhost:3000', 'http://localhost:4000/login'));
  assert.ok(!siteMatches('', 'https://github.com/'));
  assert.ok(!siteMatches('github.com', 'chrome://extensions'));
  assert.equal(hostOf('https://www.Example.com/a?b'), 'example.com');
});

test('generator gives the requested length with every character class', () => {
  for (let i = 0; i < 200; i++) {
    const p = generatePassword(20);
    assert.equal(p.length, 20);
    assert.match(p, /[a-z]/);
    assert.match(p, /[A-Z]/);
    assert.match(p, /[0-9]/);
    assert.match(p, /[^a-zA-Z0-9]/);
  }
});
