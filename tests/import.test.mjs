import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, importCsv } from '../keyvault/lib/import.js';

const header = 'Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes';
const csv = [
  `﻿${header}`,
  'GitHub,https://github.com/login,me,"pa,ss""word",,false,false,,"line one\nline two"',
  'API token,,,sk-123,,false,false,,',
  'With code,https://a.example,u,p,otpauth://totp/x?secret=JBSWY3DPEHPK3PXP,false,false,,',
  'Old one,https://old.example,u,p,,false,true,,',
  'No password,https://b.example,u,,,false,false,,',
].join('\r\n');

test('quotes, commas and line breaks survive parsing', () => {
  assert.deepEqual(parseCsv('a,"b,""c""\nd",\r\ne,f,g\r\n'), [['a', 'b,"c"\nd', ''], ['e', 'f', 'g']]);
});

test('a 1Password export becomes logins and keys', () => {
  let n = 0;
  const result = importCsv(csv, [], () => String(++n));
  assert.equal(result.added, 3);
  assert.equal(result.archived, 1);
  assert.equal(result.empty, 1);
  assert.equal(result.codes, 1);
  assert.deepEqual(result.items[0], { id: '1', type: 'login', title: 'GitHub', url: 'https://github.com/login', username: 'me', password: 'pa,ss"word', notes: 'line one\nline two' });
  assert.equal(result.items[1].type, 'key');
  assert.match(result.items[2].otp, /^otpauth:\/\/totp/);
});

test('importing the same file twice adds nothing', () => {
  const first = importCsv(csv, []);
  const second = importCsv(csv, first.items);
  assert.equal(second.added, 0);
  assert.equal(second.duplicates, 3);
  assert.equal(second.items.length, 3);
});

test('existing items are kept', () => {
  const mine = { id: 'x', type: 'key', title: 'Mine', url: '', username: '', password: 'k', notes: '' };
  assert.deepEqual(importCsv(csv, [mine]).items[0], mine);
});

test('a browser password export works too', () => {
  const result = importCsv('name,url,username,password,note\nSite,https://s.example/,u,p,hi', []);
  assert.equal(result.added, 1);
  assert.equal(result.items[0].notes, 'hi');
});

test('an unrelated file is refused', () => {
  assert.throws(() => importCsv('foo,bar\n1,2', []), /password export/);
  assert.throws(() => importCsv('', []), /password export/);
});
