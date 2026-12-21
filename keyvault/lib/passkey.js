// Passkeys (WebAuthn): creating a key pair for a site, and signing its sign-in challenge.
// Everything here is pure computation. The private key only ever leaves as a signature.

const encoder = new TextEncoder();

export const b64u = (bytes) => {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};

export const unb64u = (text) => {
  const padded = String(text).replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(String(text).length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
};

const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
};

const sha256 = async (data) => new Uint8Array(await crypto.subtle.digest('SHA-256', data));

// ---------- CBOR: just the pieces a passkey response needs ----------

function head(major, n) {
  const m = major << 5;
  if (n < 24) return Uint8Array.of(m | n);
  if (n < 256) return Uint8Array.of(m | 24, n);
  if (n < 65536) return Uint8Array.of(m | 25, n >> 8, n & 255);
  return Uint8Array.of(m | 26, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
}

export function cbor(value) {
  if (value instanceof Uint8Array) return join(head(2, value.length), value);
  if (typeof value === 'string') {
    const bytes = encoder.encode(value);
    return join(head(3, bytes.length), bytes);
  }
  if (Number.isInteger(value)) return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (Array.isArray(value)) return join(head(4, value.length), ...value.map(cbor));
  if (value instanceof Map) return join(head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)]));
  if (value && typeof value === 'object') {
    // Keys go shortest first, then by bytes: the standard's canonical order.
    const pairs = Object.entries(value).map(([k, v]) => [cbor(k), cbor(v)]);
    pairs.sort(([a], [b]) => {
      if (a.length !== b.length) return a.length - b.length;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
      return 0;
    });
    return join(head(5, pairs.length), ...pairs.flat());
  }
  throw new Error('Cannot encode this value.');
}

// WebCrypto gives r and s side by side; WebAuthn wants them as a DER sequence.
export function derFromRaw(raw) {
  const integer = (bytes) => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) start++;
    let body = bytes.slice(start);
    if (body[0] & 0x80) body = join(Uint8Array.of(0), body);
    return join(Uint8Array.of(0x02, body.length), body);
  };
  const body = join(integer(raw.slice(0, 32)), integer(raw.slice(32, 64)));
  return join(Uint8Array.of(0x30, body.length), body);
}

// ---------- which site may use which passkey ----------

// A page may name its own address or a parent of it, and only over an encrypted
// connection (localhost is allowed for testing). Addresses like 10.0.0.1 are not allowed.
// Shared hosting names that belong to many unrelated people. A passkey for one of
// these would work for every site beneath it, so they are refused as a passkey address.
const SHARED = new Set(['github.io', 'gitlab.io', 'herokuapp.com', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev',
  'web.app', 'firebaseapp.com', 'appspot.com', 'blogspot.com', 'azurewebsites.net', 'cloudfront.net', 'onrender.com',
  'myshopify.com', 'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'co.jp', 'co.nz', 'co.in', 'co.za', 'com.br', 'com.cn', 'com.mx']);

export function rpAllowed(origin, rpId) {
  let url;
  try { url = new URL(origin); } catch { return false; }
  const host = url.hostname;
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && host === 'localhost');
  const id = String(rpId || '');
  if (!secure || !id || id !== id.toLowerCase() || /^\.|\.$/.test(id) || host.endsWith('.') || SHARED.has(id)) return false;
  if (/^[\d.]+$/.test(host) || host.includes(':')) return false;
  if (!id.includes('.') && id !== 'localhost') return false;
  return host === id || host.endsWith(`.${id}`);
}

// ---------- creating and using a passkey ----------

const FLAGS = { present: 0x01, verified: 0x04, eligible: 0x08, backedUp: 0x10, attested: 0x40 };
const clientData = (type, challenge, origin) =>
  encoder.encode(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

export async function createPasskey({ origin, rpId, challenge, user }, newId = () => crypto.randomUUID()) {
  if (!rpAllowed(origin, rpId)) throw new Error('This site cannot use that passkey address.');
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)); // 04 | x | y
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const credentialId = crypto.getRandomValues(new Uint8Array(32));

  const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, raw.slice(1, 33)], [-3, raw.slice(33, 65)]]));
  const flags = FLAGS.present | FLAGS.verified | FLAGS.eligible | FLAGS.backedUp | FLAGS.attested;
  const authData = join(
    await sha256(encoder.encode(rpId)),
    Uint8Array.of(flags, 0, 0, 0, 0), // the counter stays 0: synced passkeys have nothing to count
    new Uint8Array(16), // no authenticator model id
    Uint8Array.of(credentialId.length >> 8, credentialId.length & 255),
    credentialId,
    cose,
  );
  const attestationObject = cbor({ fmt: 'none', attStmt: {}, authData });

  const item = {
    id: newId(),
    type: 'passkey',
    title: rpId,
    rpId,
    username: String(user.name ?? ''),
    displayName: String(user.displayName ?? ''),
    credentialId: b64u(credentialId),
    userHandle: user.id,
    privateKey: b64u(pkcs8),
    created: new Date().toISOString(),
  };
  const result = {
    id: item.credentialId,
    rawId: item.credentialId,
    clientDataJSON: b64u(clientData('webauthn.create', challenge, origin)),
    attestationObject: b64u(attestationObject),
    authenticatorData: b64u(authData),
    publicKey: b64u(spki),
    publicKeyAlgorithm: -7,
  };
  return { item, result };
}

