// Rules for saved payment cards: tidy up what was typed, refuse what can't be right.

import { isValidPin, PIN_MIN, PIN_MAX } from './pin.js';
import { formatNumber } from './cardformat.js';

const digitsOnly = (text) => String(text ?? '').replace(/\D/g, '');

// The standard card-number check; catches most mistyped digits.
export function luhnValid(number) {
  let sum = 0;
  [...number].reverse().forEach((ch, i) => {
    let d = Number(ch);
    if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  });
  return number.length > 0 && sum % 10 === 0;
}

function cleanExpiry(text) {
  const bad = new Error('Enter the expiry as MM/YY, for example 08/28.');
  const value = String(text ?? '').trim();
  const split = value.match(/^(\d{1,2})\s*[/-]\s*(\d{2}|\d{4})$/) || value.match(/^(\d{2})(\d{2}|\d{4})$/);
  if (!split) throw bad;
  const month = Number(split[1]);
  if (month < 1 || month > 12) throw new Error('The expiry month must be 01 to 12.');
  return `${String(month).padStart(2, '0')}/${split[2].slice(-2)}`;
}

export function cleanCard(fields, existing) {
  const title = String(fields.title ?? '').trim();
  if (!title) throw new Error('Give the card a name.');
  const number = digitsOnly(fields.number);
  if (number.length < 13 || number.length > 19) throw new Error('A card number has 13 to 19 digits.');
  if (!luhnValid(number)) throw new Error("That card number doesn't look right. Check the digits.");
  const expiry = cleanExpiry(fields.expiry);
  const cvc = String(fields.cvc ?? '').trim();
  if (!/^\d{3,4}$/.test(cvc)) throw new Error('The CVC is 3 or 4 digits.');
  const pin = String(fields.pin ?? '');
  if (!isValidPin(pin)) throw new Error(`The PIN must be ${PIN_MIN} to ${PIN_MAX} digits.`);
  return {
    id: existing?.id ?? crypto.randomUUID(),
    type: 'card',
    title,
    holder: String(fields.holder ?? '').trim(),
    number,
    expiry,
    cvc,
    pin,
  };
}

// A card is never typed into a page that isn't encrypted (localhost is allowed for testing).
export function cardFillAllowed(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' || (protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname));
  } catch {
    return false;
  }
}

export const lastFour = (number) => String(number).slice(-4);
export const maskedNumber = (number) => `•••• ${lastFour(number)}`;
export const groupedNumber = formatNumber;
