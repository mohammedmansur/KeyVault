# Save credit cards in KeyVault, behind a per-card PIN

Status: approved by the user on 2026-12-15 (PIN length changed to 4-12 digits at approval).

## Intent
The user wants to keep payment cards in KeyVault (name on card, number, expiry, CVC) and wants every use of a card to require a PIN they chose for that card. The PIN guards against someone using the PC while the vault is unlocked.

## Goals
- A third item type, `card`, stored in the same encrypted vault as logins and keys. Export and Restore carry cards with no extra work.
- Per-card PIN, 4-12 digits (digits only; 4 minimum is the builder's call, flagged to the user), chosen when the card is added.
- The PIN is required every time, with no remembered window, for: Fill, Copy number, Copy CVC, Show, and Edit.
- Fill the card into the current page from the toolbar window.

## Non-goals
- No "Save card?" prompt when buying something. Cards are added by hand.
- No card suggestions in dropdowns on websites. The page-side script must never see or request a card.
- No filling inside cross-origin payment frames (needs a broader permission). Where no boxes are found, the user uses PIN-gated Copy. Revisit later.
- No Android work (parked).
- No importing cards from 1Password CSV.

## Anti-goals
- The PIN is never typed on a web page, where the page's scripts could watch the keys.
- Show must not be a way around the PIN.

## Constraints
- A short PIN has few combinations, so it is not strong on its own. The master password stays the real lock. Tell the user not to reuse their bank card PIN.
- 3 wrong PINs lock the vault (master password needed). The count must survive closing and reopening the popup.
- Fill only into boxes the user can actually see (non-zero size, not transparent, inside the page), so a hidden field cannot harvest the card.
- Existing code treats "not a login" as "key" in several places in the popup (list subtitle, quick copy, detail, edit, filter tabs). Each must handle `card`.

## Approaches considered
1. **Fill and copy from the toolbar window, PIN asked there (chosen).** Smallest, keeps the PIN off web pages, no new permissions.
2. Dropdown on the page like logins. Rejected: pages could provoke it with fake card boxes, and the PIN would be typed where the page can watch.
3. Use the PIN as an encryption key for the card fields. Rejected: a short PIN adds little against someone who already has the vault, and a forgotten PIN would lose the card.

## Decisions
- Fields: Card name (label, needed for the list), Name on card, Card number, Expiry MM/YY, CVC, PIN.
- Validation: number is 13-19 digits and passes the Luhn check; expiry is a real month; CVC is 3-4 digits; PIN is 4-12 digits.
- List shows card name and last four digits only. New "Cards" filter and an "Add card" button.
- Fill handles one box per field and separate month/year boxes.
- Copied values clear after 30 seconds, as today.
- Forgot PIN: entering the master password lets the user set a new one.

## Left to the builder
- Whether the PIN is stored as plain text inside the encrypted vault or as a salted hash (either is acceptable; "forgot PIN" must still work).
- Layout of three Add buttons in the narrow footer.
- Tests for card validation, the PIN check and lockout, and fill; README update.
