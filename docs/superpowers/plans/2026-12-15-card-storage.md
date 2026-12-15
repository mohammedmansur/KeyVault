# Card Storage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let KeyVault save payment cards (name on card, number, expiry, CVC) behind a per-card PIN of 4-12 digits that is asked on every use.

**Architecture:** Cards are a third item type (`type: 'card'`) in the existing encrypted vault, so Export/Restore carry them unchanged. Pure logic lives in two new modules (`lib/cards.js`, `lib/pin.js`) and a self-contained injected fill function (`lib/fillcard.js`). The toolbar popup gets card screens and a PIN gate; the page-side script and background are not touched, so websites can never see or request a card.

**Tech Stack:** Plain JavaScript ES modules, Chrome MV3, `node:test` (run with `node --test tests/`). No new dependencies, no new manifest permissions.

**Spec:** `docs/superpowers/specs/2026-12-15-card-storage-design.md`

## Global Constraints

- PIN is digits only, 4 to 12 long (`PIN_MIN = 4`, `PIN_MAX = 12`), chosen per card.
- The PIN is asked every time, with no remembered window, before: Fill, Copy number, Copy CVC, Show, Edit.
- 3 wrong PINs lock the vault (`MAX_WRONG_PINS = 3`); the count survives closing the popup (kept in `chrome.storage.session`) and resets on lock/unlock.
- Forgot PIN: entering the master password lets the user set a new one.
- Card number: 13-19 digits and passes the Luhn check; expiry a real month, stored `MM/YY`; CVC 3-4 digits.
- The PIN is typed only in the popup, never on a web page. Cards are never offered in page dropdowns and never saved from forms.
- Fill only into boxes the user can see; fill only the current page's own boxes (no payment-frame work).
- Copied values clear after 30 seconds (existing `copy()`).
- No `innerHTML`; build DOM with `h()` from `lib/dom.js`. No manifest changes.
- Commit steps run only if the user has asked for commits; otherwise skip them.

## Review Focus

- Number pasted as `4242 4242 4242 4242` or `4242-4242-4242-4242` is stored as digits only and still validates.
- Expiry typed `1/30`, `12/2030` or `1230` is stored as `01/30`, `12/30`, `12/30`; `13/30` and `00/30` are rejected with a clear message.
- A PIN with leading zeros (`0042`) matches only `0042`, never `42` or `042`.
- A decoy box (opacity 0, zero size, or positioned off the page) on the checkout never receives card values.
- A card item never appears in the page-side suggestions for any site.

---

### Task 1: Card rules

**Files:**
- Create: `keyvault/lib/cards.js`
- Test: `tests/cards.test.mjs`

**Interfaces:**
- Produces:
  - `luhnValid(number: string): boolean`
  - `cleanCard(fields: { title, holder, number, expiry, cvc, pin }, existing?: { id }): card` where `card = { id, type: 'card', title, holder, number, expiry, cvc, pin }`; `number` digits only, `expiry` as `MM/YY`; throws `Error` with a plain-language message on the first invalid field; `id` is `existing?.id ?? crypto.randomUUID()`; validates `pin` with `isValidPin` from Task 2. **Do Task 2 before Task 1**: Task 1 imports it.
  - `lastFour(number: string): string`, `maskedNumber(number: string): string` (`'•••• 4242'`), `groupedNumber(number: string): string` (groups of four).

