import test from 'node:test';
import assert from 'node:assert/strict';
import { formatNumber, formatExpiry } from '../keyvault/lib/cardformat.js';

test('card numbers are grouped as printed on the card', () => {
  assert.equal(formatNumber('4242424242424242'), '4242 4242 4242 4242');
  assert.equal(formatNumber('42424'), '4242 4');
  assert.equal(formatNumber('4242-4242 abc'), '4242 4242');
  assert.equal(formatNumber('378282246310005'), '3782 822463 10005');
  assert.equal(formatNumber('1'.repeat(30)).replaceAll(' ', '').length, 19);
});

test('the slash appears after the month', () => {
  assert.equal(formatExpiry('0'), '0');
  assert.equal(formatExpiry('08'), '08/');
  assert.equal(formatExpiry('082'), '08/2');
  assert.equal(formatExpiry('0828'), '08/28');
  assert.equal(formatExpiry('08/2899'), '08/28');
});

test('short and pasted months are understood', () => {
  assert.equal(formatExpiry('1'), '1');
  assert.equal(formatExpiry('12'), '12/');
  assert.equal(formatExpiry('8'), '08/');
  assert.equal(formatExpiry('1/'), '01/');
  assert.equal(formatExpiry('13'), '01/3');
  assert.equal(formatExpiry('8/2028'), '08/28');
});

test('the slash can be deleted', () => {
  assert.equal(formatExpiry('08', true), '08');
  assert.equal(formatExpiry('0', true), '0');
  assert.equal(formatExpiry('', true), '');
});
