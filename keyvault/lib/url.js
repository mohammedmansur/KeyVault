// Decides whether a saved login belongs to the page in front of you.
// Deliberately strict: this is what stops a look-alike site from getting your password.

function parse(text) {
  const value = String(text || '').trim();
  if (!value) return null;
  try {
    const url = new URL(value.includes('://') ? value : `https://${value}`);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

const bare = (hostname) => hostname.toLowerCase().replace(/^www\./, '');

export function hostOf(text) {
  const url = parse(text);
  return url ? bare(url.hostname) : '';
}

export function siteMatches(saved, current) {
  const a = parse(saved);
  const b = parse(current);
  if (!a || !b) return false;
  if (bare(a.hostname) !== bare(b.hostname) || a.port !== b.port) return false;
  // A login saved for https is never filled into an unencrypted page.
  return !(a.protocol === 'https:' && b.protocol === 'http:');
}

// The address to open when someone clicks a saved website. Web pages only, and
// never one with a name or password in it, which is a common look-alike trick.
export function openableUrl(text) {
  const url = parse(text);
  return url && !url.username && !url.password ? url.href : '';
}
