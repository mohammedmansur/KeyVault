# Sync check on two real PCs

Use a throwaway private repository (for example `keyvault-test`) and made-up logins first. Delete it and its tokens afterwards.

- [ ] PC 1: turn sync on. The repository now has `vault.json`, and nothing in it is readable.
- [ ] PC 2: connect with its own token. The login from PC 1 appears.
- [ ] Add on PC 2, **Sync now** on PC 1: it appears.
- [ ] Delete on PC 1, **Sync now** on PC 2: it disappears.
- [ ] Disconnect PC 2 from the internet, edit an item, reconnect: the edit syncs.
- [ ] Edit the same item on both PCs before syncing: both copies are kept, one marked "(from other PC)".
- [ ] Change the master password on PC 1: PC 2 asks for the new one and carries on.
- [ ] A token expiring within 14 days shows a warning on the list. (Create one with a 7-day expiry. If no warning appears, note it.)
- [ ] Disconnect PC 2: its items stay, and PC 1 still syncs.
