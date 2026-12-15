import test from 'node:test';
import assert from 'node:assert/strict';
import { fillCard } from '../keyvault/lib/fillcard.js';

// A tiny stand-in for the page: just enough for fillCard to look at boxes and set values.
class FakeInput {
  #value = '';
  constructor(props = {}) {
    Object.assign(this, {
      type: 'text', autocomplete: '', name: '', id: '', placeholder: '', maxLength: -1,
      disabled: false, readOnly: false, parentElement: null,
      rect: { width: 200, height: 30, left: 20, right: 220, top: 10, bottom: 40 },
      css: { visibility: 'visible', opacity: '1' },
    }, props);
  }
  get value() { return this.#value; }
  set value(v) { this.#value = v; }
  getBoundingClientRect() { return this.rect; }
  getAttribute() { return null; }
  focus() {}
  dispatchEvent() { return true; }
}

const card = { holder: 'A Person', number: '4242424242424242', expiry: '12/30', cvc: '123' };

function page(inputs, origin = 'https://shop.example') {
  globalThis.HTMLInputElement = FakeInput;
  globalThis.document = { querySelectorAll: () => inputs };
  globalThis.location = { origin };
  globalThis.innerWidth = 1000;
  globalThis.scrollY = 0;
  globalThis.getComputedStyle = (el) => el.css;
  return inputs;
}

test('boxes marked with autocomplete values are filled', () => {
  const [number, name, exp, csc] = page([
    new FakeInput({ autocomplete: 'cc-number' }), new FakeInput({ autocomplete: 'cc-name' }),
    new FakeInput({ autocomplete: 'cc-exp' }), new FakeInput({ autocomplete: 'cc-csc' }),
  ]);
  assert.equal(fillCard(card, 'https://shop.example'), 'filled');
  assert.deepEqual([number.value, name.value, exp.value, csc.value], ['4242424242424242', 'A Person', '12/30', '123']);
});

test('separate month and year boxes are filled, with a 4-digit year when it fits', () => {
  const [, , month, yearShort] = page([
    new FakeInput({ autocomplete: 'cc-number' }), new FakeInput({ autocomplete: 'cc-csc' }),
    new FakeInput({ autocomplete: 'cc-exp-month' }), new FakeInput({ autocomplete: 'cc-exp-year' }),
  ]);
  assert.equal(fillCard(card, 'https://shop.example'), 'filled');
  assert.equal(month.value, '12');
  assert.equal(yearShort.value, '30');
  const [, , , long] = page([
    new FakeInput({ autocomplete: 'cc-number' }), new FakeInput({ autocomplete: 'cc-csc' }),
    new FakeInput({ autocomplete: 'cc-exp-month' }), new FakeInput({ autocomplete: 'cc-exp-year', maxLength: 4 }),
  ]);
  fillCard(card, 'https://shop.example');
  assert.equal(long.value, '2030');
});

test('a single expiry box that holds 4 characters gets MMYY', () => {
  const [, , exp] = page([
    new FakeInput({ autocomplete: 'cc-number' }), new FakeInput({ autocomplete: 'cc-csc' }),
    new FakeInput({ autocomplete: 'cc-exp', maxLength: 4 }),
  ]);
  fillCard(card, 'https://shop.example');
  assert.equal(exp.value, '1230');
});

test('boxes recognised only by their name or placeholder are filled', () => {
  const [number, csc, exp] = page([
    new FakeInput({ name: 'cardnumber' }), new FakeInput({ name: 'cvv' }), new FakeInput({ placeholder: 'MM / YY' }),
  ]);
  assert.equal(fillCard(card, 'https://shop.example'), 'filled');
  assert.deepEqual([number.value, csc.value, exp.value], ['4242424242424242', '123', '12/30']);
});

test('hidden decoy boxes never receive card values', () => {
  const faint = new FakeInput({ autocomplete: 'cc-csc', css: { visibility: 'visible', opacity: '0' } });
  const flat = new FakeInput({ autocomplete: 'cc-exp', rect: { width: 0, height: 0, left: 20, right: 20, top: 0, bottom: 0 } });
  const away = new FakeInput({ autocomplete: 'cc-name', rect: { width: 200, height: 30, left: -9999, right: -9799, top: 0, bottom: 30 } });
  const underFaint = new FakeInput({ autocomplete: 'cc-number', parentElement: { parentElement: null, css: { visibility: 'visible', opacity: '0' } } });
  const real = new FakeInput({ autocomplete: 'cc-number' });
  page([faint, flat, away, underFaint, real]);
  fillCard(card, 'https://shop.example');
  for (const decoy of [faint, flat, away, underFaint]) assert.equal(decoy.value, '');
  assert.equal(real.value, '4242424242424242');
});

test('a decoy above the page or only a pixel big gets nothing, but a box scrolled out of view still works', () => {
  const above = new FakeInput({ autocomplete: 'cc-csc', rect: { width: 200, height: 30, left: 20, right: 220, top: -9999, bottom: -9969 } });
  const tiny = new FakeInput({ autocomplete: 'cc-exp', rect: { width: 1, height: 1, left: 20, right: 21, top: 5, bottom: 6 } });
  const real = new FakeInput({ autocomplete: 'cc-number' });
  page([above, tiny, real]);
  fillCard(card, 'https://shop.example');
  assert.equal(above.value, '');
  assert.equal(tiny.value, '');
  const scrolledPast = new FakeInput({ autocomplete: 'cc-number', rect: { width: 200, height: 30, left: 20, right: 220, top: -80, bottom: -50 } });
  page([scrolledPast]);
  globalThis.scrollY = 500;
  fillCard(card, 'https://shop.example');
  assert.equal(scrolledPast.value, '4242424242424242');
});

test('checkboxes, radios and buttons are never filled, even with a card-like name', () => {
  const box = new FakeInput({ type: 'checkbox', name: 'save_card_number' });
  const real = new FakeInput({ name: 'cardnumber' });
  page([box, real]);
  fillCard(card, 'https://shop.example');
  assert.equal(box.value, '');
  assert.equal(real.value, '4242424242424242');
});

test('results say what happened', () => {
  page([new FakeInput({ autocomplete: 'cc-number' }), new FakeInput({ autocomplete: 'cc-exp' })]);
  assert.equal(fillCard(card, 'https://shop.example'), 'partial', 'number found but no CVC');
  page([new FakeInput({ name: 'email' })]);
  assert.equal(fillCard(card, 'https://shop.example'), 'no-fields');
  page([new FakeInput({ autocomplete: 'cc-number' })]);
  assert.equal(fillCard(card, 'https://other.example'), 'moved');
});
