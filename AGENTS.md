# Instructions for AI agents

KeyVault is a password manager. An agent may help a person **install** it and set up sync. An agent must **never** have access to what is in the vault.

## Never

- Never ask for, read, print, store or type the master password, a GitHub token or the Secret Key.
- Never open, read or move an export file, setup sheet or CSV of passwords.
- Never read the browser's extension storage, take screenshots of KeyVault while it is unlocked, or read the clipboard after a copy.
- Never put any of these in a file, commit, log or message.

If the person pastes one of these into the chat, tell them to replace it (new token, or new password) and not to do it again.

## You may

- Clone the repository and run `node scripts/check-setup.mjs` (add `owner/repo` to check that the data repository is not public).
- Create the private data repository, if a GitHub tool is already signed in: `gh repo create keyvault-data --private`.
- Open the token page for the person:
  `https://github.com/settings/personal-access-tokens/new?name=KeyVault+sync&contents=write&expires_in=366`
- Explain each step in `docs/sync-setup.md`.

## The person does

Signs in to GitHub, creates and copies the token, loads the extension, and types the token, Secret Key and master password into KeyVault.

## Working on the code

Run `node --test tests/*.test.mjs`. No dependencies and no build step. Never commit real credentials; tests use made-up values.
