import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestionsFor, planSave, applySave } from '../keyvault/lib/logins.js';

const items = [
  { id: '1', type: 'login', title: 'example.com', url: 'example.com', username: 'admin@example.test', password: 'old-pass', notes: 'keep me' },
  { id: '2', type: 'login', title: 'GitHub', url: 'github.com', username: 'me', password: 'gh' },
  { id: '3', type: 'key', title: 'API', url: '', password: 'sk' },
];
const site = 'https://example.com';

test('suggestions cover only this site and never include passwords', () => {
  assert.deepEqual(suggestionsFor(items, `${site}/login`), [{ id: '1', title: 'example.com', username: 'admin@example.test' }]);
  assert.deepEqual(suggestionsFor(items, 'https://example.com.evil.example/'), []);
});

test('an already saved login is not offered again', () => {
  assert.equal(planSave(items, site, 'admin@example.test', 'old-pass').mode, 'ignore');
  assert.equal(planSave(items, site, 'ADMIN@example.test', 'old-pass').mode, 'ignore');
  assert.equal(planSave(items, site, '', 'old-pass').mode, 'ignore');
});

test('a changed password offers to update the existing item', () => {
  const plan = planSave(items, site, 'admin@example.test', 'new-pass');
  assert.equal(plan.mode, 'update');
  assert.equal(plan.targetId, '1');
});

test('a different username offers a new item, with update still possible', () => {
  const plan = planSave(items, site, 'other@example.test', 'x');
  assert.equal(plan.mode, 'new');
  assert.deepEqual(plan.candidates.map((c) => c.id), ['1']);
});

test('an unknown site offers only a new item', () => {
  const plan = planSave(items, 'https://new.example', 'a', 'b');
  assert.equal(plan.mode, 'new');
  assert.deepEqual(plan.candidates, []);
});

test('saving a new item adds it', () => {
  const next = applySave(items, { origin: 'https://new.example', username: 'a', password: 'b' }, { mode: 'new', title: 'My site' }, 'id9');
  assert.equal(next.length, 4);
  assert.deepEqual(next.at(-1), { id: 'id9', type: 'login', title: 'My site', url: 'https://new.example', username: 'a', password: 'b', notes: '' });
});

test('updating changes the password and keeps the rest', () => {
  const next = applySave(items, { origin: site, username: '', password: 'new-pass' }, { mode: 'update', targetId: '1' });
  assert.equal(next.length, 3);
  const updated = next.find((i) => i.id === '1');
  assert.equal(updated.password, 'new-pass');
  assert.equal(updated.username, 'admin@example.test');
  assert.equal(updated.notes, 'keep me');
});

test('a login from one site can never overwrite another site', () => {
  assert.throws(() => applySave(items, { origin: site, username: 'a', password: 'b' }, { mode: 'update', targetId: '2' }));
});
