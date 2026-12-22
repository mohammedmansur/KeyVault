import test from 'node:test';
import assert from 'node:assert/strict';
import { openableUrl } from '../keyvault/lib/url.js';

test('a saved website becomes a link that opens over https', () => {
  assert.equal(openableUrl('github.com'), 'https://github.com/');
  assert.equal(openableUrl('  https://www.github.com/login '), 'https://www.github.com/login');
  assert.equal(openableUrl('http://localhost:3000/app'), 'http://localhost:3000/app');
});

test('only web addresses are ever opened', () => {
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'file:///C:/secret.txt', 'chrome://settings', '', '   ', undefined]) {
    assert.equal(openableUrl(bad), '', String(bad));
  }
});

test('an address with a username or password in it is not opened', () => {
  assert.equal(openableUrl('https://user:pass@example.com/'), '');
});
