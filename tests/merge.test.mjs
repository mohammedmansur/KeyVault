import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeItems } from '../keyvault/lib/merge.js';

const login = (id, extra = {}) => ({ id, type: 'login', title: 'Mail', url: 'mail.example', username: 'me', password: 'one', ...extra });
let n = 0;
const newId = () => `new-${++n}`;

test('items only in the file are added, and nothing here is removed', () => {
  const result = mergeItems([login('a')], [login('b', { title: 'Bank' })], newId);
  assert.deepEqual(result.items.map((i) => i.id), ['a', 'b']);
  assert.equal(result.added, 1);
});

test('the same item is not added twice, even with a different id or empty fields', () => {
  const result = mergeItems([login('a')], [login('a'), login('z', { notes: '', otp: '' })], newId);
  assert.equal(result.items.length, 1);
  assert.equal(result.same, 2);
  assert.equal(result.added, 0);
});

test('an item changed on one PC is kept in both versions', () => {
  const result = mergeItems([login('a')], [login('a', { password: 'two' })], newId);
  assert.equal(result.changed, 1);
  assert.deepEqual(result.items.map((i) => [i.title, i.password]), [['Mail', 'one'], ['Mail (from file)', 'two']]);
  assert.notEqual(result.items[1].id, 'a');
});

test('merging the same file again adds nothing', () => {
  const file = [login('a', { password: 'two' }), login('b', { title: 'Bank' })];
  const once = mergeItems([login('a')], file, newId);
  const twice = mergeItems(once.items, file, newId);
  assert.equal(twice.items.length, once.items.length);
  assert.equal(twice.same, 2);
});

test('cards and key files are compared by their contents', () => {
  const key = { id: 'k', type: 'key', title: 'Server', password: '', file: { name: 'a.pem', size: 1, data: 'QQ==' } };
  const other = { ...key, file: { ...key.file, data: 'Qg==' } };
  assert.equal(mergeItems([key], [{ ...key }], newId).same, 1);
  assert.equal(mergeItems([key], [other], newId).changed, 1);
});