export async function signAssertion(item, { origin, challenge }) {
  if (item.type !== 'passkey' || !rpAllowed(origin, item.rpId)) throw new Error('This passkey is not for this site.');
  const key = await crypto.subtle.importKey('pkcs8', unb64u(item.privateKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const clientDataJSON = clientData('webauthn.get', challenge, origin);
  const authenticatorData = join(
    await sha256(encoder.encode(item.rpId)),
    Uint8Array.of(FLAGS.present | FLAGS.verified | FLAGS.eligible | FLAGS.backedUp, 0, 0, 0, 0),
  );
  const signed = join(authenticatorData, await sha256(clientDataJSON));
  const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, signed));
  return {
    id: item.credentialId,
    rawId: item.credentialId,
    clientDataJSON: b64u(clientDataJSON),
    authenticatorData: b64u(authenticatorData),
    signature: b64u(derFromRaw(raw)),
    userHandle: item.userHandle,
  };
}

// ---------- the vault side ----------

// What a page may learn: names, never keys. An empty `allow` list means every passkey for the site.
export function findPasskeys(items, origin, rpId, allow = []) {
  if (!rpAllowed(origin, rpId)) return [];
  return items
    .filter((i) => i.type === 'passkey' && i.rpId === rpId && (!allow.length || allow.includes(i.credentialId)))
    .sort((a, b) => String(b.created).localeCompare(String(a.created)))
    .map((i) => ({ id: i.id, title: i.title, username: i.username, displayName: i.displayName, created: i.created }));
}

// Would saving a passkey for this person replace one that is already here?
export const replacesPasskey = (items, rpId, userHandle) =>
  items.some((i) => i.type === 'passkey' && i.rpId === rpId && i.userHandle === userHandle);

// A fingerprint of a site name. The extension keeps these (not the names) next to the
// locked vault, so it can tell "I hold nothing for this site" without unlocking.
export const rpHash = async (rpId) => b64u(await sha256(encoder.encode(`keyvault-passkey:${rpId}`)));

export function addPasskey(items, item, exclude = []) {
  if (items.some((i) => i.type === 'passkey' && i.rpId === item.rpId && exclude.includes(i.credentialId))) {
    throw Object.assign(new Error('A passkey for this account already exists.'), { code: 'exists' });
  }
  // A new passkey for the same site and person replaces the old one.
  const kept = items.filter((i) => !replacesPasskey([i], item.rpId, item.userHandle));
  return [...kept, item];
}
