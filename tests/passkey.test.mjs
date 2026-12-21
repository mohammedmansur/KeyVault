import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { b64u, unb64u, cbor, derFromRaw, rpAllowed, createPasskey, signAssertion, findPasskeys, addPasskey, rpHash, replacesPasskey } from '../keyvault/lib/passkey.js';

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const sha256 = (data) => createHash('sha256').update(data).digest();

// A small decoder, written separately from the encoder, to read the attestation back.
function decode(bytes) {
  let at = 0;
  const read = () => {
    const first = bytes[at++];
    const major = first >> 5;
    let n = first & 31;
    if (n === 24) n = bytes[at++];
    else if (n === 25) { n = (bytes[at] << 8) | bytes[at + 1]; at += 2; }
    if (major === 0) return n;
    if (major === 1) return -1 - n;
    if (major === 2) { const out = bytes.slice(at, at + n); at += n; return out; }
    if (major === 3) { const out = Buffer.from(bytes.slice(at, at + n)).toString(); at += n; return out; }
    if (major === 4) return Array.from({ length: n }, read);
    if (major === 5) return new Map(Array.from({ length: n }, () => [read(), read()]));
    throw new Error('unsupported');
  };
  return read();
}

const request = (extra = {}) => ({
  origin: 'https://login.example.com',
  rpId: 'example.com',
  challenge: b64u(Uint8Array.from({ length: 32 }, (_, i) => i)),
  user: { id: b64u(Uint8Array.from([1, 2, 3, 4])), name: 'ada@example.com', displayName: 'Ada' },
  ...extra,
});

test('base64url round trips without padding', () => {
  const bytes = Uint8Array.from([251, 255, 0, 1, 2]);
  assert.equal(b64u(bytes), '-_8AAQI');
  assert.deepEqual(unb64u('-_8AAQI'), bytes);
});

test('cbor encodes the values passkeys need', () => {
  assert.equal(hex(cbor(0)), '00');
  assert.equal(hex(cbor(24)), '1818');
  assert.equal(hex(cbor(255)), '18ff');
  assert.equal(hex(cbor(-7)), '26');
  assert.equal(hex(cbor(-1)), '20');
  assert.equal(hex(cbor('fmt')), '63666d74');
  assert.equal(hex(cbor(Uint8Array.from([1, 2]))), '420102');
  assert.equal(hex(cbor([1, 2])), '820102');
  // Plain-object keys are written shortest first, as the standard requires.
  assert.equal(hex(cbor({ authData: Uint8Array.of(), fmt: 'none', attStmt: {} })), 'a363666d74646e6f6e65676174745374 6d74a0686175746844617461 40'.replace(/ /g, ''));
});

test('derFromRaw handles high bits and leading zeros', () => {
  const raw = new Uint8Array(64);
  raw[0] = 0x80; raw[63] = 1; // r has its top bit set; s is tiny (leading zeros)
  const der = derFromRaw(raw);
  assert.equal(der[0], 0x30);
  assert.equal(der[2], 0x02);
  assert.equal(der[3], 33); // a 0x00 was added in front of r
  assert.equal(der[4], 0);
  const sAt = 4 + 33;
  assert.equal(der[sAt], 0x02);
  assert.equal(der[sAt + 1], 1); // s is one byte
  assert.equal(der[1], der.length - 2);
});

test('a site may only name its own address or a parent of it', () => {
  assert.ok(rpAllowed('https://example.com', 'example.com'));
  assert.ok(rpAllowed('https://login.example.com', 'example.com'));
  assert.ok(rpAllowed('http://localhost:8080', 'localhost'));
  assert.ok(!rpAllowed('https://evilexample.com', 'example.com'));
  assert.ok(!rpAllowed('https://example.com', 'login.example.com'));
  assert.ok(!rpAllowed('https://example.com.evil.net', 'example.com'));
  assert.ok(!rpAllowed('http://example.com', 'example.com')); // not encrypted
  assert.ok(!rpAllowed('https://example.com', 'com'));
  assert.ok(!rpAllowed('https://example.com', ''));
  assert.ok(!rpAllowed('not a url', 'example.com'));
  assert.ok(!rpAllowed('https://203.0.113.5', '203.0.113.5')); // standard forbids addresses
});

