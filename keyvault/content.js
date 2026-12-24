// Runs on web pages. Shows saved logins under sign-in boxes, and a "Save login?"
// card after you sign in. It holds no vault data; it asks the extension each time.

(() => {
  const seenPasswordBoxes = new WeakSet(); // stays true after "show password"
  let root, dropdown, card, activeField;

  const ask = async (type, data = {}) => {
    try {
      return await chrome.runtime.sendMessage({ ...data, from: 'page', type });
    } catch {
      return null; // the extension was reloaded; this page needs a refresh
    }
  };

  // ---------- finding sign-in boxes ----------

  const isInput = (el) => el instanceof HTMLInputElement;
  const shown = (el) => el.getClientRects().length > 0;
  const editable = (el) => !el.disabled && !el.readOnly;
  const visible = (el) => shown(el) && editable(el);
  const isPassword = (el) => {
    if (el.type === 'password') seenPasswordBoxes.add(el);
    return seenPasswordBoxes.has(el);
  };
  const isTextLike = (el) => ['text', 'email', 'tel'].includes(el.type) && !isPassword(el);
  const looksLikeUser = (el) => /user|email|login|phone|account/i.test(`${el.autocomplete} ${el.name} ${el.id}`);

  // A box asking for the 6-digit authenticator code.
  function isCodeBox(el) {
    if (!isInput(el) || !['text', 'tel', 'number', 'password'].includes(el.type)) return false;
    if (el.autocomplete === 'one-time-code') return true;
    const hints = `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute('aria-label') || ''}`;
    if (/otp|2fa|mfa|one.?time|verification.?code|authenticat|auth.?code/i.test(hints)) return true;
    return /^code$/i.test(el.name || el.id) && (el.inputMode === 'numeric' || el.maxLength === 6);
  }

  // The username and password boxes belonging to the same form as `field`.
  // `user` can be a box the site filled in and locked, so check `editable` before filling it.
  function boxesAround(field) {
    const scope = field?.form || document;
    const all = [...scope.querySelectorAll('input')].filter((el) => shown(el) && !isCodeBox(el));
    const inputs = all.filter(editable);
    const passwords = inputs.filter(isPassword);
    let user;
    if (passwords.length) {
      const before = all.filter((el) => isTextLike(el) && el.compareDocumentPosition(passwords[0]) & Node.DOCUMENT_POSITION_FOLLOWING);
      user = before.filter(looksLikeUser).pop() || before.filter(editable).pop();
    } else {
      user = inputs.find((el) => isTextLike(el) && /username|email/i.test(`${el.autocomplete} ${el.type} ${el.name}`) && looksLikeUser(el));
    }
    return { user, passwords };
  }

  function isSignInBox(el) {
    if (!isInput(el) || !visible(el)) return false;
    if (isCodeBox(el)) return true;
    const { user, passwords } = boxesAround(el);
    return el === user || passwords.includes(el);
  }

  // ---------- our own UI, sealed off from the page ----------

  function ui() {
    if (root?.host.isConnected) return root;
    const host = document.createElement('keyvault-ui');
    host.style.cssText = 'all:initial!important;position:fixed!important;top:0!important;left:0!important;z-index:2147483647!important;display:block!important;opacity:1!important;visibility:visible!important;transform:none!important;pointer-events:auto!important';
    root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      * { box-sizing: border-box; font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
      .box { position: fixed; background: #1c2540; color: #eef1f8; border: 1px solid #3a4770; border-radius: 12px; box-shadow: 0 12px 32px rgba(6,10,22,.5); font-size: 14px; line-height: 1.4; text-align: left; }
      button { font-size: 14px; color: inherit; background: #26314f; border: 1px solid #3a4770; border-radius: 8px; padding: 7px 13px; cursor: pointer; }
      button:hover { border-color: #edbd5c; }
      button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid #edbd5c; outline-offset: 1px; }
      .menu { padding: 5px; max-height: 240px; overflow: auto; }
      .item { display: flex; gap: 11px; align-items: center; width: 100%; text-align: left; background: transparent; border-color: transparent; padding: 8px; }
      .item:hover { background: #26314f; border-color: transparent; }
      .badge { flex: none; width: 34px; height: 34px; border-radius: 50%; background: #e3ad45; color: #2a1d02; display: grid; place-items: center; font-weight: 700; text-transform: uppercase; }
      .name { display: block; font-weight: 600; overflow-wrap: anywhere; }
      .sub { display: block; color: #a3aecb; font-size: 12.5px; overflow-wrap: anywhere; }
      .card { top: 16px; right: 16px; width: 348px; max-width: calc(100vw - 32px); padding: 16px; border-top: 3px solid #e3ad45; }
      .head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; font-size: 16px; font-weight: 650; }
      .close { background: transparent; border: 0; font-size: 20px; line-height: 1; padding: 2px 7px; color: #a3aecb; }
      .tabs { display: flex; gap: 3px; background: #131a2c; border-radius: 9px; padding: 3px; margin-bottom: 12px; }
      .tabs button { flex: 1; border: 0; background: transparent; padding: 5px; }
      .tabs button[aria-pressed="true"] { background: #3a4770; font-weight: 600; }
      .entry { display: flex; gap: 11px; align-items: center; background: #131a2c; border-radius: 10px; padding: 11px; margin-bottom: 14px; }
      .entry > div { flex: 1; min-width: 0; }
      input, select { width: 100%; font-size: 14px; color: inherit; background: #1c2540; border: 1px solid #3a4770; border-radius: 7px; padding: 6px 8px; margin-bottom: 3px; }
      .foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
      button { white-space: nowrap; }
      .foot > span { display: flex; align-items: center; gap: 8px; }
      .quiet { background: transparent; border-color: transparent; color: #9aa6c8; font-size: 13px; padding: 7px 4px; }
      .quiet:hover { color: #edbd5c; border-color: transparent; }
      .primary { background: #e3ad45; border-color: #e3ad45; color: #2a1d02; font-weight: 650; padding: 8px 16px; }
      .note { color: #a3aecb; font-size: 12.5px; margin: 0 0 12px; }
    `;
    root.append(style);
    document.documentElement.append(host);
    return root;
  }

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter(Boolean));
    return node;
  }

  // Ignores clicks faked by the page's own scripts. Mouse clicks arrive through
  // `keepFromPage` below; this listener is for the keyboard.
  const clickActions = new WeakMap();
  const button = (props, onClick, ...children) => {
    const node = el('button', { type: 'button', ...props }, ...children);
    clickActions.set(node, onClick);
    node.addEventListener('click', (e) => { if (e.isTrusted) onClick(); });
    return node;
  };

  // Many sites close their sign-in dialog on any press outside it, and our menu counts as
  // outside. So the page never gets to see mouse events on our UI. Stopping them this early
  // also keeps them from our own buttons, so the button under the pointer is found by position.
  let pressedButton = null;
  function keepFromPage(e) {
    if (!ours(e)) return;
    if (e.type === 'click' && e.detail === 0) return; // made by the keyboard, not the mouse
    e.stopImmediatePropagation();
    if (!e.isTrusted) return;
    const under = root.elementFromPoint(e.clientX, e.clientY);
    if (e.type === 'mousedown') {
      pressedButton = e.button === 0 ? under?.closest('button') : null;
      // Keeps the cursor in the page's box while you click.
      if (dropdown?.contains(under)) e.preventDefault();
    }
    if (e.type === 'click') {
      const node = under?.closest('button');
      if (node && node === pressedButton && !node.disabled) clickActions.get(node)?.();
      pressedButton = null;
    }
  }
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click']) {
    addEventListener(type, keepFromPage, { capture: true, passive: type.startsWith('touch') });
  }

  const badge = (text) => el('span', { className: 'badge', textContent: (text || '?').slice(0, 1) });
  const label = (name, sub) => el('span', {}, el('span', { className: 'name', textContent: name }), el('span', { className: 'sub', textContent: sub }));

  // ---------- dropdown under the sign-in box ----------

  function closeDropdown() {
    dropdown?.remove();
    dropdown = null;
    activeField = null;
  }

  function placeDropdown() {
    if (!dropdown || !activeField?.isConnected) return closeDropdown();
    const r = activeField.getBoundingClientRect();
    const width = Math.max(r.width, 260);
    dropdown.style.width = `${width}px`;
    dropdown.style.left = `${Math.max(8, Math.min(r.left, innerWidth - width - 8))}px`;
    dropdown.style.top = `${r.bottom + 4}px`;
  }

  async function openDropdown(field) {
    if (activeField === field && dropdown) return;
    closeDropdown();
    activeField = field;
    const forCode = isCodeBox(field);
    const answer = await ask('suggest');
    if (activeField !== field || dropdown || !answer) return;
    const accounts = (answer.items || []).filter((i) => !forCode || i.code);
    if (!answer.locked && !accounts.length) return;

    const menu = el('div', { className: 'box menu' });
    if (answer.locked) {
      menu.append(button({ className: 'item' }, async () => {
        const opened = await ask('unlock');
        if (opened) closeDropdown();
        else menu.replaceChildren(el('p', { className: 'note', textContent: 'Click the KeyVault icon in your toolbar to unlock, then click this box again.' }));
      }, badge('kv'), label('KeyVault is locked', 'Click to unlock')));
    } else {
      for (const item of accounts) {
        const sub = item.username || 'No username';
        menu.append(button({ className: 'item' }, () => (forCode ? chooseCode(item.id, field) : choose(item.id, field)),
          badge(item.title), label(item.title, forCode ? `Fill authenticator code · ${sub}` : sub)));
      }
    }
    dropdown = menu;
    ui().append(menu);
    placeDropdown();
  }

  function setValue(box, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(box, value);
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function choose(id, field) {
    const login = await ask('credentials', { id });
    const { user, passwords } = boxesAround(field);
    closeDropdown();
    if (!login) return;
    if (user && editable(user) && login.username) setValue(user, login.username);
    if (passwords[0]) setValue(passwords[0], login.password);
  }

  async function chooseCode(id, field) {
    const answer = await ask('code', { id });
    closeDropdown();
    if (!answer?.code) return;
    // Some sites use one small box per digit.
    let boxes = [field];
    if (field.maxLength === 1) {
      for (let parent = field.parentElement; parent; parent = parent.parentElement) {
        const found = [...parent.querySelectorAll('input')].filter((el) => el.maxLength === 1 && visible(el));
        if (found.length >= answer.code.length) { boxes = found; break; }
      }
    }
    if (boxes.length === 1) setValue(field, answer.code);
    else [...answer.code].forEach((digit, i) => setValue(boxes[i], digit));
  }

  // ---------- "Save login?" card ----------

  function closeCard() {
    card?.remove();
    card = null;
  }

  function showCard(info, message) {
    closeCard();
    const close = button({ className: 'close', textContent: '×', ariaLabel: 'Close' }, () => { ask('dismiss'); closeCard(); });
    const head = el('div', { className: 'head' }, el('span', { textContent: info.locked ? 'Save login?' : info.mode === 'update' ? 'Update login?' : 'Save login?' }), close);
    const note = message && el('p', { className: 'note', textContent: message });
    const box = el('div', { className: 'box card', role: 'dialog', ariaLabel: 'Save login' }, head);

    if (info.locked) {
      box.append(
        el('div', { className: 'entry' }, badge(info.host), label(info.host, info.username)),
        el('p', { className: 'note', textContent: message || 'KeyVault is locked. Unlock it to save this login.' }),
        el('div', { className: 'foot' }, el('span'), button({ className: 'primary', textContent: 'Unlock' }, async () => {
          if (!(await ask('unlock'))) showCard(info, 'Click the KeyVault icon in your toolbar and unlock. This card will update.');
        })),
      );
    } else {
      let mode = info.mode;
      const name = el('input', { value: info.host, ariaLabel: 'Name' });
      const target = el('select', { ariaLabel: 'Login to update' },
        ...info.candidates.map((c) => el('option', { value: c.id, textContent: `${c.title} (${c.username || 'no username'})` })));
      if (info.targetId) target.value = info.targetId;
      const detail = el('div');
      const entry = el('div', { className: 'entry' }, badge(info.host), detail);
      const newTab = button({ textContent: 'New Item' }, () => { mode = 'new'; render(); });
      const updateTab = button({ textContent: 'Update Existing' }, () => { mode = 'update'; render(); });
      const submit = button({ className: 'primary' }, async () => {
        const result = await ask('save', { mode, targetId: target.value, title: name.value });
        if (result?.saved) {
          box.replaceChildren(el('div', { className: 'head' }, el('span', { textContent: 'Saved to KeyVault ✓' })));
          setTimeout(() => { if (card === box) closeCard(); }, 2000);
        } else if (result?.locked) {
          showCard({ ...info, locked: true });
        } else {
          showCard(info, result?.error || 'Could not save. Refresh the page and sign in again.');
        }
      });
      const render = () => {
        newTab.ariaPressed = String(mode === 'new');
        updateTab.ariaPressed = String(mode === 'update');
        submit.textContent = mode === 'new' ? 'Save' : 'Update';
        detail.replaceChildren(
          mode === 'new' ? name : target,
          el('span', { className: 'sub', textContent: info.username || 'No username' }),
        );
      };
      render();
      if (info.candidates.length) box.append(el('div', { className: 'tabs' }, newTab, updateTab));
      box.append(entry, ...(note ? [note] : []), el('div', { className: 'foot' }, el('span', { className: 'sub', textContent: 'KeyVault' }), submit));
    }
    card = box;
    ui().append(box);
    stackCards();
  }

  // ---------- passkeys ----------
  // The page's own script (passkey-page.js) sends requests here. Every one needs a
  // real click on a card below; the page cannot click it for the person.

  const CLICK_DELAY_MS = 400; // a card must have been in view this long before a click counts
  let keyCard, keyRequest, keyShownAt = 0;
  const toPage = (id, message) => postMessage({ keyvault: 'passkey-reply', id, ...message }, location.origin);

  function closeKeyCard() {
    keyCard?.remove();
    keyCard = null;
  }

  // Answers the page, once, and takes the card down. Only for the request it was built for.
  function endKeyRequest(request, reply) {
    if (keyRequest !== request) return;
    keyRequest = null;
    closeKeyCard();
    toPage(request.id, { reply });
  }

  // A page can restyle elements it can see. Clicks only count while the card is really
  // visible, has been on screen a moment, and the request is still the one it was made for.
  function genuine(request) {
    if (keyRequest !== request || Date.now() - keyShownAt < CLICK_DELAY_MS || !root?.host.isConnected) return false;
    const style = getComputedStyle(root.host);
    return style.opacity === '1' && style.visibility === 'visible' && style.display !== 'none'
      && style.pointerEvents !== 'none' && style.transform === 'none';
  }

  // Cards for a password and a passkey can be up together; one goes under the other.
  function stackCards() {
    if (keyCard && card) {
      keyCard.style.top = '16px';
      card.style.top = `${keyCard.offsetHeight + 32}px`;
    }
  }

  function showKeyCard(request, heading, children, { closable = true } = {}) {
    closeKeyCard();
    const close = button({ className: 'close', textContent: '×', ariaLabel: 'Cancel' }, () => endKeyRequest(request, { error: 'NotAllowedError' }));
    const box = el('div', { className: 'box card', role: 'dialog', ariaLabel: heading },
      el('div', { className: 'head' }, el('span', { textContent: heading }), closable && close), ...children);
    keyCard = box;
    keyShownAt = Date.now();
    ui().append(box);
    stackCards();
    return box;
  }

  const useBrowser = (request) => button({ className: 'quiet', textContent: 'Use browser instead' }, () => {
    if (!request.busy) endKeyRequest(request, { native: true, why: 'you pressed Use browser instead' });
  });

  function lockedKeyCard(request, heading, retry, message) {
    const note = el('p', { className: 'note', textContent: message || 'KeyVault is locked. Unlock it, then continue.' });
    showKeyCard(request, heading, [
      note,
      el('div', { className: 'foot' }, useBrowser(request), el('span', {},
        button({ textContent: 'Unlock' }, async () => {
          if (!(await ask('unlock'))) note.textContent = 'Click the KeyVault icon in your toolbar and unlock, then press Continue.';
        }),
        button({ className: 'primary', textContent: 'Continue' }, () => retry(true)))),
    ]);
  }

  function saveKeyCard(request, data, found, retry) {
    const heading = 'Save passkey?';
    const user = data.user.name || data.user.displayName || 'No username';
    const save = button({ className: 'primary', textContent: 'Save passkey' }, async () => {
      if (!genuine(request) || request.busy) return;
      request.busy = true;
      save.disabled = true;
      const answer = await ask('passkey-create', data);
      request.busy = false;
      if (answer?.locked) return lockedKeyCard(request, heading, retry);
      if (answer?.exists) return endKeyRequest(request, { error: 'InvalidStateError' });
      if (!answer?.result) return endKeyRequest(request, { native: true, why: answer?.failed ? 'KeyVault could not make the passkey: ' + answer.failed : 'KeyVault background did not answer when saving' });
      endKeyRequest(request, { result: answer.result });
      const done = showKeyCard(request, 'Passkey saved to KeyVault ✓', [], { closable: false });
      setTimeout(() => { if (keyCard === done) closeKeyCard(); }, 2000);
    });
    showKeyCard(request, heading, [
      el('div', { className: 'entry' }, badge(data.rpId), label(data.rpId, user)),
      el('p', { className: 'note', textContent: found.replaces ? 'This replaces the passkey KeyVault already has for this account.' : 'Next time, sign in here with one click. No password needed.' }),
      el('div', { className: 'foot' }, useBrowser(request), save),
    ]);
  }

  function chooseKeyCard(request, data, items, retry) {
    const heading = 'Sign in with a passkey';
    const list = el('div', { className: 'menu' });
    for (const item of items) {
      const made = item.created ? `Made ${new Date(item.created).toLocaleDateString()}` : item.title;
      list.append(button({ className: 'item' }, async () => {
        if (!genuine(request) || request.busy) return;
        request.busy = true;
        const answer = await ask('passkey-sign', { id: item.id, challenge: data.challenge });
        request.busy = false;
        if (answer?.locked) return lockedKeyCard(request, heading, retry);
        endKeyRequest(request, answer?.result ? { result: answer.result } : { native: true, why: 'KeyVault could not sign' });
      }, badge(item.title), label(item.username || item.displayName || 'No username', `${item.title}, ${made}`)));
    }
    showKeyCard(request, heading, [list, el('div', { className: 'foot' }, useBrowser(request), el('span', { className: 'sub', textContent: 'KeyVault' }))]);
  }

  async function handlePasskey({ id, op, data }) {
    if (op === 'cancel') {
      if (keyRequest?.id === id && !keyRequest.busy) { keyRequest = null; closeKeyCard(); }
      return;
    }
    if (!['create', 'get'].includes(op) || typeof data?.rpId !== 'string' || typeof data?.challenge !== 'string') return;
    if (op === 'create' && typeof data.user?.id !== 'string') return;
    toPage(id, { ack: true });
    // Never take over from a request that is being signed right now.
    if (keyRequest?.busy) return toPage(id, { reply: { native: true, why: 'another passkey request was still being answered' } });
    if (keyRequest) endKeyRequest(keyRequest, { error: 'NotAllowedError' });
    const mine = (keyRequest = { id, busy: false });
    const step = async (again) => {
      const found = await ask('passkey-find', {
        rpId: data.rpId, allow: op === 'get' ? data.allow : [], create: op === 'create', userId: op === 'create' ? data.user.id : '',
      });
      if (keyRequest !== mine) return;
      if (!found || found.error || found.novault) return endKeyRequest(mine, { native: true, why: !found ? 'KeyVault background did not answer' : found.error ? 'site address not allowed (' + found.error + ')' : 'no vault has been created yet' });
      if (found.locked) {
        return lockedKeyCard(mine, op === 'get' ? 'Sign in with a passkey' : 'Save passkey?', step,
          again && 'Still locked. Click the KeyVault icon in your toolbar and unlock first.');
      }
      if (op === 'create') return saveKeyCard(mine, data, found, step);
      if (!found.items.length) return endKeyRequest(mine, { native: true, why: 'no KeyVault passkey for this site' });
      chooseKeyCard(mine, data, found.items, step);
    };
    mine.retry = step;
    step();
  }

  addEventListener('message', (event) => {
    if (event.source === window && event.data?.keyvault === 'passkey') handlePasskey(event.data);
  });
  // Tell the page script it can send requests now (a site may have asked before this loaded).
  postMessage({ keyvault: 'passkey-ready' }, location.origin);

  // ---------- noticing a sign-in ----------

  let lastSent = '';

  async function capture(field) {
    const { user, passwords } = boxesAround(field);
    const filled = passwords.map((p) => p.value).filter(Boolean);
    if (!filled.length) {
      if (!passwords.length && user?.value) ask('username', { username: user.value });
      return;
    }
    // On "change password" forms the new password is the one typed twice, else the last.
    const password = filled.find((v, i) => filled.indexOf(v) !== i) || filled.at(-1);
    const username = user?.value.trim() || '';
    const signature = JSON.stringify([username, password]);
    if (signature === lastSent) return;
    lastSent = signature;
    setTimeout(() => (lastSent = ''), 2000);
    const info = await ask('captured', { username, password });
    if (info && !info.error) showCard(info);
  }

  const ours = (e) => root && e.composedPath().includes(root.host);

  document.addEventListener('submit', (e) => {
    const field = e.target.querySelector?.('input');
    if (field) capture(field);
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted || ours(e)) return;
    if (e.key === 'Escape') closeDropdown();
    if (e.key === 'Enter' && isInput(e.target)) {
      capture(e.target);
      closeDropdown();
    }
  }, true);

  document.addEventListener('click', (e) => {
    if (!e.isTrusted || ours(e)) return;
    const target = e.composedPath()[0];
    if (!(target instanceof Element)) return;
    const pressed = target.closest('button, input[type=submit], [role=button]');
    if (pressed && (pressed.type === 'submit' || /sign|log ?in|continue|next|submit|register|create|save|change|update/i.test(pressed.textContent || pressed.value || ''))) {
      const scope = pressed.closest('form') || document;
      const field = scope.querySelector('input[type=password]') || scope.querySelector('input');
      if (field) capture(field);
    } else if (isSignInBox(target)) {
      openDropdown(target);
    }
  }, true);

  document.addEventListener('focusin', (e) => {
    if (ours(e)) return;
    if (isSignInBox(e.target)) openDropdown(e.target);
    else closeDropdown();
  }, true);

  document.addEventListener('pointerdown', (e) => {
    if (!ours(e) && e.target !== activeField) closeDropdown();
  }, true);

  document.addEventListener('input', (e) => {
    if (e.isTrusted && !ours(e)) closeDropdown();
  }, true);

  addEventListener('scroll', placeDropdown, true);
  addEventListener('resize', placeDropdown);

  // Refresh after unlocking in the toolbar popup.
  async function checkPending() {
    const info = await ask('pending');
    if (info && !info.error) showCard(info);
  }
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'unlocked') { checkPending(); keyRequest?.retry?.(); }
  });
  addEventListener('focus', () => { if (card) checkPending(); });

  checkPending(); // a sign-in may have just loaded this page
  if (isSignInBox(document.activeElement)) openDropdown(document.activeElement);
})();