- [ ] **Step 1: Write the failing tests** in `tests/cards.test.mjs`: `luhnValid('4242424242424242')` true and `'4242424242424241'` false; `cleanCard` strips spaces and dashes from `4242 4242 4242 4242`; expiry `1/30`, `12/2030`, `1230` normalise to `01/30`, `12/30`, `12/30`; `13/30` and `00/30` throw; number of 12 or 20 digits throws; CVC `12` and `12345` throw; empty title throws; `maskedNumber('4242424242424242') === '•••• 4242'`; an item `{type:'card', ...}` run through `sealVault`/`openVault` and `exportVault` (`lib/backup.js`) from `tests/backup.test.mjs`'s pattern survives unchanged; `suggestionsFor([card], 'https://example.com')` from `lib/logins.js` returns `[]` (Review Focus: never offered to a page).
- [ ] **Step 2: Run** `node --test tests/cards.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the functions above in `keyvault/lib/cards.js`. Luhn is the standard doubling-every-second-digit-from-the-right check.
- [ ] **Step 4: Run** `node --test tests/`. Expected: all pass, 0 fail.
- [ ] **Step 5: Commit** `git add keyvault/lib/cards.js tests/cards.test.mjs && git commit -m "add card rules"`

### Task 2: PIN rules

**Files:**
- Create: `keyvault/lib/pin.js`
- Test: `tests/pin.test.mjs`

**Interfaces:**
- Produces:
  - `PIN_MIN = 4`, `PIN_MAX = 12`, `MAX_WRONG_PINS = 3`
  - `isValidPin(text: string): boolean` (digits only, 4-12)
  - `pinMatches(card: { pin: string }, entered: string): boolean` (string comparison)
  - `afterPinAttempt(previousWrong: number, correct: boolean): { wrong: number, lock: boolean }` (correct resets `wrong` to 0; the 3rd wrong sets `lock: true`)

- [ ] **Step 1: Write the failing tests**: `isValidPin` true for `'1234'`, `'0042'`, 12 digits; false for `'123'`, 13 digits, `'12a4'`, `''`, `' 1234'`; `pinMatches({pin:'0042'}, '42')` and `'042'` false, `'0042'` true; `afterPinAttempt(0,false)` is `{wrong:1,lock:false}`, `(2,false)` is `{wrong:3,lock:true}`, `(2,true)` is `{wrong:0,lock:false}`.
- [ ] **Step 2: Run** `node --test tests/pin.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** in `keyvault/lib/pin.js`.
- [ ] **Step 4: Run** `node --test tests/`. Expected: all pass.
- [ ] **Step 5: Commit** `git add keyvault/lib/pin.js tests/pin.test.mjs && git commit -m "add PIN rules"`

### Task 3: Fill a card into the page

**Files:**
- Create: `keyvault/lib/fillcard.js`
- Test: `tests/fillcard.test.mjs`

**Interfaces:**
- Produces: `fillCard(card: { holder, number, expiry, cvc }, expectedOrigin: string): 'filled' | 'partial' | 'no-fields' | 'moved'`. Must be fully self-contained (Chrome copies only this function into the page), like `fillLogin` in `lib/fill.js`.

- [ ] **Step 1: Write the failing tests** with minimal stubbed globals (`document.querySelectorAll`, `location`, `getComputedStyle`, `innerWidth`, `HTMLInputElement` with a `value` accessor, `Event`). Fake inputs expose `autocomplete`, `name`, `id`, `placeholder`, `maxLength`, `type`, `getBoundingClientRect()`. Cases: `autocomplete` values `cc-number`, `cc-name`, `cc-exp`, `cc-csc` get filled and the result is `'filled'`; separate `cc-exp-month` / `cc-exp-year` boxes get `12` and `30` (year `2030` when `maxLength` is 4); a single expiry box with `maxLength` 4 gets `1230`; boxes matched only by `name`/`placeholder` hints (`cardnumber`, `cvv`) work; a decoy with opacity `0`, one with zero width, and one with `right <= 0` are left empty (Review Focus); wrong origin returns `'moved'`; no number box returns `'no-fields'`; number found but no CVC returns `'partial'`.
- [ ] **Step 2: Run** `node --test tests/fillcard.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `fillCard` in `keyvault/lib/fillcard.js`. Visible means: width and height at least 1, `right > 0` and `left < innerWidth`, computed `visibility` not `hidden`, and no ancestor (including itself) with computed opacity `0`. Set values the way `fill.js` does (native setter, then `input` and `change` events).
- [ ] **Step 4: Run** `node --test tests/`. Expected: all pass.
- [ ] **Step 5: Commit** `git add keyvault/lib/fillcard.js tests/fillcard.test.mjs && git commit -m "add card fill"`

### Task 4: Add, list and view cards in the popup

**Files:**
- Modify: `keyvault/popup.js`, `keyvault/popup.css` (only if the footer needs it)

**Interfaces:**
- Consumes: `cleanCard`, `maskedNumber`, `lastFour` (Task 1); `PIN_MIN`, `PIN_MAX` (Task 2).
- Produces: `editView(item)` handles `item.type === 'card'`; `detailView(item)` for a card shows Name on card and Expires in plain view, the number as `maskedNumber` and the CVC as `•••`, with Show/Copy buttons present but wired in Task 5 (until then they do nothing visible; do not release values).

- [ ] **Step 1: Update every place that treats "not a login" as "key"**: `subtitle` (cards show `maskedNumber`), the quick-copy icon in `row` (cards get no quick copy), `filter` tabs (add `['card', 'Cards']`), footer (third button `Add card`; shrink padding so three fit in 380px), `detailView` and `editView` (`isLogin` branches).
- [ ] **Step 2: Add the card form** in `editView`: Card name, Name on card, Card number (password-type with Show), Expiry `MM/YY`, CVC (password-type), PIN (password-type, `inputmode="numeric"`, `maxlength` 12, hint "4 to 12 digits. Don't reuse your bank PIN."). Save through `cleanCard(fields, item)`; show its error message with the existing `form()` error line.
- [ ] **Step 3: Verify by hand**: reload the extension at `chrome://extensions`, add a card with a spaced number and expiry `1/30`, confirm the list shows `•••• 4242`, the Cards tab filters, and a bad number or 3-digit PIN shows an error. Expected: all as described; no full number visible anywhere in the list or detail.
- [ ] **Step 4: Commit** `git add keyvault && git commit -m "add card screens"`

