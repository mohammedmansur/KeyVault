// A key file (.pem, .p12, service-account JSON...) kept inside a Key item, so it
// is encrypted and exported with the rest of the vault.

import { toBase64, fromBase64 } from './crypto.js';

// Key files are a few KB. The cap keeps the vault well inside the browser's storage limit.
export const MAX_FILE_BYTES = 256 * 1024;

export async function packFile(file) {
  if (!file.size) throw new Error('That file is empty.');
  if (file.size > MAX_FILE_BYTES) throw new Error(`That file is too big. The limit is ${MAX_FILE_BYTES / 1024} KB.`);
  return { name: file.name, size: file.size, data: toBase64(await file.arrayBuffer()) };
}

export const unpackFile = (saved) => fromBase64(saved.data);

export function sizeLabel(size) {
  if (size < 1024) return `${size} ${size === 1 ? 'byte' : 'bytes'}`;
  return `${(size / 1024).toFixed(1)} KB`;
}

export function checkKeyContent(secret, file) {
  if (!secret && !file) throw new Error('Type the key or choose a file.');
}
