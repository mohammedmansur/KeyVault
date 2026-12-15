// Injected into the current tab only when you pick a card and enter its PIN.
// It must be self-contained: Chrome copies just this function into the page.
// It only fills boxes a person could see, so a hidden decoy box gets nothing.

export function fillCard(card, expectedOrigin) {
  // The tab may have navigated since the popup checked it.
  if (location.origin !== expectedOrigin) return 'moved';

  const visible = (el) => {
    if (el.disabled || el.readOnly || ['checkbox', 'radio', 'button', 'submit', 'hidden', 'file', 'image', 'reset'].includes(el.type)) return false;
    const r = el.getBoundingClientRect();
    // Too small to see, or pushed off the left, right or top edge of the page. A box merely
    // scrolled out of view is fine: its bottom is still below the top of the page.
    if (r.width < 8 || r.height < 8 || r.right <= 0 || r.left >= innerWidth || r.bottom + scrollY <= 0) return false;
    if (getComputedStyle(el).visibility === 'hidden') return false;
    for (let node = el; node; node = node.parentElement) {
      if (Number(getComputedStyle(node).opacity) === 0) return false;
    }
    return true;
  };

  const kindOf = (el) => {
    const token = String(el.autocomplete || '').split(/\s+/).find((t) => t.startsWith('cc-'));
    const byToken = { 'cc-number': 'number', 'cc-name': 'holder', 'cc-exp': 'expiry', 'cc-exp-month': 'month', 'cc-exp-year': 'year', 'cc-csc': 'cvc' }[token];
    if (byToken) return byToken;
    const hints = `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute('aria-label') || ''}`.toLowerCase();
    if (/mm\s*\/?\s*yy/.test(hints)) return 'expiry';
    if (/exp\w*[\s_.-]*month|cc[\s_.-]*month/.test(hints)) return 'month';
    if (/exp\w*[\s_.-]*year|cc[\s_.-]*year/.test(hints)) return 'year';
    if (/card[\s_.-]*(number|num|no)\b|cc[\s_.-]*num|ccnumber|cardnumber/.test(hints)) return 'number';
    if (/cvc|cvv|csc|security[\s_.-]*code/.test(hints)) return 'cvc';
    if (/card[\s_.-]*holder|name[\s_.-]*on[\s_.-]*card|cc[\s_.-]*name/.test(hints)) return 'holder';
    if (/exp|valid[\s_.-]*(thru|until)|mm\s*\/?\s*yy/.test(hints)) return 'expiry';
    return null;
  };

  const boxes = {};
  for (const el of document.querySelectorAll('input')) {
    if (!visible(el)) continue;
    const kind = kindOf(el);
    if (kind && !boxes[kind]) boxes[kind] = el;
  }

  const set = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    el.focus();
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  if (!boxes.number) return 'no-fields';
  const [month, year] = card.expiry.split('/');
  set(boxes.number, card.number);
  if (boxes.holder && card.holder) set(boxes.holder, card.holder);
  if (boxes.cvc) set(boxes.cvc, card.cvc);
  if (boxes.month) set(boxes.month, month);
  if (boxes.year) set(boxes.year, boxes.year.maxLength === 4 ? `20${year}` : year);
  if (boxes.expiry) set(boxes.expiry, boxes.expiry.maxLength === 4 ? `${month}${year}` : card.expiry);

  const expiryDone = boxes.expiry || (boxes.month && boxes.year);
  return boxes.cvc && expiryDone ? 'filled' : 'partial';
}
