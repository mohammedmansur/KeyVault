# GitHub Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep one KeyVault in step across a person's PCs through their own private GitHub repository.

**Architecture:** With sync on, the local vault becomes a version 2 vault (master password plus Secret Key) and the same bytes are stored as `vault.json` in the data repository. Pure modules handle the key, the three-way merge and the GitHub API; one engine combines them; only the background worker runs it.

**Tech Stack:** Plain JavaScript ES modules, Chrome MV3, WebCrypto, GitHub REST API, `node:test` (`node --test tests/*.test.mjs`). No dependencies.

**Spec:** `docs/superpowers/specs/2026-12-16-github-sync-design.md`

## Global Constraints

- With sync off: no network request, version 1 vault, behaviour unchanged.
- Network: `host_permissions: ["https://api.github.com/*"]` and `connect-src https://api.github.com`; nothing else.
- Secret Key: 128 random bits, shown as `KV1-XXXXX-XXXXX-XXXXX-XXXXX-XXXXXX`, never uploaded.
- The token and the master password never appear in the synced file, setup sheet, logs or error messages.
- Export files stay version 1 (password only).
- Absence is never read as deletion. A failed or paused sync changes neither side.
- No `innerHTML`; build DOM with `h()` from `lib/dom.js`.
- Commit steps run only if the user has asked for commits.

## Review Focus

- Sync runs while the person is away: auto-lock must still happen on time (sync never calls `touch()`).
- The browser closes after the upload but before the base is saved: the next sync makes no duplicates.
- Pasted values: repository as `https://github.com/u/r.git`, token with a trailing newline, Secret Key in lower case or without dashes, all accepted.
- Two PCs that already hold the same login under different ids end with one copy after connecting.
- Cards (with PIN) and key files survive a merge unchanged.

---

### Task 1: Secret Key and version 2 vault

**Files:** Create `keyvault/lib/secretkey.js`; modify `keyvault/lib/crypto.js`, `keyvault/lib/backup.js`; test `tests/secretkey.test.mjs`.

**Interfaces:**
- Produces: `newSecretKey(): string`; `parseSecretKey(text): Uint8Array(16)` (throws "That isn't a KeyVault Secret Key."); `createSyncedVault(password, secretKey, items, revision = 1): {vault, key}`; `openVault(vault, password, secretKey?): {key, items}`; `sealVault(vault, key, items)` keeps `version` and `revision`; `parseSyncedVault(text): vault` (version 2 only, same iteration bounds as `parseVaultFile`); `exportVault(stored, password, secretKey?)` returns a version 1 file.

- [ ] **Step 1: Tests:** `parseSecretKey(k.toLowerCase().replaceAll('-', ''))` equals `parseSecretKey(k)`; a version 2 vault does not open with the right password and no key, or a different key; `sealVault` output keeps `revision`; editing `revision` or `version` in the file makes it unopenable; `parseVaultFile` still rejects version 2; exporting from a version 2 vault gives a version 1 file that opens with the password alone.
- [ ] **Step 2:** Run; expect FAIL (module not found).
- [ ] **Step 3:** Implement. Base32 alphabet `ABCDEFGHIJKLMNOPQRSTUVWXYZ234567` (26 characters). Key: PBKDF2-SHA256 `deriveBits` 256, then HKDF-SHA256 with `salt` = Secret Key bytes, `info` = `"keyvault-v2"`, to AES-GCM 256, extractable. Version 2 authenticated header: `keyvault|2|iterations|salt|revision`.
- [ ] **Step 4:** Run all tests; expect PASS. **Step 5:** Commit.

### Task 2: Three-way merge and guard

**Files:** Create `keyvault/lib/merge3.js`; modify `keyvault/lib/merge.js` (export `contents`); test `tests/merge3.test.mjs`.

