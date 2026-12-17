import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeThree, applyEdit, needsConfirm, keepRemoved } from '../keyvault/lib/merge3.js';

const item = (id, password = 'p', title = `item ${id}`) => ({ id, type: 'login', title, password });
let n = 0;
const run = (base, local, remote) => mergeThree(base, local, remote, () => `new${++n}`);
const base = [item('a'), item('b')];

test('a change on one side wins', () => {
  assert.deepEqual(run(base, base, [item('a', 'x'), item('b')]).items, [item('a', 'x'), item('b')]);
  assert.deepEqual(run(base, [item('a', 'y'), item('b')], base).items, [item('a', 'y'), item('b')]);
});

test('additions from both sides are kept', () => {
  const out = run(base, [...base, item('c')], [...base, item('d')]).items.map((i) => i.id);
  assert.deepEqual(out.sort(), ['a', 'b', 'c', 'd']);
});

test('deletions travel and are reported by direction', () => {
  const incoming = run(base, base, [item('a')]);
  assert.deepEqual(incoming.items, [item('a')]);
  assert.deepEqual(incoming.incomingRemovals, [item('b')]);
  const outgoing = run(base, [item('a')], base);
  assert.deepEqual(outgoing.items, [item('a')]);
  assert.deepEqual(outgoing.outgoingRemovals, [item('b')]);
  assert.deepEqual(keepRemoved(outgoing).map((i) => i.id), ['a', 'b']);
});

test('an edit beats a deletion', () => {
  assert.deepEqual(run(base, [item('a', 'x'), item('b')], [item('b')]).items.map((i) => i.password), ['x', 'p']);
  assert.deepEqual(run(base, [item('b')], [item('a', 'x'), item('b')]).items.map((i) => i.password).sort(), ['p', 'x']);
});

test('the same change on both sides is kept once', () => {
  const same = [item('a', 'z'), item('b')];
  assert.deepEqual(run(base, same, same).items, same);
});

test('different edits keep both copies', () => {
  const { items } = run(base, [item('a', 'mine'), item('b')], [item('a', 'theirs'), item('b')]);
  assert.equal(items.length, 3);
  const copy = items.find((i) => i.title === 'item a (from other PC)');
  assert.equal(copy.password, 'theirs');
  assert.notEqual(copy.id, 'a');
});

test('an interrupted upload makes no copies, and nothing is mutated', () => {
  const merged = [item('a', 'x'), item('c')];
  assert.deepEqual(run(base, merged, merged).items, merged);
  const card = { id: 'k', type: 'card', title: 'Visa', number: '4242', pin: '0042' };
  const keyFile = { id: 'f', type: 'key', title: 'pem', file: { name: 'a.pem', data: 'AAAA' } };
  assert.deepEqual(run([], [card], [keyFile]).items, [card, keyFile]);
});

test('large removals need a yes', () => {
  assert.equal(needsConfirm(1, 1), true);
  assert.equal(needsConfirm(2, 20), false);
  assert.equal(needsConfirm(3, 20), false);
  assert.equal(needsConfirm(3, 8), true);
  assert.equal(needsConfirm(6, 100), true);
  assert.equal(needsConfirm(0, 0), false);
});

test('a form opened before a sync does not put the old password back', () => {
  const form = [item('a', 'p', 'renamed'), item('b')];
  const current = [item('a', 'from-other-pc'), item('b')];
  const out = applyEdit(base, current, form, () => 'copy');
  assert.equal(out.find((i) => i.id === 'a').title, 'renamed');
  assert.equal(out.find((i) => i.id === 'copy').password, 'from-other-pc');
  assert.deepEqual(applyEdit(base, base, form), form);
});