test('createPasskey builds a valid "none" attestation', async () => {
  const { item, result } = await createPasskey(request(), () => 'id-1');
  assert.equal(item.type, 'passkey');
  assert.equal(item.id, 'id-1');
  assert.equal(item.rpId, 'example.com');
  assert.equal(item.username, 'ada@example.com');
  assert.equal(item.userHandle, b64u(Uint8Array.from([1, 2, 3, 4])));
  assert.equal(result.id, item.credentialId);
  assert.equal(result.publicKeyAlgorithm, -7);

  const client = JSON.parse(Buffer.from(unb64u(result.clientDataJSON)).toString());
  assert.deepEqual(client, { type: 'webauthn.create', challenge: request().challenge, origin: 'https://login.example.com', crossOrigin: false });

  const attestation = decode(unb64u(result.attestationObject));
  assert.equal(attestation.get('fmt'), 'none');
  assert.equal(attestation.get('attStmt').size, 0);
  const auth = attestation.get('authData');
  assert.equal(hex(auth), hex(unb64u(result.authenticatorData)));
  assert.equal(hex(auth.slice(0, 32)), hex(sha256('example.com')));
  assert.equal(auth[32], 0x5d); // present, verified, eligible, backed up, has credential
  assert.equal(hex(auth.slice(33, 37)), '00000000');
  assert.equal(hex(auth.slice(37, 53)), '00'.repeat(16));
  const idLength = (auth[53] << 8) | auth[54];
  assert.equal(idLength, 32);
  assert.equal(b64u(auth.slice(55, 55 + idLength)), item.credentialId);
  const key = decode(auth.slice(55 + idLength));
  assert.equal(key.get(1), 2);
  assert.equal(key.get(3), -7);
  assert.equal(key.get(-1), 1);
  assert.equal(key.get(-2).length, 32);
  assert.equal(key.get(-3).length, 32);
});

test('signAssertion signs what a site can verify', async () => {
  const { item, result } = await createPasskey(request());
  const key = decode(unb64u(result.attestationObject).length ? (() => {
    const auth = decode(unb64u(result.attestationObject)).get('authData');
    return auth.slice(55 + 32);
  })() : null);
  const publicKey = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(key.get(-2)), y: b64u(key.get(-3)) }, format: 'jwk' });

  for (let i = 0; i < 200; i++) { // many signatures: r and s take every shape
    const challenge = b64u(Uint8Array.from({ length: 32 }, (_, n) => (n * 7 + i) & 255));
    const out = await signAssertion(item, { origin: 'https://login.example.com', challenge });
    const auth = unb64u(out.authenticatorData);
    assert.equal(hex(auth.slice(0, 32)), hex(sha256('example.com')));
    assert.equal(auth[32], 0x1d);
    assert.equal(auth.length, 37);
    const client = JSON.parse(Buffer.from(unb64u(out.clientDataJSON)).toString());
    assert.equal(client.type, 'webauthn.get');
    assert.equal(client.challenge, challenge);
    assert.equal(out.userHandle, item.userHandle);
    assert.equal(out.id, item.credentialId);
    const signed = Buffer.concat([auth, sha256(unb64u(out.clientDataJSON))]);
    assert.ok(verify('sha256', signed, publicKey, unb64u(out.signature)), `signature ${i} verifies`);
  }
});

test('signAssertion refuses another site', async () => {
  const { item } = await createPasskey(request());
  await assert.rejects(signAssertion(item, { origin: 'https://evilexample.com', challenge: 'AAAA' }));
});

