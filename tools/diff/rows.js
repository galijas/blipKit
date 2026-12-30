// Builds the table rows. Texts only ever become text in the page: el() adds
// strings as text nodes, so HTML in the input is shown and never runs.
import { el } from '../../web/ui.js';
import { pieces } from './hidden.js';

// The content of a line, with changed parts and hidden characters marked.
export function lineContent(text, ranges) {
  const out = [];
  let group = null; // the <mark> that is being filled
  for (const p of pieces(text, ranges)) {
    const node = p.code
      ? el('span', { class: 'hidden-char', title: `${p.code} ${p.name}` }, p.times > 1 ? `${p.code}×${p.times}` : p.code)
      : p.text;
    if (!p.changed) { group = null; out.push(node); continue; }
    if (!group) { group = el('mark'); out.push(group); }
    group.append(node);
  }
  return out;
}

// A and B are the lines of both texts, r is a row from compare.js.
export function sideRow(r, A, B) {
  const half = (n, lines, ranges, kind, sign, side) => {
    const changed = r.kind === kind || r.kind === 'change';
    const cls = n === null ? 'none' : changed ? kind : r.kind === 'blank' ? 'ignored' : '';
    return [el('td', { class: `no ${side} ${cls}` }, n === null ? '' : `${n + 1}${changed ? ` ${sign}` : '  '}`),
      el('td', { class: cls }, n === null ? '' : lineContent(lines[n], ranges))];
  };
  return el('tr', {}, half(r.a, A, r.ra, 'del', '−', ''), half(r.b, B, r.rb, 'add', '+', 'side'));
}

export function unifiedRow(r, A, B) {
  const cls = { del: 'del', add: 'add', blank: 'ignored' }[r.kind] ?? '';
  const number = (n) => el('td', { class: `no ${cls}` }, n === null ? '' : String(n + 1));
  const content = r.a === null ? lineContent(B[r.b], r.rb) : lineContent(A[r.a], r.ra);
  return el('tr', {}, number(r.a), number(r.b), el('td', { class: `sign ${cls}` }, { del: '−', add: '+' }[r.kind] ?? ''), el('td', { class: cls }, content));
}
