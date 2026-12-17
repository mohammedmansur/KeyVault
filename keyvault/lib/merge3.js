// Three-way merge for sync: this PC and GitHub are each compared with the last
// version both agreed on (the base), so no clocks or deletion markers are needed.

import { contents } from './merge.js';

const byId = (items) => new Map(items.map((i) => [i.id, i]));
const same = (a, b) => (a && b ? contents(a) === contents(b) : a === b);

export function mergeThree(base, local, remote, newId = () => crypto.randomUUID()) {
  const was = byId(base);
  const mine = byId(local);
  const theirs = byId(remote);
  const items = [];
  const incomingRemovals = [];
  const outgoingRemovals = [];

  for (const id of new Set([...mine.keys(), ...theirs.keys()])) {
    const b = was.get(id);
    const l = mine.get(id);
    const r = theirs.get(id);
    if (same(l, r)) items.push(l);
    else if (!l) {
      // Deleted here, unless it is new over there or was edited there.
      if (same(r, b)) outgoingRemovals.push(r);
      else items.push(r);
    } else if (!r) {
      if (same(l, b)) incomingRemovals.push(l);
      else items.push(l);
    } else if (same(l, b)) items.push(r);
    else if (same(r, b)) items.push(l);
    else items.push(l, { ...r, id: newId(), title: `${r.title} (from other PC)` });
  }
  return { items, incomingRemovals, outgoingRemovals };
}

// Saving from a form that may be older than what is stored: `base` is what the
// form started from. If both changed an item, both versions are kept.
export const applyEdit = (base, current, next, newId) => mergeThree(base, next, current, newId).items;

export function needsConfirm(removed, total) {
  return removed > 0 && (removed === total || (removed >= 3 && (removed > 5 || removed > total / 4)));
}

// The answer "keep them": put everything that was about to go back.
export const keepRemoved = (result) => [...result.items, ...result.incomingRemovals, ...result.outgoingRemovals];
