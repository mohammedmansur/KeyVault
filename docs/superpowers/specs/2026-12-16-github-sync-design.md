# GitHub sync: design

Status: waiting for approval. Nothing here is built.

## Intent

The owner uses two PCs. Setting up the second one should take about a minute, after which both show the same credentials and stay that way. The code repository will later be public, so other people must be able to use sync with their own GitHub accounts, without the author holding anything of theirs. Setup must work by hand and with the help of an AI agent.

## Goals

- A second PC is connected with a repository name, a token, a Secret Key and the master password.
- Changes made on either PC reach the other without overwriting or silently losing anything.
- A leaked token or a copy of the data repository cannot be used to guess the master password.
- Without sync turned on, KeyVault behaves as today and makes no network connection.

## Non-goals and anti-goals

- No server of our own, no accounts run by the author, no phone app.
- No sharing between different people.
- **AI agents do not get access to the vault.** An agent helps with installation only.
- It is a failure if sync can erase the vault, or if a forgotten Secret Key can make data unrecoverable while a PC or an export file still exists.

## Approaches considered

| | Trade-off |
|---|---|
| **Private GitHub repository (chosen)** | Free, no server, version history. Needs a token. |
| Firebase account | Email and password sign-in, but the author would run a service and hold other people's data. |
| File in OneDrive or Drive | No network code, but browser file access is unreliable in the background. |

The owner chose GitHub.

## How it works

### Two repositories

The code repository (may be public) and a **data repository** (private, one per person) holding a single file, `vault.json`. Setup refuses a data repository that GitHub does not report as private, and KeyVault stops syncing if it later becomes public.

### Secret Key

Turning sync on creates a random 128-bit Secret Key, shown as `KV1-XXXXX-XXXXX-XXXXX-XXXXX-XXXXXX` (base32). The encryption key becomes HKDF-SHA256 over the PBKDF2 output of the master password, with the Secret Key as HKDF salt. Someone who has `vault.json` but not the Secret Key cannot test password guesses in any useful time.

The Secret Key is stored on each connected PC and shown again in Settings after the master password is entered. It is never uploaded. Export files stay password-only, as today, so they remain the way back if every connected PC and the Secret Key are lost.

### Vault format

Version 1 (today) stays valid. Turning sync on rewrites the local vault as version 2: `{version: 2, iterations, salt, revision, iv, data}`, with every header field authenticated. The local vault and `vault.json` are the same bytes, so there is one format and one key.

### The token

A fine-grained token limited to the data repository, permission **Contents: read and write**. Stored on each PC encrypted with the vault key, so it is readable only while unlocked. It is not part of the synced file.

### Combining changes

Each PC keeps the last version it synced (the **base**, still encrypted). Sync compares each item three ways, by id:

| This PC vs base | GitHub vs base | Result |
|---|---|---|
| unchanged | changed or deleted | take GitHub's |
| changed or deleted | unchanged | take this PC's |
| same change on both | | keep one |
| edited | deleted | keep the edit |
| edited | edited differently | keep both; GitHub's copy is titled "(from other PC)" |

No clocks or deletion markers are needed. The first connection has no base, so it uses the existing merge (`lib/merge.js`): nothing is removed.

### Guards

- **Never read absence as deletion.** A missing, older (lower revision) or damaged `vault.json` pauses sync and says which it is. The only way forward is an explicit **Replace GitHub's copy with this PC's** (master password required), or **Connect again**, which drops the base and combines without removing anything.
- **Mass deletion.** Sync asks before removals, incoming or outgoing, when it would remove every item, or at least 3 items that are more than 5 or more than a quarter of the vault. The answers are **Delete on both** or **Keep them** (they are put back on both), so sync never stays stuck.
- **History.** The vault as it was before each of the last 5 syncs that changed this PC is kept, encrypted. **Bring back** adds what is missing or different from that snapshot and removes nothing, using `lib/merge.js`.
- **Write race.** GitHub rejects an upload based on an old file version. KeyVault downloads, combines and retries, at most 3 times. The local vault is replaced only if it did not change during the sync.

### When it runs

The background worker is the only code that talks to GitHub. It syncs on unlock, a few seconds after any change, every 5 minutes while unlocked, and on **Sync now**. It never syncs while locked. Offline changes are kept and sent later; the popup shows "Synced 2 minutes ago", "Waiting to sync" or the error.

### Master password changes

With sync on, changing the password needs a successful sync first and is complete only once the new `vault.json` is uploaded; if that fails, nothing changes. Offline, the change is refused.

On the other PC, an unopenable file is told apart by its salt. Same salt as the base: the file is damaged or altered (pause, as above). Different salt: the password or Secret Key was changed elsewhere, so KeyVault asks for them. A wrong answer changes nothing. A new password with the same Secret Key combines three ways as usual; a different Secret Key means a rebuilt vault, which is combined without removing anything.

### Restore, disconnect and joining

- **Restore** (which replaces the whole vault) is not offered while sync is on. The person disconnects first. **Add without overwriting** and CSV import stay available.
- **Disconnect this PC** asks for the master password, turns the vault back into a version 1 password-only vault, and deletes the token, Secret Key, base and history.
- **Turn on** is for the first PC. If `vault.json` already exists it refuses and points to **Connect**.
- **Connect** is offered on the first screen and in Settings. On a PC that already has a vault, the two are combined without removing anything, and the synced vault's master password becomes this PC's; the screen says so before continuing.

### Screens

- **Settings → Sync:** turn on or connect; status, **Sync now**, show Secret Key, **Save setup sheet**, replace token, history, disconnect.
- **First screen on a new PC:** **Connect to my synced vault** (repository, token, Secret Key, master password).
- The setup sheet is a text file with the repository and Secret Key. It never contains the token or the password.

### Setup by hand or with an AI agent

`docs/sync-setup.md` is written for people; `AGENTS.md` tells an agent what it may do.

- **The agent may:** clone the code, run the tests, run `scripts/check-setup.mjs`, create the private data repository if a GitHub tool is signed in, open the pre-filled token page and explain each step.
- **The person does:** sign in to GitHub, create and copy the token, load the extension, type the token, Secret Key and master password into KeyVault.
- The agent must never ask for, read, print or store the master password, token, Secret Key or any export file.

Token page: `https://github.com/settings/personal-access-tokens/new?name=KeyVault+sync&contents=write&expires_in=366`. GitHub does not document pre-filling the repository, so the person picks **Only select repositories** there.

### Network permission

The manifest gains `host_permissions: https://api.github.com/*`, and the extension pages' `connect-src` changes from `'none'` to `https://api.github.com`. Nothing else is allowed. The description stops saying "Nothing leaves your computer".

## Limits to state in the README

- Whoever has your master password **and** a connected PC has everything. Disconnecting a lost PC means revoking its token and changing the master password; what it already holds cannot be taken back.
- GitHub keeps old versions of `vault.json`. After a password leak, change the stored passwords themselves and delete the data repository.
- Use a separate token per PC so one can be revoked alone.

## Before the code goes public

Not part of the sync build: scan all files and history for personal details, decide what email shows on commits (changing past commits rewrites history and needs the owner's yes), add a licence and a security note saying the code has had no independent review.

## Left to the builder

Wording, layout within the existing design, retry delays, and how the status is drawn.
