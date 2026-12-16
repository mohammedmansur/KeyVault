// How card fields look while you type, the way checkout forms do it.

const digits = (text) => String(text ?? '').replace(/\D/g, '');

// American Express is printed 4-6-5; other cards in groups of four.
export function formatNumber(text) {
  const d = digits(text);
  if (/^3[47]/.test(d)) return [d.slice(0, 4), d.slice(4, 10), d.slice(10, 15)].filter(Boolean).join(' ');
  return d.slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function formatExpiry(text, deleting = false) {
  const value = String(text ?? '').trim();
  const full = value.match(/^(\d{1,2})\s*[/-]\s*(20\d\d)$/); // a pasted 08/2028
  if (full) return `${full[1].padStart(2, '0')}/${full[2].slice(2)}`;
  let d = digits(value);
  // "8" can only be August, and "1/" means January.
  if (/^[2-9]/.test(d) || /^1[3-9]/.test(d) || /^\d[/-]/.test(value)) d = `0${d}`;
  d = d.slice(0, 4);
  if (d.length < 2 || (d.length === 2 && deleting)) return d;
  return `${d.slice(0, 2)}/${d.slice(2)}`;
}

// Reformats a box as you type and keeps the cursor beside the same digit.
export function formatAsYouType(input, format) {
  let before = digits(input.value);
  input.addEventListener('input', (event) => {
    const deleting = (event.inputType || '').startsWith('delete');
    let raw = input.value;
    let caret = input.selectionStart ?? raw.length;
    // Backspace over a space or slash removes the digit in front of it.
    if (event.inputType === 'deleteContentBackward' && digits(raw) === before && caret > 0) {
      const head = raw.slice(0, caret).replace(/\d(\D*)$/, '$1');
      raw = head + raw.slice(caret);
      caret = head.length;
    }
    const atEnd = caret >= raw.length;
    const passed = digits(raw.slice(0, caret)).length;
    const next = format(raw, deleting);
    input.value = next;
    before = digits(next);
    let position = next.length;
    if (!atEnd) {
      position = 0;
      for (let seen = 0; position < next.length && seen < passed; position++) if (/\d/.test(next[position])) seen++;
    }
    input.setSelectionRange(position, position);
  });
  input.value = format(input.value, false);
}
