// Rules for suggesting and saving logins on a web page.

import { siteMatches, hostOf } from './url.js';
import { otpOf } from './totp.js';

const forSite = (items, url) => items.filter((i) => i.type === 'login' && siteMatches(i.url, url));
const summary = (i) => ({ id: i.id, title: i.title, username: i.username, ...(otpOf(i) && { code: true }) });
const sameUser = (a, b) => (a || '').toLowerCase() === (b || '').toLowerCase();

export function suggestionsFor(items, url) {
  return forSite(items, url).map(summary);
}

export function planSave(items, origin, username, password) {
  const here = forSite(items, origin);
  const candidates = here.map(summary);
  if (here.some((i) => i.password === password && (!username || sameUser(i.username, username)))) {
    return { mode: 'ignore', candidates };
  }
  // With no username (a "change password" page), assume the only saved account.
  const match = username ? here.find((i) => sameUser(i.username, username)) : here.length === 1 ? here[0] : null;
  return match ? { mode: 'update', targetId: match.id, candidates } : { mode: 'new', candidates };
}

export function applySave(items, login, choice, newId = crypto.randomUUID()) {
  if (choice.mode === 'update') {
    const target = forSite(items, login.origin).find((i) => i.id === choice.targetId);
    if (!target) throw new Error('That saved login no longer exists.');
    const updated = { ...target, username: login.username || target.username, password: login.password };
    return items.map((i) => (i.id === target.id ? updated : i));
  }
  return [...items, {
    id: newId,
    type: 'login',
    title: (choice.title || '').trim() || hostOf(login.origin),
    url: login.origin,
    username: login.username,
    password: login.password,
    notes: '',
  }];
}
