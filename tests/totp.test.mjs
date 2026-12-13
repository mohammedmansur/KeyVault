import test from 'node:test';
import assert from 'node:assert/strict';
import { totpCode, parseOtp, otpOf } from '../keyvault/lib/totp.js';
import { suggestionsFor } from '../keyvault/lib/logins.js';

// Published examples from RFC 6238, appendix B.
const base32 = (text) => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...Buffer.from(text)].map((b) => b.toString(2).padStart(8, '0')).join('');
  return bits.match(/.{1,5}/g).map((c) => alphabet[parseInt(c.padEnd(5, '0'), 2)]).join('');
};
const uri = (seed, algorithm) => `otpauth://totp/x?secret=${base32(seed)}&digits=8&algorithm=${algorithm}`;

test('matches the RFC 6238 examples', async () => {
  const sha1 = uri('12345678901234567890', 'SHA1');
  assert.equal((await totpCode(sha1, 59_000)).code, '94287082');
  assert.equal((await totpCode(sha1, 1111111109_000)).code, '07081804');
  assert.equal((await totpCode(sha1, 2000000000_000)).code, '69279037');
  assert.equal((await totpCode(uri('12345678901234567890123456789012', 'SHA256'), 59_000)).code, '46119246');
  assert.equal((await totpCode(uri('1234567890123456789012345678901234567890123456789012345678901234', 'SHA512'), 59_000)).code, '90693936');
});

test('a plain setup key works, spaces and lower case included', async () => {
  const plain = base32('12345678901234567890').toLowerCase().replace(/(.{4})/g, '$1 ');
  const { code, secondsLeft } = await totpCode(plain, 59_000);
  assert.equal(code, '287082');
  assert.equal(secondsLeft, 1);
});

test('bad keys are refused', () => {
  for (const bad of ['', 'hello!', 'ABC', 'otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP', 'otpauth://totp/x']) {
    assert.throws(() => parseOtp(bad), /authenticator key/, bad);
  }
});

test('codes imported earlier into Notes are still found', () => {
  assert.equal(otpOf({ notes: 'hi\nOne-time code setup: JBSWY3DPEHPK3PXP' }), 'JBSWY3DPEHPK3PXP');
  assert.equal(otpOf({ otp: 'AAAA', notes: '' }), 'AAAA');
  assert.equal(otpOf({ notes: 'nothing' }), '');
});

test('suggestions flag a code without revealing its key', () => {
  const [found] = suggestionsFor([{ id: '1', type: 'login', title: 't', url: 'a.example', username: 'u', password: 'p', otp: 'JBSWY3DPEHPK3PXP' }], 'https://a.example');
  assert.deepEqual(found, { id: '1', title: 't', username: 'u', code: true });
});
