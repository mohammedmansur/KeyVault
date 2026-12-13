// Authenticator codes (TOTP, RFC 6238), the same kind Google Authenticator shows.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const NOTE_PREFIX = 'One-time code setup: ';
const invalid = () => new Error("That isn't a valid authenticator key. Paste the setup key or the otpauth:// link.");

function decodeBase32(text) {
  const clean = text.toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '');
  if (clean.length < 16 || [...clean].some((c) => !ALPHABET.includes(c))) throw invalid();
  const bytes = [];
  let bits = 0;
  let value = 0;
  for (const c of clean) {
    value = ((value << 5) | ALPHABET.indexOf(c)) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

export function parseOtp(input) {
  const text = String(input || '').trim();
  let secret = text;
  let digits = 6;
  let period = 30;
  let algorithm = 'SHA1';
  if (/^otpauth:/i.test(text)) {
    let url;
    try {
      url = new URL(text);
    } catch {
      throw invalid();
    }
    if (url.host.toLowerCase() !== 'totp') throw invalid();
    const param = url.searchParams;
    secret = param.get('secret') || '';
    digits = Number(param.get('digits') || 6);
    period = Number(param.get('period') || 30);
    algorithm = (param.get('algorithm') || 'SHA1').toUpperCase();
  }
  if (![6, 7, 8].includes(digits) || !(period >= 5 && period <= 300) || !['SHA1', 'SHA256', 'SHA512'].includes(algorithm)) throw invalid();
  return { key: decodeBase32(secret), digits, period, hash: algorithm.replace('SHA', 'SHA-') };
}

export async function totpCode(input, now = Date.now()) {
  const { key, digits, period, hash } = parseOtp(input);
  const seconds = Math.floor(now / 1000);
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(seconds / period)));
  const hmacKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash }, false, ['sign']);
  const mac = new DataView(await crypto.subtle.sign('HMAC', hmacKey, counter.buffer));
  const offset = mac.getUint8(mac.byteLength - 1) & 0x0f;
  const number = (mac.getUint32(offset) & 0x7fffffff) % 10 ** digits;
  return { code: String(number).padStart(digits, '0'), secondsLeft: period - (seconds % period) };
}

// The key saved on an item. Early imports put it in Notes, so look there too.
export function otpOf(item) {
  if (item.otp) return item.otp;
  const line = (item.notes || '').split('\n').find((l) => l.startsWith(NOTE_PREFIX));
  return line ? line.slice(NOTE_PREFIX.length).trim() : '';
}

export function notesWithoutOtp(notes) {
  return (notes || '').split('\n').filter((l) => !l.startsWith(NOTE_PREFIX)).join('\n');
}
