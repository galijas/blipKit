import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { compare, splitLines, unified } from './compare.js';
import { countHidden, pieces } from './hidden.js';
import { lineContent, sideRow, unifiedRow } from './rows.js';

// A tiny stand-in for the browser's page. Strings become text, and anything
// that would read a string as HTML stops the test.
class Node {
  constructor(tag) {
    this.tag = tag; this.attributes = {}; this.children = [];
    return new Proxy(this, { set(o, key, value) {
      if (/html|srcdoc/i.test(String(key))) throw new Error(`${String(key)} was used`);
      o[key] = value; return true;
    } });
  }
  setAttribute(k, v) { this.attributes[k] = v; }
  addEventListener() { throw new Error('rows need no events'); }
  insertAdjacentHTML() { throw new Error('insertAdjacentHTML was used'); }
  append(...items) { this.children.push(...items); }
}
globalThis.document = { createElement: (tag) => new Node(tag) };
const textOf = (n) => (typeof n === 'string' ? n : n.children.map(textOf).join(''));
const all = (n) => (typeof n === 'string' ? [] : [n, ...n.children.flatMap(all)]);

const EVIL = [
  '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '"><svg onload=alert(1)>', "' onmouseover='alert(1)", '</td></tr></table><h1>x</h1>',
  '<mark>not ours</mark>', '&lt;b&gt; &amp; &#60;i&#62;', '<a href="javascript:alert(1)">x</a>', '<iframe srcdoc="<script>alert(1)</script>">', '<!-- <style>*{display:none}</style> -->', '${alert(1)}',
];

function checkRows(a, b) {
  const [A, B] = [splitLines(a).lines, splitLines(b).lines];
  const { rows } = compare(a, b, {});
  for (const [list, make] of [[rows, sideRow], [unified(rows), unifiedRow]]) {
    for (const r of list) {
      const row = make(r, A, B);
      for (const n of all(row)) {
        assert.ok(['tr', 'td', 'mark', 'span'].includes(n.tag), n.tag);
        for (const k of Object.keys(n.attributes)) assert.ok(['class', 'title'].includes(k), k);
      }
      const cells = row.children.map(textOf);
      if (make === sideRow) assert.deepEqual([cells[1], cells[3]], [r.a === null ? '' : A[r.a], r.b === null ? '' : B[r.b]]);
      else assert.equal(cells[3], r.a === null ? B[r.b] : A[r.a]);
    }
  }
  return rows;
}

test('HTML and scripts are shown as plain text', () => {
  for (const evil of EVIL) {
    checkRows(`same\n${evil}\n`, 'same\n'); // removed line
    checkRows('same\n', `same\n${evil}\n`); // added line
    checkRows(`${evil}\n`, `${evil}\nx\n`); // unchanged line
    // Inside a changed line, once as the changed part and once next to it.
    assert.ok(checkRows(`option one = old value ${evil}\n`, 'option one = old value none\n').some((r) => r.kind === 'change'));
    assert.ok(checkRows(`${evil} option = old\n`, `${evil} option = new\n`).some((r) => r.kind === 'change'));
  }
});

test('HTML inside highlighted words is text too', () => {
  for (const evil of EVIL) {
    const [mark, ...rest] = lineContent(evil, [[0, evil.length]]);
    assert.equal(rest.length, 0);
    assert.equal(mark.tag, 'mark');
    assert.deepEqual(mark.children, [evil]); // one string, no elements
    // A highlight that starts or ends in the middle of a tag.
    for (let i = 1; i < evil.length; i += 1) assert.equal(lineContent(evil, [[i - 1, i]]).map(textOf).join(''), evil);
  }
  const words = compare('a = <b>one</b>\n', 'a = <b>two</b>\n', {}).rows[0];
  assert.deepEqual(lineContent('a = <b>one</b>', words.ra).map((n) => (typeof n === 'string' ? n : [n.tag, textOf(n)])), ['a = <b>', ['mark', 'one'], '</b>']);
});

test('invisible and direction characters are marked', () => {
  const codes = [0x00, 0x07, 0x0d, 0x1b, 0x7f, 0x85, 0xa0, 0xad, 0x034f, 0x061c, 0x115f, 0x180e, 0x2003, 0x2009, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x2028, 0x2029,
    0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x202f, 0x2060, 0x2064, 0x2066, 0x2067, 0x2068, 0x2069, 0x2800, 0x3000, 0x3164, 0xfe0f, 0xfeff, 0xffa0, 0xd800, 0xe0041, 0xe0100];
  for (const code of codes) {
    const char = String.fromCodePoint(code);
    const label = `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
    assert.equal(countHidden(`a${char}b`), 1, label);
    const out = lineContent(`a${char}b`);
    assert.deepEqual(out.map(textOf), ['a', label, 'b']);
    assert.equal(out[1].attributes.class, 'hidden-char');
    assert.ok(!out.map(textOf).join('').includes(char)); // it cannot do anything any more
    assert.equal(lineContent(`a${char}b`, [[1, 1 + char.length]])[1].tag, 'mark');
  }
  assert.equal(countHidden('Plain text\twith tab, ü, 漢字, עברית, 🙂 and - "quotes"'), 0);
  assert.match(lineContent('\u202e')[0].attributes.title, /right-to-left override/);
});

test('lines that look the same are told apart', () => {
  for (const [a, b] of [['admin', 'ad\u200bmin'], ['user root', 'user\u00a0root'], ['if (x) { /* ok */ }', 'if (x) { /*\u202e ok \u2066*/ }']]) {
    const A = [a];
    const B = [b];
    const { rows } = compare(a, b, {});
    const shown = rows.map((r) => sideRow(r, A, B)).flatMap((r) => [r.children[1], r.children[3]].map(textOf)).filter(Boolean);
    assert.equal(shown.length, 2);
    assert.equal(shown[0], a);
    assert.match(shown[1], /U\+[0-9A-F]{4}/);
  }
});

test('many hidden characters stay fast and visible', () => {
  assert.deepEqual(pieces('a' + '\u200b'.repeat(5000)), [{ text: 'a', changed: false }, { code: 'U+200B', name: 'zero-width space', times: 5000, changed: false }]);
  const mixed = '\u200b\u200c'.repeat(200000);
  const out = pieces(mixed);
  assert.equal(out.length, 101);
  assert.equal(out.at(-1).text, '\ufffd'.repeat(400000 - 100));
});

test('no code of this tool can turn text into HTML', () => {
  const folder = new URL('.', import.meta.url);
  const files = readdirSync(folder).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js')).map((f) => new URL(f, folder));
  for (const file of [...files, new URL('../../web/ui.js', folder)]) {
    const code = readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|setHTML|DOMParser|createContextualFragment|srcdoc|\beval\b|new Function/, String(file));
  }
});
