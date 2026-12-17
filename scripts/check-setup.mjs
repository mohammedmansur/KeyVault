// Checks that a PC is ready to install KeyVault and, optionally, that the data
// repository is not public. It takes no password, token or Secret Key.
//   node scripts/check-setup.mjs [owner/repo]

import { existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { parseRepo } from '../keyvault/lib/github.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function checkNode(version) {
  const ok = Number(version.split('.')[0]) >= 20;
  return { ok, message: ok ? `Node ${version}` : `Node ${version} is too old. Install Node 20 or later.` };
}

export async function checkRepository(text, fetch = globalThis.fetch) {
  const { owner, repo } = parseRepo(text);
  const response = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers: { Accept: 'application/vnd.github+json' } });
  if (response.status === 404) return { ok: true, message: `${owner}/${repo} is not visible without signing in (private, or not created yet).` };
  if (response.ok) return { ok: false, message: 'That repository is public. Make it private, or create a new private one.' };
  return { ok: false, message: `GitHub answered ${response.status}, so privacy could not be checked. Try again later.` };
}

async function main() {
  const manifest = path.join(root, 'keyvault', 'manifest.json');
  const tests = readdirSync(path.join(root, 'tests')).filter((f) => f.endsWith('.test.mjs')).map((f) => path.join(root, 'tests', f));
  const run = existsSync(manifest) && spawnSync(process.execPath, ['--test', ...tests], { encoding: 'utf8' });
  const results = [
    checkNode(process.versions.node),
    { ok: existsSync(manifest), message: existsSync(manifest) ? `Extension folder: ${path.dirname(manifest)}` : 'keyvault/manifest.json is missing. Clone the whole repository.' },
    { ok: run?.status === 0, message: run?.status === 0 ? 'Tests pass.' : 'Tests fail. Run: node --test tests/*.test.mjs' },
  ];
  if (process.argv[2]) results.push(await checkRepository(process.argv[2]));
  for (const r of results) console.log(`${r.ok ? 'OK ' : 'FIX'} ${r.message}`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