**Interfaces:**
- Produces: `mergeThree(base, local, remote, newId?): {items, incomingRemovals: item[], outgoingRemovals: item[]}` (incoming: in `local`, gone from result because GitHub deleted it; outgoing: in `remote`, gone because this PC deleted it); `needsConfirm(removed: number, total: number): boolean`; `keepRemoved(result): item[]`.

- [ ] **Step 1: Tests:** one per row of the spec's table; a kept conflict copy is titled `"<title> (from other PC)"` with a new id; running `mergeThree(base, merged, merged)` returns `merged` with no copies (interrupted upload); card and key-file items unchanged; `needsConfirm`: `(1,1)` true, `(2,20)` false, `(3,20)` false, `(3,8)` true, `(6,100)` true, `(0,0)` false.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement: compare by id using `contents()`; `needsConfirm` = `removed > 0 && (removed === total || (removed >= 3 && (removed > 5 || removed > total / 4)))`. **Step 4:** PASS. **Step 5:** Commit.

### Task 3: GitHub client

**Files:** Create `keyvault/lib/github.js`; test `tests/github.test.mjs`.

**Interfaces:**
- Produces: `parseRepo(text): {owner, repo}`; `createGitHub({owner, repo, token, fetch}): {check(): {expires: string|null}, read(): {text, sha}|null, write(text, sha?): {sha}}`; `class SyncError extends Error { code }` with codes `auth | notfound | public | conflict | offline | limit | server`.

- [ ] **Step 1: Tests** with a fake `fetch`: `parseRepo` accepts `u/r`, `https://github.com/u/r`, `...r.git`; `check` throws `public` when `private: false`; 401 gives `auth`; a rejected fetch gives `offline`; 403 with `x-ratelimit-remaining: 0` gives `limit`; `read` returns `null` on a 404 for `vault.json`; `read` follows `/git/blobs/{sha}` when `content` is empty; `write` maps 409 and 422 to `conflict`; no error message contains the token.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. Base `https://api.github.com`; headers `Authorization: Bearer`, `Accept: application/vnd.github.object+json`, `cache: 'no-store'`. Expiry from response header `github-authentication-token-expiration` (check it exists in Task 8; absent means `null`). **Step 4:** PASS. **Step 5:** Commit.

### Task 4: Sync engine

**Files:** Create `keyvault/lib/syncengine.js`, `keyvault/lib/syncstore.js`; test `tests/syncengine.test.mjs`.

**Interfaces:**
- Consumes: Tasks 1 to 3.
- Produces: `syncOnce({store, remote, key, resolution?}): {state: 'synced'|'unchanged'|'needs-password'|'paused', reason?: 'missing'|'older'|'damaged'|'removals', incoming?: number, outgoing?: number}` where `store` is `{get(name), set(object), remove(name)}` and `resolution` is `'delete'|'keep'`; `connect({store, remote, password, secretKey})`; `replaceRemote({store, remote, key})`; `disconnect({store, password})`; `sealToken(key, token)`, `openToken(key, blob)`.
- Storage names: `vault`, `secretKey`, `sync` (`{owner, repo, lastSynced, expires}`), `syncToken`, `syncBase` (sealed vault), `history` (newest first, at most 5 sealed vaults).

- [ ] **Step 1: Tests** with an in-memory store and fake remote that enforces `sha`: two stores converge after edits on both; a first `connect` with the same login under different ids leaves one; `connect` with a wrong password or key changes nothing; a missing, lower-revision or altered remote gives the matching `paused` reason and changes nothing; a different salt gives `needs-password`; removals pause, then `'delete'` removes on both and `'keep'` restores on both; a local write during sync is not lost; a `conflict` is retried and gives up after 3; history holds at most 5; `disconnect` leaves a version 1 vault and removes the other five names.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. Upload only when items differ from the remote's, with `revision = max(base, remote) + 1`. Write order: upload, then `vault`, then `syncBase`. Before writing `vault`, confirm its `iv` is the one read at the start, else restart. **Step 4:** PASS. **Step 5:** Commit.

