// Injected into the current tab only when you click "Fill".
// It must be self-contained: Chrome copies just this function into the page.

export function fillLogin(username, password, expectedOrigin) {
  // The tab may have navigated since the popup checked it.
  if (location.origin !== expectedOrigin) return 'moved';

  const visible = (el) => el.offsetParent !== null && !el.disabled && !el.readOnly;
  const inputs = [...document.querySelectorAll('input')].filter(visible);
  const passwordBox = inputs.find((el) => el.type === 'password');
  const textBoxes = inputs.filter((el) => ['text', 'email', 'tel'].includes(el.type));
  const looksLikeUser = (el) => /user|email|login|account/i.test(`${el.autocomplete} ${el.name} ${el.id}`);

  let userBox;
  if (passwordBox) {
    const before = textBoxes.filter((el) => el.compareDocumentPosition(passwordBox) & Node.DOCUMENT_POSITION_FOLLOWING);
    userBox = before.filter(looksLikeUser).pop() || before.pop();
  } else {
    // Two-step sign-in pages show the username first.
    userBox = textBoxes.find(looksLikeUser);
  }

  const set = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    el.focus();
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  if (userBox && username) set(userBox, username);
  if (passwordBox && password) set(passwordBox, password);
  if (passwordBox && password) return 'filled';
  return userBox && username ? 'username-only' : 'no-fields';
}
