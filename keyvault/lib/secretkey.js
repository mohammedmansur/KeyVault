// The Secret Key: 128 random bits kept on your own PCs and never uploaded.
// With it, a stolen copy of the synced file can't be used to guess your password.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const invalid = () => new Error("That isn't a KeyVault Secret Key.");

export const newSecretKey = () => format(crypto.getRandomValues(new Uint8Array(16)));

// One spelling however it was typed, so two copies of a key compare as equal.
export const normalizeSecretKey = (input) => format(parseSecretKey(input));

function format(bytes) {
  let bits = 0;
  let value = 0;
  let text = '';
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xfff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      text += ALPHABET[(value >> bits) & 31];
    }
  }
  text += ALPHABET[(value << (5 - bits)) & 31]; // 3 bits left over
  return `KV1-${text.slice(0, 5)}-${text.slice(5, 10)}-${text.slice(10, 15)}-${text.slice(15, 20)}-${text.slice(20)}`;
}

export function parseSecretKey(input) {
  const clean = String(input ?? '').toUpperCase().replace(/[\s-]/g, '');
  if (!clean.startsWith('KV1') || clean.length !== 29) throw invalid();
  const bytes = new Uint8Array(16);
  let bits = 0;
  let value = 0;
  let at = 0;
  for (const c of clean.slice(3)) {
    const digit = ALPHABET.indexOf(c);
    if (digit < 0) throw invalid();
    value = ((value << 5) | digit) & 0xfff;
    bits += 5;
    if (bits >= 8 && at < 16) {
      bits -= 8;
      bytes[at++] = (value >> bits) & 0xff;
    }
  }
  return bytes;
}
