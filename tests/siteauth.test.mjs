import test from 'node:test';
import assert from 'node:assert/strict';
import { createSiteSignIn } from '../keyvault/lib/siteauth.js';

const login = { id: '1', type: 'login', title: 'Market', url: 'https://market.example.test', username: 'me', password: 'made-up' };
const details = (more = {}) => ({
  requestId: 'r1', url: 'https://market.example.test/admin', type: 'main_frame', tabId: 7, isProxy: false, scheme: 'basic', realm: 'Market', ...more,
});

// A stand-in for the browser: records windows and what each request was told.
function setup({ items = [login], locked = false, novault = false } = {}) {
  const state = { items, locked, novault };
  const opened = [], closed = [], answers = [];
  let uses = 0;
  const signIn = createSiteSignIn({
    vaultState: async () => (state.novault ? { novault: true } : state.locked ? { locked: true } : { items: state.items }),
    openWindow: async (token) => { opened.push(token); return 100 + opened.length; },
    closeWindow: (id) => closed.push(id),
    used: () => { uses += 1; },
  });
  const challenge = (more) => signIn.challenge(details(more), (answer) => answers.push(answer));
  return { state, signIn, challenge, opened, closed, answers, uses: () => uses };
}

test('a saved login opens a window and is only sent after it is chosen', async () => {
  const t = setup();
  await t.challenge();
  assert.equal(t.opened.length, 1);
  assert.deepEqual(t.answers, []);
  const view = await t.signIn.handle(t.opened[0], { type: 'state' });
  assert.deepEqual(view, { host: 'market.example.test', secure: true, locked: false, items: [{ id: '1', title: 'Market', username: 'me' }] });
  assert.ok(!JSON.stringify(view).includes('made-up'));
  await t.signIn.handle(t.opened[0], { type: 'choose', id: '1' });
  assert.deepEqual(t.answers, [{ authCredentials: { username: 'me', password: 'made-up' } }]);
  assert.deepEqual(t.closed, [101]);
  assert.equal(t.uses(), 1);
});

test('anything KeyVault should not answer goes straight to the browser', async () => {
  for (const more of [
    { isProxy: true }, { type: 'image' }, { type: 'sub_frame' }, { type: 'xmlhttprequest' }, { tabId: -1 },
    { scheme: 'ntlm' }, { scheme: 'negotiate' }, { documentLifecycle: 'prerender' },
    { url: 'https://market.example.test.evil.example/' }, { url: 'https://other.example.test/' },
    { url: 'http://market.example.test/' }, { url: 'https://market.example.test:8443/' },
  ]) {
    const t = setup();
    await t.challenge(more);
    assert.deepEqual([t.opened, t.answers], [[], [{}]], JSON.stringify(more));
  }
  const empty = setup({ novault: true });
  await empty.challenge();
  assert.deepEqual([empty.opened, empty.answers], [[], [{}]]);
});

test('a rejected password is not tried again; the browser asks instead', async () => {
  const t = setup();
  await t.challenge();
  await t.signIn.handle(t.opened[0], { type: 'choose', id: '1' });
  await t.challenge();
  assert.equal(t.opened.length, 1);
  assert.deepEqual(t.answers[1], {});
  t.signIn.ended('r1');
  await t.challenge(); // the same number on a later visit starts afresh
  assert.equal(t.opened.length, 2);
});

test('a redirect to a second site that asks still gets its own window', async () => {
  const t = setup({ items: [login, { ...login, id: '2', url: 'https://second.example.test' }] });
  await t.challenge();
  await t.signIn.handle(t.opened[0], { type: 'choose', id: '1' });
  await t.challenge({ url: 'https://second.example.test/' });
  assert.equal(t.opened.length, 2);
  await t.signIn.handle(t.opened[1], { type: 'choose', id: '1' }); // the first site's login
  assert.equal(t.answers.length, 1);
});

test('locked: asks to unlock, then lists logins, or steps aside when there are none', async () => {
  const t = setup({ locked: true });
  await t.challenge();
  assert.deepEqual(await t.signIn.handle(t.opened[0], { type: 'state' }), { host: 'market.example.test', secure: true, locked: true });
  assert.equal((await t.signIn.handle(t.opened[0], { type: 'choose', id: '1' })).locked, true);
  assert.deepEqual(t.answers, []);
  t.state.locked = false;
  assert.equal((await t.signIn.handle(t.opened[0], { type: 'state' })).items.length, 1);
  t.state.items = [];
  assert.deepEqual(await t.signIn.handle(t.opened[0], { type: 'state' }), { gone: true });
  assert.deepEqual(t.answers, [{}]);
});

test("the window's other ways out", async () => {
  const native = setup();
  await native.challenge();
  await native.signIn.handle(native.opened[0], { type: 'browser' });
  assert.deepEqual(native.answers, [{}]);
  const cancel = setup();
  await cancel.challenge();
  await cancel.signIn.handle(cancel.opened[0], { type: 'cancel' });
  assert.deepEqual(cancel.answers, [{ cancel: true }]);
  const shut = setup();
  await shut.challenge();
  shut.signIn.windowClosed(999);
  assert.deepEqual(shut.answers, []);
  shut.signIn.windowClosed(101);
  assert.deepEqual(shut.answers, [{ cancel: true }]);
  assert.deepEqual(await shut.signIn.handle(shut.opened[0], { type: 'state' }), { gone: true });
});

test('two tabs on one site share a window; other sites do not', async () => {
  const t = setup({ items: [login, { ...login, id: '2', url: 'https://second.example.test' }] });
  await Promise.all([t.challenge(), t.challenge({ requestId: 'r2' }), t.challenge({ requestId: 'r3', url: 'https://second.example.test/' })]);
  assert.equal(t.opened.length, 2);
  await t.signIn.handle(t.opened[0], { type: 'choose', id: '1' });
  assert.equal(t.answers.length, 2);
});

test('closing the waiting tab closes the window, unless another tab still needs it', async () => {
  const t = setup();
  await t.challenge();
  await t.challenge({ requestId: 'r2' });
  t.signIn.ended('r1');
  assert.deepEqual(t.closed, []);
  t.signIn.ended('r2');
  assert.deepEqual(t.closed, [101]);
});

test('if anything breaks, the browser asks instead of the page hanging', async () => {
  const answers = [];
  const broken = createSiteSignIn({ vaultState: async () => ({ items: [login] }), openWindow: async () => { throw new Error('no window'); }, closeWindow() {}, used() {} });
  await broken.challenge(details(), (a) => answers.push(a));
  const unreadable = createSiteSignIn({ vaultState: async () => { throw new Error('damaged'); }, openWindow: async () => 1, closeWindow() {}, used() {} });
  await unreadable.challenge(details(), (a) => answers.push(a));
  assert.deepEqual(answers, [{}, {}]);
});