test('findPasskeys only lists passkeys for the site', async () => {
  const a = (await createPasskey(request(), () => 'a')).item;
  const b = (await createPasskey(request({ origin: 'https://other.org', rpId: 'other.org' }), () => 'b')).item;
  const login = { id: 'l', type: 'login', title: 'x', url: 'https://example.com', username: 'u', password: 'p' };
  const items = [login, a, b];
  assert.deepEqual(findPasskeys(items, 'https://login.example.com', 'example.com').map((p) => p.id), ['a']);
  assert.deepEqual(findPasskeys(items, 'https://other.org', 'other.org').map((p) => p.id), ['b']);
  assert.deepEqual(findPasskeys(items, 'https://evilexample.com', 'example.com'), []);
  assert.deepEqual(findPasskeys(items, 'https://login.example.com', 'example.com', ['nope']), []);
  assert.deepEqual(findPasskeys(items, 'https://login.example.com', 'example.com', [a.credentialId]).map((p) => p.id), ['a']);
  assert.ok(!('privateKey' in findPasskeys(items, 'https://login.example.com', 'example.com')[0]));
});

test('addPasskey replaces the same user and honours excludeCredentials', async () => {
  const first = (await createPasskey(request(), () => 'first')).item;
  const second = (await createPasskey(request(), () => 'second')).item;
  const other = (await createPasskey(request({ user: { id: b64u(Uint8Array.of(9)), name: 'bob', displayName: 'Bob' } }), () => 'bob')).item;
  const login = { id: 'l', type: 'login', title: 'x', url: 'u', username: 'u', password: 'p' };

  assert.deepEqual(addPasskey([login], first).map((i) => i.id), ['l', 'first']);
  assert.deepEqual(addPasskey([login, first], second).map((i) => i.id), ['l', 'second']);
  assert.deepEqual(addPasskey([first], other).map((i) => i.id), ['first', 'bob']);
  assert.throws(() => addPasskey([first], second, [first.credentialId]), (e) => e.code === 'exists');
  assert.doesNotThrow(() => addPasskey([first], second, ['some-other-id']));
});

test('shared hosting suffixes and dotted names are refused', () => {
  assert.ok(!rpAllowed('https://evil.github.io', 'github.io'));
  assert.ok(!rpAllowed('https://evil.co.uk', 'co.uk'));
  assert.ok(!rpAllowed('https://example.com.', 'com.'));
  assert.ok(!rpAllowed('https://example.com.', 'example.com.'));
  assert.ok(!rpAllowed('https://a.example.com', '.example.com'));
  assert.ok(rpAllowed('https://evil.github.io', 'evil.github.io'));
  assert.ok(rpAllowed('https://www.bbc.co.uk', 'bbc.co.uk'));
});

test('replacesPasskey follows the same rule addPasskey uses', async () => {
  const mine = (await createPasskey(request(), () => 'm')).item;
  const items = [mine];
  assert.ok(replacesPasskey(items, 'example.com', mine.userHandle));
  assert.ok(!replacesPasskey(items, 'example.com', b64u(Uint8Array.of(7))));
  assert.ok(!replacesPasskey(items, 'other.org', mine.userHandle));
});

test('rpHash is stable and does not contain the address', async () => {
  assert.equal(await rpHash('example.com'), await rpHash('example.com'));
  assert.notEqual(await rpHash('example.com'), await rpHash('example.org'));
  assert.ok(!(await rpHash('example.com')).includes('example'));
});

test('findPasskeys lists newest first and shows when each was made', async () => {
  const old = { ...(await createPasskey(request(), () => 'old')).item, created: '2026-01-01T00:00:00.000Z' };
  const fresh = { ...(await createPasskey(request(), () => 'new')).item, created: '2026-06-01T00:00:00.000Z' };
  const list = findPasskeys([old, fresh], 'https://example.com', 'example.com');
  assert.deepEqual(list.map((p) => p.id), ['new', 'old']);
  assert.equal(list[0].created, '2026-06-01T00:00:00.000Z');
});