### Task 5: Background and network permission

**Files:** Create `keyvault/lib/syncrunner.js`; modify `keyvault/background.js`, `keyvault/manifest.json`; test `tests/syncrunner.test.mjs`.

**Interfaces:**
- Consumes: `syncOnce`, `openToken`, `createGitHub`, `sessionKey`.
- Produces: runtime message `{type: 'sync-now', resolution?}` from extension pages only (reject senders with `sender.tab` whose URL is not the extension's), answering the `syncOnce` result; `chrome.storage.session.syncStatus = {state, reason?, at, error?}`.

- [ ] **Step 1: Tests** (fake `chrome`): no request when `sync` is absent or the vault is locked; two triggers at once run one after the other; `lastActive` is unchanged after a sync; a web page sender is refused.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. Triggers: the session key appearing, `vault` changing (alarm `sync-soon`, 0.5 minutes), alarm `sync` every 5 minutes, `sync-now`. Apply the manifest changes from Global Constraints; version `2.1.0`; description "A local, encrypted vault for your passwords and API keys, with optional sync through your own private GitHub repository." **Step 4:** PASS. **Step 5:** Commit.

### Task 6: Screens

**Files:** Create `keyvault/popup-sync.js`; modify `keyvault/popup.js`, `keyvault/popup.css`, `keyvault/lib/session.js`.

**Interfaces:**
- Consumes: Task 4 functions, Task 5 message and status.
- Produces: `syncSection(context)` and `connectForm(context)`, where `context` passes the existing `form`, `field`, `section`, `toast` and `unlocked` helpers.

- [ ] **Step 1:** Settings → Sync and first-screen **Connect to my synced vault**, as the spec's Screens list. Turn on refuses when `vault.json` exists; connecting over an existing vault says the synced password replaces this one.
- [ ] **Step 2:** Every existing `openVault` and `createVault` call in `popup.js` (unlock, change password, reset card PIN, export) passes the Secret Key or uses `createSyncedVault` when sync is on. Change password follows the spec: sync first, upload, then replace; re-seal the token.
- [ ] **Step 3:** Hide **Restore** while sync is on, with a line saying to disconnect first. Add the status line under the list header, and dialogs for `needs-password` and each `paused` reason.
- [ ] **Step 4:** Run all tests; PASS. **Step 5:** Commit.

### Task 7: Setup guides

**Files:** Create `docs/sync-setup.md`, `AGENTS.md`, `scripts/check-setup.mjs`; modify `README.md`; test `tests/checksetup.test.mjs`.

**Interfaces:**
- Produces: `node scripts/check-setup.mjs [owner/repo]`, printing OK or a fix for: Node 20 or later, manifest present, tests pass, and, if given, the data repository not visible without sign-in. It takes no token or password.

- [ ] **Step 1: Tests:** given a fake `fetch` answering 200 for the repository, the check fails with "That repository is public"; 404 passes.
- [ ] **Step 2:** FAIL. **Step 3:** Write the script and both guides. Copy the spec's "may", "does" and "never" lists and the token page URL into `AGENTS.md` and `docs/sync-setup.md`; put the spec's Limits in the README. **Step 4:** PASS. **Step 5:** Commit.

### Task 8: Two-PC test

**Files:** Create `tests/manual/sync-checklist.md`.

- [ ] **Step 1:** With two temporary browser profiles and `api.github.com` intercepted by the test (DevTools `Fetch` domain on the service worker), turn on in one, connect in the other, then add, edit and delete in both and confirm they match. Expected: no request to any other host.
- [ ] **Step 2:** The owner creates a private test repository and token and follows the checklist with made-up logins on both real PCs, including offline, a password change and disconnect. Confirm the expiry header from Task 3.
- [ ] **Step 3:** A fresh reviewer checks the whole branch for security and data loss; fix what it finds. Commit.
