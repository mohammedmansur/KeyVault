# Set up sync between two PCs

Sync keeps KeyVault on your PCs in step through a **private** GitHub repository that only holds your encrypted vault. Sync is optional.

## Install KeyVault (every PC)

1. Clone or download this repository to a folder you will keep.
2. Open `chrome://extensions` (Edge: `edge://extensions`), turn on **Developer mode**, click **Load unpacked** and choose the `keyvault` folder.

## First PC

1. Create a new **private** repository on GitHub, for example `keyvault-data`. Leave it empty. Do not use the repository with the code.
2. [Create a token](https://github.com/settings/personal-access-tokens/new?name=KeyVault+sync&contents=write&expires_in=366). Under **Repository access** choose **Only select repositories** and pick `keyvault-data`. Under permissions, **Contents** must be **Read and write**. Copy the token.
3. In KeyVault: **Settings → Sync between PCs → Turn sync on**. Enter the repository (`yourname/keyvault-data`), the token and your master password.
4. KeyVault shows your **Secret Key**. Click **Save setup sheet**, print it or put it on a USB stick, and delete the copy on your PC.

Use a long master password, such as five random words.

## Second PC

1. Install KeyVault as above.
2. Create a **second token** the same way, so you can switch off one PC without the other.
3. On KeyVault's first screen open **Connect to my synced vault** and enter the repository, the token, the Secret Key and your master password.

That's it. Changes move both ways when you unlock, a few seconds after you save, and every 5 minutes while unlocked.

## If something goes wrong

| What you see | What to do |
|---|---|
| GitHub refused the token | Create a new token, then **Settings → Sync → Replace the GitHub token** |
| Sync needs your new password | You changed it on the other PC. Tap the line and enter the new one |
| Sync is paused | Tap the line. It says why and offers the safe choices |
| Lost or stolen PC | Delete that PC's token on GitHub, change your master password, then change the important passwords themselves |
| Forgot the Secret Key | On a PC that is still connected: **Settings → Sync → Secret Key** |

## Limits

- Anyone with your master password **and** a connected PC has everything.
- GitHub keeps old versions of the encrypted file. After a password leak, change the stored passwords and delete the data repository.
- Export files open with your master password alone and need no Secret Key. They are your way back if both PCs and the Secret Key are lost.
