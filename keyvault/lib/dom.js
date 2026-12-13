// Small DOM helpers. Nothing uses innerHTML, so saved text can never run as code.

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value);
    else if (name in el) el[name] = value;
    else el.setAttribute(name, value);
  }
  el.append(...children.filter(Boolean));
  return el;
}

function svg(tag, attributes, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  el.append(...children);
  return el;
}

const ICONS = {
  back: 'M15 5l-7 7 7 7',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  copy: 'M9 9h10v11H9zM15 9V4H5v11h4',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 100 6 3 3 0 000-6z',
};

export function icon(name) {
  return svg('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    svg('path', { d: ICONS[name] }));
}

// The KeyVault mark: a combination dial.
export function dial(size) {
  const ticks = Array.from({ length: 40 }, (_, i) =>
    svg('line', { x1: 50, y1: 4, x2: 50, y2: i % 5 ? 9 : 13, transform: `rotate(${i * 9} 50 50)` }));
  return svg('svg', { viewBox: '0 0 100 100', width: size, height: size, class: 'dial', 'aria-hidden': 'true' },
    svg('g', { class: 'ticks' }, ...ticks),
    svg('circle', { cx: 50, cy: 50, r: 30, class: 'knob' }),
    svg('path', { d: 'M50 38a8 8 0 014 15l3 12h-14l3-12a8 8 0 014-15z', class: 'keyway' }));
}

// Countdown ring for authenticator codes; --left runs from 1 to 0.
export function ring() {
  return svg('svg', { viewBox: '0 0 20 20', width: 20, height: 20, class: 'ring', 'aria-hidden': 'true' },
    svg('circle', { cx: 10, cy: 10, r: 8 }),
    svg('circle', { cx: 10, cy: 10, r: 8, pathLength: 1 }));
}

export function monogram(title) {
  const hue = [...title].reduce((sum, c) => (sum * 31 + c.codePointAt(0)) % 360, 7);
  const el = h('span', { className: 'monogram', textContent: [...title.trim()].slice(0, 1).join('').toUpperCase() || '?', 'aria-hidden': 'true' });
  el.style.setProperty('--hue', hue);
  return el;
}