### Task 5: PIN gate, fill, copy, lockout, forgot PIN, README

**Files:**
- Modify: `keyvault/popup.js`, `keyvault/lib/session.js` (also remove `'pinWrong'` in `lock()`), `README.md`
- Create: `tests/manual/checkout.html`

**Interfaces:**
- Consumes: `isValidPin`, `pinMatches`, `afterPinAttempt`, `MAX_WRONG_PINS` (Task 2); `fillCard` (Task 3); `copy()`, `lockNow()`, `openVault`, `loadVault`, `editView` (existing / Task 4).
- Produces: `withPin(card, purpose: string, next: () => Promise<void>)` in `popup.js`: shows a PIN screen; on the correct PIN runs `next`; on a wrong PIN shows "Wrong PIN. N tries left" (count stored in `chrome.storage.session` as `pinWrong`); on the 3rd wrong calls `lockNow()`. Includes a **Forgot PIN?** button that asks for the master password (verified with `openVault`) and then opens `editView(card)` without a PIN prompt.

- [ ] **Step 1: Implement `withPin`** and route through it: Show number/CVC, Copy number, Copy CVC, Edit, and Fill on this page (calls `chrome.scripting.executeScript` with `fillCard`, `[card, new URL(tab.url).origin]`, only for `http(s)` tabs; toast text per result: `filled` "Filled.", `partial` "Filled some boxes. Use Copy for the rest.", `no-fields` "No card boxes found. Use the copy buttons.", `moved` "The page changed. Try again."). Copy of CVC and number uses existing `copy()`. Showing a value reveals it only until the screen is left.
- [ ] **Step 2: Add `tests/manual/checkout.html`**: plain card form (`autocomplete` cc-* boxes) plus three decoy boxes (opacity 0, zero size, off-screen left) named like card fields.
- [ ] **Step 3: Verify by hand**: serve with `npx http-server tests/manual -p 8123`, open `http://localhost:8123/checkout.html`, then check: Fill asks for the PIN every time; correct PIN fills the visible boxes and leaves all three decoys empty; Show, Copy and Edit also ask; two wrong PINs then the right one works and resets the count; three wrong PINs lock the vault; Forgot PIN with the master password lets you set a new PIN; Export then Restore on a fresh profile keeps the card. Expected: every item behaves as stated.
- [ ] **Step 4: Update `README.md`**: a "Cards" section (add, PIN every use, 3 wrong locks, fills only the page's own boxes, payment frames use Copy, don't reuse your bank PIN, PIN is a guard not strong protection) and remove nothing else.
- [ ] **Step 5: Run** `node --test tests/`. Expected: all pass.
- [ ] **Step 6: Commit** `git add keyvault tests README.md && git commit -m "require a PIN to use cards"`
