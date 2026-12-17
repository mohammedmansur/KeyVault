// Reads and writes one file, vault.json, in your private repository.
// The only network code in KeyVault. Errors never contain the token.

import { toBase64, fromBase64 } from './crypto.js';

const API = 'https://api.github.com';
const FILE = 'vault.json';

const MESSAGES = {
  auth: 'GitHub refused the token. Check that it has not expired and has Contents: read and write.',
  notfound: "That repository wasn't found, or the token has no access to it.",
  public: 'That repository is public. KeyVault only syncs to a private one.',
  conflict: 'The file on GitHub changed at the same moment. Try again.',
  offline: "Can't reach GitHub. Check your connection.",
  limit: 'GitHub is limiting requests for now. Sync will try again later.',
  server: 'GitHub had a problem. Sync will try again later.',
};

export class SyncError extends Error {
  constructor(code) {
    super(MESSAGES[code]);
    this.code = code;
  }
}

export function parseRepo(input) {
  const path = String(input ?? '').trim()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '');
  const match = path.match(/^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/);
  if (!match || /^\.+$/.test(match[2])) throw new Error('Enter the repository as owner/name, for example yourname/keyvault-data.');
  return { owner: match[1], repo: match[2] };
}

export function createGitHub({ owner, repo, token, fetch = globalThis.fetch.bind(globalThis) }) {
  const root = `${API}/repos/${owner}/${repo}`;
  const secret = String(token).trim();

  async function request(url, options = {}) {
    let response;
    try {
      response = await fetch(url, {
        ...options,
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${secret}`,
          Accept: 'application/vnd.github.object+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
    } catch {
      throw new SyncError('offline');
    }
    if (response.ok || response.status === 404) return response;
    const { status, headers } = response;
    if (status === 429 || (status === 403 && headers.get('x-ratelimit-remaining') === '0')) throw new SyncError('limit');
    if (status === 401 || status === 403) throw new SyncError('auth');
    if (options.method === 'PUT' && (status === 409 || status === 422)) throw new SyncError('conflict');
    throw new SyncError('server');
  }

  const decode = (content) => new TextDecoder().decode(fromBase64(content.replace(/\s/g, '')));

  return {
    async check() {
      const response = await request(root);
      if (response.status === 404) throw new SyncError('notfound');
      if ((await response.json()).private !== true) throw new SyncError('public');
      return { expires: response.headers.get('github-authentication-token-expiration') };
    },

    // null means there is no vault.json. Call check() first to rule out a wrong repository.
    async read() {
      const response = await request(`${root}/contents/${FILE}`);
      if (response.status === 404) return null;
      const { sha, content } = await response.json();
      if (content) return { text: decode(content), sha };
      // Files over 1 MB come without their content.
      const blob = await request(`${root}/git/blobs/${sha}`);
      if (!blob.ok) throw new SyncError('server');
      return { text: decode((await blob.json()).content), sha };
    },

    async write(text, sha) {
      const response = await request(`${root}/contents/${FILE}`, {
        method: 'PUT',
        body: JSON.stringify({ message: 'Update vault', content: toBase64(new TextEncoder().encode(text)), ...(sha && { sha }) }),
      });
      if (response.status === 404) throw new SyncError('notfound');
      return { sha: (await response.json()).content.sha };
    },
  };
}
