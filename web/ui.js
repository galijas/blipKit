// Small helpers shared by all tools.

// el('p', { class: 'hint' }, 'text', otherElement)
// Text is always added as text, never as HTML, so results cannot inject code.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, '');
    else if (value !== false && value != null) node.setAttribute(key, value);
  }
  node.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return node;
}

// Label and value list. Rows without a value are left out.
export const values = (rows) => el('dl', { class: 'values' },
  rows.filter(([, value]) => value != null).map(([label, value]) => [el('dt', {}, label), el('dd', {}, value)]));

// columns: [{ name, num, text }], rows: arrays of cell contents.
export function table(columns, rows) {
  const cls = (c) => [c.num && 'num', c.text && 'text'].filter(Boolean).join(' ') || null;
  return el('div', { class: 'scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, columns.map((c) => el('th', { class: cls(c), scope: 'col' }, c.name)))),
    el('tbody', {}, rows.map((r) => el('tr', {}, r.map((cell, i) => el('td', { class: cls(columns[i]) }, cell)))))));
}

export function copyButton(text, label = 'Copy') {
  const button = el('button', { type: 'button', class: 'small', onclick: async () => {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Copying is blocked';
    }
    setTimeout(() => { button.textContent = label; }, 1500);
  } }, label);
  return button;
}

export const count = (n) => n.toLocaleString('en');
