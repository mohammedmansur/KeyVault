# KeyVault

A password and API key vault that lives in your browser. Everything is encrypted on your PC. Nothing is sent anywhere.

## Install (Chrome or Edge)

1. Put the `keyvault` folder somewhere permanent, such as Documents. The browser runs the extension from that folder, so don't delete it.
2. Open `chrome://extensions` (in Edge: `edge://extensions`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and choose the `keyvault` folder.
5. Click the puzzle-piece icon in the toolbar and pin **KeyVault**.

## Use

- **First time:** create a master password (10+ characters). If you forget it, your data cannot be recovered.
- **Add:** `+ Login` for website accounts, `+ API key` for keys and tokens.
- **Save while you sign in:** sign in to any site as usual. A **Save login?** card appears at the top right. If the password changed, it offers to update the saved one.
- **Sign in to a saved site:** click the username or password box and pick your account from the dropdown. You can also click KeyVault (or press `Ctrl+Shift+L`) and click **Fill**. Accounts are only offered when the site matches exactly, which protects you from fake look-alike pages.
- **Using 1Password or another manager too?** Their dropdowns will overlap with this one. Turn one of them off, including the browser's own "Offer to save passwords" setting.
- **Copy:** the clipboard is cleared 30 seconds later.
- **Lock:** automatic after 5 minutes (changeable), when your screen locks, and when the browser closes.
- **Export:** Settings → Export, confirm your master password, then **Export all credentials**. The file is encrypted and needs that password to open. Do this after adding anything important. Removing the extension erases the vault.
- **Restore:** on a new PC, choose **Restore from an export file** on the first screen.

## Authenticator (2FA) codes

- **Add one:** edit a login and paste the key into **Authenticator key**. Use the "can't scan the QR code?" setup key from the website, or an `otpauth://` link.
- **Use it:** click the website's code box and choose **Fill authenticator code**, or press **Copy code** in the popup.
- **Check it works** by signing in once with KeyVault's code before you remove it from your old app. Keep the website's recovery codes somewhere safe.
- Keeping the password and the code in one vault is convenient, but anyone who opens the vault has both. For your most important accounts, keep the code in a separate app on your phone.
- QR code scanning and Steam codes aren't supported. Your PC clock must be correct.

## Move from 1Password

1. In the 1Password **desktop app**: **File → Export**, pick your account, choose **CSV**.
2. In KeyVault: **Settings → Open in a full tab**, then **Settings → Import passwords**.
3. **Delete the CSV file** and empty the Recycle Bin. It holds your passwords as readable text.

The CSV may not include every item type, so compare before you remove anything from 1Password. Authenticator keys in the export are imported, and KeyVault generates the codes.

## How your data is protected

- Encrypted with AES-256-GCM. The key is made from your master password with PBKDF2-SHA256 (600,000 rounds).
- The master password is never saved. While unlocked, the key is held in memory only.
- To show the dropdown and the save card, a small script runs on the websites you visit. It never holds your vault, and a password is only handed to the site it was saved for.
- The extension's own pages are blocked from making network requests.
- A password waiting for you to press Save is held in memory for at most 3 minutes.

## Limits

- It can't protect you from malware or a keylogger already on your PC.
- Windows clipboard history (Win+V) may keep copied secrets even after the clipboard is cleared. Turn it off in Settings → System → Clipboard, or use **Fill** instead of Copy.
- It has not had an independent security review. For very high-value secrets, an established manager such as KeePassXC or Bitwarden is the safer choice.
- No phone app or sync between computers. Use the backup file to move your vault.
