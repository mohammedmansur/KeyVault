import test from 'node:test';
import assert from 'node:assert/strict';
import { luhnValid, cleanCard, lastFour, maskedNumber, groupedNumber, cardFillAllowed } from '../keyvault/lib/cards.js';
import { createVault, openVault } from '../keyvault/lib/crypto.js';
import { exportVault } from '../keyvault/lib/backup.js';
import { suggestionsFor } from '../keyvault/lib/logins.js';

const fields = { title: 'Visa', holder: 'A Person', number: '4242 4242 4242 4242', expiry: '12/30', cvc: '123', pin: '4321' };

test('the card number check accepts real numbers and catches a typo', () => {
  assert.ok(luhnValid('4242424242424242'));
  assert.ok(!luhnValid('4242424242424241'));
});

test('a number pasted with spaces or dashes is stored as digits only', () => {
  assert.equal(cleanCard(fields).number, '4242424242424242');
  assert.equal(cleanCard({ ...fields, number: '4242-4242-4242-4242' }).number, '4242424242424242');
});

test('expiry is normalised to MM/YY and bad months are refused', () => {
  assert.equal(cleanCard({ ...fields, expiry: '1/30' }).expiry, '01/30');
  assert.equal(cleanCard({ ...fields, expiry: '12/2030' }).expiry, '12/30');
  assert.equal(cleanCard({ ...fields, expiry: '1230' }).expiry, '12/30');
  assert.throws(() => cleanCard({ ...fields, expiry: '13/30' }), /expiry/i);
  assert.throws(() => cleanCard({ ...fields, expiry: '00/30' }), /expiry/i);
  assert.throws(() => cleanCard({ ...fields, expiry: '' }), /expiry/i);
});

test('number length, CVC, PIN and name are checked', () => {
  assert.throws(() => cleanCard({ ...fields, number: '424242424242' }), /number/i);
  assert.throws(() => cleanCard({ ...fields, number: '42424242424242424242' }), /number/i);
  assert.throws(() => cleanCard({ ...fields, number: '4242424242424241' }), /number/i);
  assert.throws(() => cleanCard({ ...fields, cvc: '12' }), /CVC/);
  assert.throws(() => cleanCard({ ...fields, cvc: '12345' }), /CVC/);
  assert.equal(cleanCard({ ...fields, cvc: '1234' }).cvc, '1234');
  assert.throws(() => cleanCard({ ...fields, pin: '123' }), /PIN/);
  assert.throws(() => cleanCard({ ...fields, pin: '1234567890123' }), /PIN/);
  assert.throws(() => cleanCard({ ...fields, title: '  ' }), /name/i);
});

test('cleanCard keeps the id of the card being edited and makes one for a new card', () => {
  assert.equal(cleanCard(fields, { id: 'abc' }).id, 'abc');
  assert.match(cleanCard(fields).id, /^[0-9a-f-]{36}$/);
  assert.equal(cleanCard(fields).type, 'card');
});

test('only the last four digits are shown in the list', () => {
  assert.equal(lastFour('4242424242424242'), '4242');
  assert.equal(maskedNumber('4242424242424242'), '•••• 4242');
  assert.equal(groupedNumber('4242424242424242'), '4242 4242 4242 4242');
});

test('a card survives the vault and the export file', async () => {
  const card = cleanCard(fields);
  const { vault } = await createVault('correct horse battery', [card]);
  assert.deepEqual((await openVault(vault, 'correct horse battery')).items, [card]);
  const { text, count } = await exportVault(vault, 'correct horse battery');
  assert.equal(count, 1);
  assert.deepEqual((await openVault(JSON.parse(text), 'correct horse battery')).items, [card]);
  assert.ok(!text.includes('4242424242424242'));
});

test('a card is only filled into encrypted pages (or your own computer while testing)', () => {
  assert.ok(cardFillAllowed('https://shop.example/checkout'));
  assert.ok(cardFillAllowed('http://localhost:8123/checkout.html'));
  assert.ok(cardFillAllowed('http://127.0.0.1:3000/'));
  assert.ok(!cardFillAllowed('http://shop.example/checkout'));
  assert.ok(!cardFillAllowed('http://localhost.evil.example/'));
  assert.ok(!cardFillAllowed('chrome://extensions'));
  assert.ok(!cardFillAllowed(''));
});

test('a card is never offered to a web page', () => {
  assert.deepEqual(suggestionsFor([{ ...cleanCard(fields), url: 'example.com' }], 'https://example.com'), []);
});
