// The PIN that guards each saved card. It is a lock against someone using your PC
// while the vault is open, not strong protection: the master password stays the real lock.

export const PIN_MIN = 4;
export const PIN_MAX = 12;
export const MAX_WRONG_PINS = 3;

export const isValidPin = (text) => new RegExp(`^\\d{${PIN_MIN},${PIN_MAX}}$`).test(String(text));

// Compared as text, so 0042 is never the same as 42.
export const pinMatches = (card, entered) => typeof card?.pin === 'string' && card.pin !== '' && card.pin === entered;

export function afterPinAttempt(previousWrong, correct) {
  if (correct) return { wrong: 0, lock: false };
  const wrong = previousWrong + 1;
  return { wrong, lock: wrong >= MAX_WRONG_PINS };
}
