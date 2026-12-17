import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRepo, createGitHub } from '../keyvault/lib/github.js';

const TOKEN = 'github_pat_SECRETVALUE';
const reply = (status, body = {}, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const client = (handler) => createGitHub({ owner: 'u', repo: 'r', token: ` ${TOKEN}\n`, fetch: async (url, options) => handler(url, options) });
const code = (expected) => (e) => {
  assert.equal(e.code, expected);
  assert.ok(!e.message.includes('SECRET'), 'token leaked into the message');
  return true;
};
const b64 = (text) => Buffer.from(text).toString('base64');

test('a repository can be typed in several ways', () => {
  for (const text of ['u/r', ' https://github.com/u/r ', 'https://github.com/u/r.git', 'github.com/u/r/']) {
    assert.deepEqual(parseRepo(text), { owner: 'u', repo: 'r' }, text);
  }
  for (const bad of ['', 'u', 'u/r/x', 'https://evil.example/u/r', 'u/..']) assert.throws(() => parseRepo(bad), /owner\/name/, bad);
});

test('check needs a private repository and reports token expiry', async () => {
  const ok = client((url, o) => {
    assert.equal(url, 'https://api.github.com/repos/u/r');
    assert.equal(o.headers.Authorization, `Bearer ${TOKEN}`);
    return reply(200, { private: true }, { 'github-authentication-token-expiration': '2027-12-01 00:00:00 UTC' });
  });
  assert.equal((await ok.check()).expires, '2027-12-01 00:00:00 UTC');
  await assert.rejects(client(() => reply(200, { private: false })).check(), code('public'));
});

test('failures are told apart', async () => {
  await assert.rejects(client(() => reply(401)).check(), code('auth'));
  await assert.rejects(client(() => reply(404)).check(), code('notfound'));
  await assert.rejects(client(() => reply(403, {}, { 'x-ratelimit-remaining': '0' })).check(), code('limit'));
  await assert.rejects(client(() => reply(403)).check(), code('auth'));
  await assert.rejects(client(() => reply(500)).check(), code('server'));
  await assert.rejects(client(() => { throw new TypeError(`network ${TOKEN}`); }).check(), code('offline'));
});

test('read returns the file, follows big blobs, and null when there is none', async () => {
  assert.deepEqual(await client(() => reply(200, { sha: 's1', content: `${b64('héllo')}\n` })).read(), { text: 'héllo', sha: 's1' });
  const big = client((url) => (url.endsWith('/git/blobs/s2') ? reply(200, { content: b64('big') }) : reply(200, { sha: 's2', content: '' })));
  assert.deepEqual(await big.read(), { text: 'big', sha: 's2' });
  assert.equal(await client(() => reply(404)).read(), null);
});

test('write sends the old sha and reports a conflict', async () => {
  let sent;
  const gh = client((url, o) => {
    sent = JSON.parse(o.body);
    assert.equal(o.method, 'PUT');
    assert.equal(url, 'https://api.github.com/repos/u/r/contents/vault.json');
    return reply(200, { content: { sha: 's3' } });
  });
  assert.deepEqual(await gh.write('abc', 's2'), { sha: 's3' });
  assert.equal(sent.sha, 's2');
  assert.equal(Buffer.from(sent.content, 'base64').toString(), 'abc');
  for (const status of [409, 422]) await assert.rejects(client(() => reply(status)).write('x', 's'), code('conflict'));
});
