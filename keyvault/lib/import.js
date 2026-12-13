// Reads a CSV password export (1Password, Chrome, Edge and similar).

import { parseOtp } from './totp.js';

const usable = (code) => {
  try {
    parseOtp(code);
    return true;
  } catch {
    return false;
  }
};

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = text.replace(/^﻿/, '');
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (source[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && source[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

const COLUMNS = {
  title: ['title', 'name'],
  url: ['url', 'urls', 'website', 'login_uri'],
  username: ['username', 'login_username'],
  password: ['password', 'login_password'],
  notes: ['notes', 'note'],
  code: ['otpauth'],
  archived: ['archived'],
};

const signature = (i) => JSON.stringify([i.type, i.title, i.url, i.username, i.password]);

export function importCsv(text, existing, newId = () => crypto.randomUUID()) {
  const [header = [], ...rows] = parseCsv(text);
  const names = header.map((h) => h.trim().toLowerCase());
  const column = Object.fromEntries(Object.entries(COLUMNS).map(([key, options]) => [key, names.findIndex((n) => options.includes(n))]));
  if (column.password < 0 || column.title < 0) {
    throw new Error("That doesn't look like a password export. Choose the CSV file.");
  }

  const items = [...existing];
  const seen = new Set(existing.map(signature));
  const result = { items, added: 0, duplicates: 0, empty: 0, archived: 0, codes: 0 };

  for (const row of rows) {
    const read = (key) => row[column[key]] ?? '';
    if (row.every((v) => !v)) continue;
    if (read('archived').toLowerCase() === 'true') { result.archived++; continue; }
    if (!read('password')) { result.empty++; continue; }

    const url = read('url').trim();
    const username = read('username').trim();
    const code = read('code').trim();
    const item = {
      id: newId(),
      type: url || username ? 'login' : 'key',
      title: read('title').trim() || url || 'Untitled',
      url,
      username,
      password: read('password'),
      // A key KeyVault can't use is kept in Notes so it isn't lost.
      notes: [read('notes'), code && !usable(code) && `One-time code: ${code}`].filter(Boolean).join('\n'),
      ...(code && usable(code) && { otp: code }),
    };
    if (seen.has(signature(item))) { result.duplicates++; continue; }
    seen.add(signature(item));
    items.push(item);
    result.added++;
    if (item.otp) result.codes++;
  }
  return result;
}
