import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidPin, pinMatches, afterPinAttempt, MAX_WRONG_PINS } from '../keyvault/lib/pin.js';

test('a PIN is 4 to 12 digits and nothing else', () => {
  for (const ok of ['1234', '0042', '123456789012']) assert.ok(isValidPin(ok), ok);
  for (const bad of ['123', '1234567890123', '12a4', '', ' 1234', '12 34', '-123']) assert.ok(!isValidPin(bad), bad);
});

test('a PIN with leading zeros matches only itself', () => {
  const card = { pin: '0042' };
  assert.ok(pinMatches(card, '0042'));
  assert.ok(!pinMatches(card, '42'));
  assert.ok(!pinMatches(card, '042'));
  assert.ok(!pinMatches({}, ''));
});

test('three wrong PINs in a row lock the vault; a right one resets the count', () => {
  assert.equal(MAX_WRONG_PINS, 3);
  assert.deepEqual(afterPinAttempt(0, false), { wrong: 1, lock: false });
  assert.deepEqual(afterPinAttempt(2, false), { wrong: 3, lock: true });
  assert.deepEqual(afterPinAttempt(2, true), { wrong: 0, lock: false });
});
