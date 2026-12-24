# KeyVault: a free, open-source password manager for Chrome and Edge

KeyVault is a browser extension that stores your passwords, API keys, key files and payment cards, encrypted on your PC with AES-256. It fills and saves logins, makes authenticator (2FA) codes, imports from 1Password and browser CSV files, and can sync between your PCs through your own private GitHub repository. Nothing is sent anywhere unless you turn on sync.

![KeyVault in the browser toolbar](docs/screenshot.png)

## Features

- **Logins, API keys, key files and payment cards** in one vault, protected by a master password. Cards also need a PIN each time you use them.
- **Fills and saves logins** as you sign in, only on the exact site they belong to.
- **Authenticator (2FA) codes** built in.
- **Passkeys:** create and use them on sites that offer "Sign in with a passkey". They live in your vault and sync like everything else.
- **Import from 1Password or a browser** (CSV), and **encrypted export** you can merge into another vault.
- **Optional sync between PCs** through your own private GitHub repository, with an extra Secret Key that is never uploaded.
- **No dependencies, no build step, no tracking.** With sync off it makes no network connection at all.
- Tested on Chrome and Edge on Windows.

## Install (Chrome or Edge)

You need Chrome or Edge on a PC. There is nothing to build.

1. Get the code: download `keyvault-<version>.zip` from the [latest release](https://github.com/mohammedmansur/KeyVault/releases/latest) and unzip it, or use **Code → Download ZIP** on this page, or run `git clone https://github.com/mohammedmansur/KeyVault`. (A zip from a release already is the extension folder, so in step 5 choose the unzipped folder itself.)
2. Put the `keyvault` folder somewhere permanent, such as Documents. The browser runs the extension from that folder, so don't delete it.
3. Open `chrome://extensions` (in Edge: `edge://extensions`).
4. Turn on **Developer mode**.
5. Click **Load unpacked** and choose the `keyvault` folder.
6. Click the puzzle-piece icon in the toolbar and pin **KeyVault**.

To update later, get the new code and click the reload icon on KeyVault in `chrome://extensions`. Your vault stays.

Optional: check your setup with `node scripts/check-setup.mjs` (needs Node 20 or later).

## Use

- **First time:** create a master password (10+ characters). If you forget it, your data cannot be recovered.
- **Add:** `+ Login` for website accounts, `Add key` for keys, tokens and key files.
- **Save while you sign in:** sign in to any site as usual. A **Save login?** card appears at the top right. If the password changed, it offers to update the saved one.
- **Open a saved site:** open a login and click its website name. It opens in a new tab. Only normal web addresses open, never ones with a name or password in them.
- **Sign in to a saved site:** click the username or password box and pick your account from the dropdown. You can also click KeyVault (or press `Ctrl+Shift+L`) and click **Fill**. Accounts are only offered when the site matches exactly, which protects you from fake look-alike pages.
- **Sites that use the browser's own sign-in box** (a small "Sign in" window with the site's address): KeyVault opens its own window instead. Click the login to send. See [Browser sign-in box](#browser-sign-in-box).
- **Using 1Password or another manager too?** Their dropdowns will overlap with this one. Turn one of them off, including the browser's own "Offer to save passwords" setting.
- **Copy:** the clipboard is cleared 30 seconds later.
- **Lock:** automatic after 5 minutes (changeable), when your screen locks, and when the browser closes.
- **Export:** Settings → Export, confirm your master password, then **Export all credentials**. The file is encrypted and needs that password to open. Do this after adding anything important. Removing the extension erases the vault.
- **Restore:** on a new PC, choose **Restore from an export file** on the first screen.

## Two PCs

- **Merge (keeps both):** export on one PC, then on the other choose **Settings → Merge an export file** and enter the file's master password. New items are added and identical ones skipped. An item that differs is kept twice, the file's version marked **(from file)**, so you can delete the one you don't want.
- **Reset (erases):** Settings → **Reset: erase everything** deletes the whole vault from this PC after you enter your master password and type ERASE. Export first. With sync on, disconnect first.
- **Restore (replaces):** wipes the vault and puts in only what's in the file.
- Merge does not carry deletions across: something you deleted on one PC comes back if the other PC's file still has it.
- Both PCs need the same version of KeyVault.

## Key files

- **Add one:** `Add key` (or edit a key) and choose a file under **Key file**, such as a `.pem`, `.p12`, SSH key or service-account JSON. The limit is 256 KB. You can type a key as well, or leave it empty.
- **Get it back:** open the item and press **Download**. The downloaded copy is **not encrypted**, so delete it when you are done.
- Files are encrypted in the vault and included in the export file.
- Saving a file here does not delete the original from your PC.

## Authenticator (2FA) codes

- **Add one:** edit a login and paste the key into **Authenticator key**. Use the "can't scan the QR code?" setup key from the website, or an `otpauth://` link.
- **Use it:** click the website's code box and choose **Fill authenticator code**, or press **Copy code** in the popup.
- **Check it works** by signing in once with KeyVault's code before you remove it from your old app. Keep the website's recovery codes somewhere safe.
- Keeping the password and the code in one vault is convenient, but anyone who opens the vault has both. For your most important accounts, keep the code in a separate app on your phone.
- QR code scanning and Steam codes aren't supported. Your PC clock must be correct.

## Browser sign-in box

Some sites, often test or admin sites, ask for a username and password in a box that belongs to the browser. No extension can type into that box, so KeyVault answers before it appears.

- **Set it up:** add the login once with **Add login**, using the site's address. KeyVault can't save what you type into the browser's box.
- **Sign in:** open the site and click the login in KeyVault's window. Nothing is sent until you click. If the vault is locked, the window asks for your master password first. While it is locked KeyVault can't tell whether you have a login for the site, so the window opens for any site that uses this box.
- **The browser's own box still appears** when you have no login saved for that exact site, when the site rejects the saved password, or when you press **Use browser's box**.
- It answers only for pages you open, never for pictures or frames inside a page, and never for a network proxy.
- After you sign in, the browser remembers it until you close it.

## Payment cards

- **Add one:** `Add card`, then enter a name for the card, the name on it, the number, expiry (MM/YY), CVC and a PIN of 4 to 12 digits.
- **The PIN is asked every time** you fill, copy, show or edit the card. Three wrong PINs in a row lock the vault until you enter your master password. Forgot a PIN? Choose **Forgot PIN?** and enter your master password to set a new one.
- **Fill:** open the card in KeyVault, enter the PIN, press **Fill on this page**. It fills the card boxes you can see on the page, and only on secure (https) pages. Many checkouts show the card boxes inside the payment company's own frame; KeyVault can't fill those, so use the copy buttons.
- Cards are never offered in dropdowns on websites, and KeyVault never offers to save a card for you. Add cards by hand.
- The PIN keeps someone from using your card while your vault is open. It is not strong protection on its own (the master password is). Don't use your bank card's real PIN.
- Cards are included in the encrypted export file.

## Passkeys

A passkey signs you in to a site without a password. The private key stays in your vault; the site only gets a signature.

- **Create one:** on a site's "create a passkey" screen, a **Save passkey?** card appears at the top right. Press **Save passkey**. To use the browser's own passkey instead, press **Use browser instead**.
- **Sign in:** on a site's "sign in with a passkey" screen, a card lists your passkeys for that site. Click one. Nothing is signed unless you click the card.
- **See or delete:** KeyVault → **Passkeys**. The key itself can't be shown or copied.
- **Two PCs:** passkeys are part of the vault, so sync, the encrypted export and merge carry them.
- **Locked vault:** the card asks you to unlock first, but only for sites where you have a passkey (or when saving a new one). Other sign-ins go straight to the browser.
- **Update both PCs first.** An older KeyVault (before 2.2.0) shows a passkey as an API key, and saving that item there would damage it.
- **Limits:** it can't import or export passkeys to Google, Apple or Microsoft accounts, so passkeys saved there stay there. Sites that demand a hardware security key or a specific device model will refuse it. The passkey suggestion that appears inside a username box ("autofill") is still the browser's. KeyVault doesn't handle passkeys on pages inside frames. Test with [webauthn.io](https://webauthn.io) before you rely on it, and keep a password or recovery code for important accounts.

## Move from 1Password

1. In the 1Password **desktop app**: **File → Export**, pick your account, choose **CSV**.
2. In KeyVault: **Settings → Open in a full tab**, then **Settings → Import passwords**.
3. **Delete the CSV file** and empty the Recycle Bin. It holds your passwords as readable text.

The CSV may not include every item type, so compare before you remove anything from 1Password. Authenticator keys in the export are imported, and KeyVault generates the codes.

## Sync between PCs (optional)

Keep two or more PCs in step through your own private GitHub repository. Your vault is encrypted on your PC before it leaves, with your master password **and** a Secret Key that is never uploaded. Setup: [docs/sync-setup.md](docs/sync-setup.md). AI agents helping with setup must follow [AGENTS.md](AGENTS.md).

- With sync off, KeyVault makes no network connection.
- With sync on, it talks only to `api.github.com`.
- Anyone with your master password and a connected PC has everything. If a PC is lost, delete its token and change your passwords.
- Use a separate token for each PC, so one can be switched off on its own.
- GitHub keeps old versions of the encrypted file. After a password leak, change the stored passwords and delete the data repository.

## How your data is protected

- Encrypted with AES-256-GCM. The key is made from your master password with PBKDF2-SHA256 (600,000 rounds).
- The master password is never saved. While unlocked, the key is held in memory only.
- To show the dropdown and the save card, a small script runs on the websites you visit. It never holds your vault, and a password is only handed to the site it was saved for.
- KeyVault's permission to see web requests on all sites is used only to answer the browser's sign-in box. It does not record or change the sites you visit.
- The extension's own pages can contact `api.github.com` (for sync) and nothing else.
- A password waiting for you to press Save is held in memory for at most 3 minutes.

## Limits

- It can't protect you from malware or a keylogger already on your PC.
- Windows clipboard history (Win+V) may keep copied secrets even after the clipboard is cleared. Turn it off in Settings → System → Clipboard, or use **Fill** instead of Copy.
- It has not had an independent security review. For very high-value secrets, an established manager such as KeePassXC or Bitwarden is the safer choice.
- No phone app.
- Passkeys made in KeyVault work only in KeyVault (see Passkeys above).

## Security

KeyVault is a personal project and has **not been independently reviewed**. Read [SECURITY.md](SECURITY.md) before you trust it with anything important, and keep an encrypted export file somewhere safe.

## Test

```powershell
git clone https://github.com/mohammedmansur/KeyVault
cd KeyVault
node --test tests/*.test.mjs
```

- **Automatic tests:** need Node 20 or later and nothing else (no `npm install`). They cover encryption, import and export, cards, authenticator codes, merging and sync. They use made-up values only.
- **Try it by hand:** load the extension as above, make a vault with a test password and made-up logins, and use [tests/manual/checkout.html](tests/manual/checkout.html) to try card filling. [tests/manual/login-modal.html](tests/manual/login-modal.html) checks filling inside a pop-up sign-in dialog.
- **Try sync by hand:** follow [tests/manual/sync-checklist.md](tests/manual/sync-checklist.md) with a throwaway private repository. Never use your real vault for tests.
- **Setup check:** `node scripts/check-setup.mjs yourname/your-data-repo` also confirms the data repository is not public.

## Development

The extension is the `keyvault` folder: plain JavaScript, no dependencies, no build step. Shared code is in `keyvault/lib`, and every file in `tests` ends in `.test.mjs`. Never commit real credentials. AI agents: read [AGENTS.md](AGENTS.md) first.

## License

[MIT](LICENSE)
