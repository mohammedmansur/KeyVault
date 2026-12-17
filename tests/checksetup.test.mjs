import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRepository, checkNode } from '../scripts/check-setup.mjs';

const answer = (status) => async (url, options) => {
  assert.equal(url, 'https://api.github.com/repos/u/r');
  assert.ok(!options.headers.Authorization, 'the check must not use a token');
  return new Response('{}', { status });
};

test('a public data repository fails the check', async () => {
  const result = await checkRepository('u/r', answer(200));
  assert.equal(result.ok, false);
  assert.match(result.message, /public/);
});

test('a repository hidden without sign-in passes', async () => {
  assert.equal((await checkRepository('https://github.com/u/r.git', answer(404))).ok, true);
});

test('an unclear answer is not a pass', async () => {
  assert.equal((await checkRepository('u/r', answer(403))).ok, false);
});

test('Node 20 or later is required', () => {
  assert.equal(checkNode('18.19.0').ok, false);
  assert.equal(checkNode('26.13.0').ok, true);
});
