// Combines the items in an export file with the ones already in the vault.
// Nothing is ever removed or overwritten.

// Two items are the same when everything but the id matches. Empty fields don't count.
export const contents = (item) => JSON.stringify(item, (name, value) => {
  if (name === 'id' || value === '') return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
});

export function mergeItems(existing, incoming, newId = () => crypto.randomUUID(), from = 'from file') {
  const items = [...existing];
  const ids = new Set(items.map((i) => i.id));
  const seen = new Set(items.map(contents));
  const result = { items, added: 0, changed: 0, same: 0 };

  for (const item of incoming) {
    const renamed = { ...item, title: `${item.title} (${from})` };
    if (seen.has(contents(item)) || seen.has(contents(renamed))) {
      result.same++;
      continue;
    }
    // The same item, edited on one side: keep both and let the person choose.
    const clash = ids.has(item.id);
    const next = clash ? { ...renamed, id: newId() } : item;
    result[clash ? 'changed' : 'added']++;
    items.push(next);
    ids.add(next.id);
    seen.add(contents(next));
  }
  return result;
}
