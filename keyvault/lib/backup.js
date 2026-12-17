// The export file: every credential, encrypted again with a fresh salt and
// twice the guessing cost of everyday storage, because a file can be copied.

import { createVault, openVault } from './crypto.js';

export const EXPORT_ITERATIONS = 1_200_000;

export async function exportVault(stored, password, secretKey) {
  const { items } = await openVault(stored, password, secretKey); // throws if the password is wrong
  const { vault } = await createVault(password, items, EXPORT_ITERATIONS);
  return { text: JSON.stringify(vault), count: items.length };
}
