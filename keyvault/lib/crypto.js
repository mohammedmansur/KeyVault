// All encryption lives here. Uses only the browser's built-in WebCrypto.
// Version 1: master password -> PBKDF2-SHA256 -> AES-256-GCM key.
// Version 2 (synced): the same, then mixed with the Secret Key using HKDF.
// The password is never stored.

import { parseSecretKey } from './secretkey.js';

const ITERATIONS = 600_000;
const MIN_ITERATIONS = 600_000;
const MAX_ITERATIONS = 5_000_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64(bytes) {
  let binary = '';
  for (const b of new Uint8Array(bytes)) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function fromBase64(text) {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', encoder.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
}

async function deriveSyncedKey(password, salt, iterations, secretKey) {
  if (!secretKey) throw new Error('This vault also needs its Secret Key.');
  const base = await crypto.subtle.importKey('raw', encoder.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const stretched = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256);
  const mixer = await crypto.subtle.importKey('raw', stretched, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: parseSecretKey(secretKey), info: encoder.encode('keyvault-v2') },
    mixer,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
}

// The header is authenticated too, so it can't be edited without detection.
function header(vault) {
  const extra = vault.version === 2 ? `|${vault.revision}` : '';
  return encoder.encode(`keyvault|${vault.version}|${vault.iterations}|${vault.salt}${extra}`);
}

export async function sealVault(vault, key, items) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: header(vault) },
    key,
    encoder.encode(JSON.stringify(items)),
  );
  return {
    version: vault.version,
    iterations: vault.iterations,
    salt: vault.salt,
    ...(vault.version === 2 && { revision: vault.revision }),
    iv: toBase64(iv),
    data: toBase64(data),
  };
}

export async function createVault(password, items = [], iterations = ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const head = { version: 1, iterations, salt: toBase64(salt) };
  const key = await deriveKey(password, salt, iterations);
  return { vault: await sealVault(head, key, items), key };
}

export async function createSyncedVault(password, secretKey, items = [], revision = 1) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const head = { version: 2, iterations: ITERATIONS, salt: toBase64(salt), revision };
  const key = await deriveSyncedKey(password, salt, ITERATIONS, secretKey);
  return { vault: await sealVault(head, key, items), key };
}

export async function decryptItems(vault, key) {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(vault.iv), additionalData: header(vault) },
    key,
    fromBase64(vault.data),
  );
  return JSON.parse(decoder.decode(plain));
}

export async function openVault(vault, password, secretKey) {
  const key = vault.version === 2
    ? await deriveSyncedKey(password, fromBase64(vault.salt), vault.iterations, secretKey)
    : await deriveKey(password, fromBase64(vault.salt), vault.iterations);
  try {
    return { key, items: await decryptItems(vault, key) };
  } catch {
    throw new Error('Wrong master password (or the vault data is damaged).');
  }
}

export async function exportKey(key) {
  return toBase64(await crypto.subtle.exportKey('raw', key));
}

export function importKey(text) {
  return crypto.subtle.importKey('raw', fromBase64(text), 'AES-GCM', true, ['encrypt', 'decrypt']);
}

// An export file is version 1; the synced file is version 2.
function parse(text, version) {
  const invalid = new Error('That file is not a KeyVault backup.');
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    throw invalid;
  }
  const ok =
    v && v.version === version &&
    (version === 1 || (Number.isInteger(v.revision) && v.revision > 0)) &&
    Number.isInteger(v.iterations) && v.iterations >= MIN_ITERATIONS && v.iterations <= MAX_ITERATIONS &&
    [v.salt, v.iv, v.data].every((s) => typeof s === 'string' && s.length > 0);
  if (!ok) throw invalid;
  return {
    version: v.version,
    iterations: v.iterations,
    salt: v.salt,
    ...(version === 2 && { revision: v.revision }),
    iv: v.iv,
    data: v.data,
  };
}

export const parseVaultFile = (text) => parse(text, 1);
export const parseSyncedVault = (text) => parse(text, 2);
