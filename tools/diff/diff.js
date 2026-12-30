// Page code for the text diff. The comparison is in compare.js and runs in
// worker.js. Texts can contain passwords: they only exist in the two boxes and
// the result, and are always shown as text, never as HTML.
import { fold, MAX_CHARS, MAX_LINES, splitLines, tooLarge, unified } from './compare.js';
import { countHidden } from './hidden.js';
import { sideRow, unifiedRow } from './rows.js';
import { copyButton, count, el } from '/web/ui.js';

const $ = (id) => document.getElementById(id);
const OPTIONS = ['hide', 'whitespace', 'case', 'blank'];
const views = [...document.querySelectorAll('input[name=view]')];
const STEP = 1000; // rows drawn at a time
const GIVE_UP = 15000; // stops a comparison that hangs

let worker = null;
let timers = [];
let last = null; // the latest answer, with the lines it belongs to

// ---- Settings: only the view and the options are remembered ----

const view = () => views.find((v) => v.checked).value;
function setView(value) { views.forEach((v) => { v.checked = v.value === value; }); }

function restore() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('diff-settings')) ?? {}; } catch { /* nothing saved, or damaged */ }
  setView(['side', 'unified'].includes(saved.view) ? saved.view : matchMedia('(max-width: 700px)').matches ? 'unified' : 'side');
  for (const id of OPTIONS) if (typeof saved[id] === 'boolean') $(id).checked = saved[id];
}
function remember() {
  const settings = { view: view(), ...Object.fromEntries(OPTIONS.map((id) => [id, $(id).checked])) };
  try { localStorage.setItem('diff-settings', JSON.stringify(settings)); } catch { /* storage is blocked */ }
}

// ---- The two texts ----

// Browsers need seconds to draw a text box with many thousand lines, and stand
// still meanwhile. A large text is therefore kept here, and its box only shows
// the beginning and cannot be edited.
const LARGE = { lines: 2000, chars: 100000 };
const PREVIEW = 100;
const held = { a: null, b: null };

const textOf = (id) => held[id] ?? $(id).value;

function lineCount(text) {
  let n = text === '' || text.endsWith('\n') ? 0 : 1;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) n += 1;
  return n;
}
const isLarge = (text) => text.length > LARGE.chars || lineCount(text) > LARGE.lines;

function setText(id, text) {
  const large = isLarge(text);
  held[id] = large ? text : null;
  $(id).value = large ? text.slice(0, 20000).split('\n').slice(0, PREVIEW).join('\n') : text;
  $(id).readOnly = large;
  $(`${id}-note`).replaceChildren(...(large ? [
    `Large text with ${count(lineCount(text))} ${lineCount(text) === 1 ? 'line' : 'lines'}. Only the beginning is shown here, but all of it is compared. `,
    el('button', { type: 'button', class: 'small', onclick: () => { setText(id, ''); start(); $(id).focus(); } }, 'Remove'),
  ] : []));
}

// Catches a large paste or drop before the browser puts it into the box.
function beforeInput(e) {
  const box = e.target;
  if (!e.data || box.readOnly) return;
  const text = box.value.slice(0, box.selectionStart) + e.data.replace(/\r\n?/g, '\n') + box.value.slice(box.selectionEnd);
  if (!isLarge(text)) return;
  e.preventDefault();
  setText(box.id, text);
  start();
}

// ---- Comparing ----

function stop() {
  worker?.terminate();
  worker = null;
  timers.forEach(clearTimeout);
  timers = [];
}

const say = (...content) => $('status').replaceChildren(...content);
const problem = (text) => say(el('p', { class: 'error' }, text));

function start() {
  stop();
  last = null;
  $('result').replaceChildren();
  say();
  const a = textOf('a');
  const b = textOf('b');
  if (!a || !b) return;
  for (const [text, name] of [[a, 'original'], [b, 'changed']]) {
    const reason = tooLarge(text);
    if (reason) {
      problem(`The ${name} text ${reason}. The limit is ${count(MAX_CHARS)} characters or ${count(MAX_LINES)} lines.`);
      return;
    }
  }
  // The old answer stays away; "Comparing" only shows if it takes a moment.
  timers.push(setTimeout(() => say(el('p', {}, 'Comparing…'),
    el('button', { type: 'button', class: 'small', onclick: () => { stop(); say(el('p', {}, 'Cancelled.')); } }, 'Cancel')), 250));
  timers.push(setTimeout(() => { stop(); problem('This took too long, so it was stopped. Try smaller parts of the texts.'); }, GIVE_UP));
  worker = new Worker('/tools/diff/worker.js', { type: 'module' });
  worker.onerror = () => { stop(); problem('The comparison could not be run. Reload the page and try again.'); };
  worker.onmessage = ({ data }) => {
    stop();
    last = { ...data, hidden: countHidden(a) + countHidden(b), A: splitLines(a).lines, B: splitLines(b).lines };
    show();
  };
  worker.postMessage({ a, b, options: { whitespace: $('whitespace').checked, case: $('case').checked, blank: $('blank').checked } });
}

// ---- Showing ----

function show() {
  if (!last) return;
  const { removed, added, patch, cut, endDiffers, hidden } = last;
  const ignoring = ['whitespace', 'case', 'blank'].some((id) => $(id).checked);
  const end = endDiffers && !$('whitespace').checked ? 'Only one of the texts ends with a line break.' : '';
  const warning = hidden > 0 && el('p', { class: 'warning' }, el('strong', {}, `${count(hidden)} invisible or text-direction ${hidden === 1 ? 'character' : 'characters'}`),
    ' in these texts. In the comparison they are shown as their number, such as U+200B. Point at one to see its name.');
  if (!removed && !added) {
    say(el('p', {}, el('strong', {}, end ? 'All lines are the same.' : ignoring ? 'No differences, apart from what is ignored.' : 'The texts are the same.'), end && ` ${end}`), ...(warning ? [warning] : []));
    if (hidden) draw(); else $('result').replaceChildren();
    return;
  }
  const lines = (n) => `${count(n)} ${n === 1 ? 'line' : 'lines'}`;
  say(...[
    el('p', {}, el('span', { class: 'minus' }, `−${lines(removed)}`), ' ', el('span', { class: 'plus' }, `+${lines(added)}`)),
    patch && copyButton(patch, 'Copy as patch'),
    warning,
    cut && el('p', { class: 'hint' }, 'These texts are very different, so there may be a shorter way to describe the changes.'),
    end && el('p', { class: 'hint' }, end),
    ignoring && el('p', { class: 'hint' }, 'The patch leaves out ignored differences.'),
  ].filter(Boolean));
  draw();
}

// Draws a limited number of rows; the rest follows on request.
function draw() {
  const side = view() === 'side';
  const rows = side ? last.rows : unified(last.rows);
  const makeRow = (r) => (side ? sideRow : unifiedRow)(r, last.A, last.B);
  // Unchanged lines with invisible characters are not hidden.
  const special = (r) => (r.a !== null && countHidden(last.A[r.a]) > 0) || (r.b !== null && countHidden(last.B[r.b]) > 0);
  const parts = fold(rows, $('hide').checked, last.hidden ? special : undefined);
  const body = el('tbody');
  // An own row for the widths, since the first line can be a gap.
  const widths = el('colgroup', {}, (side ? ['no', '', 'no', ''] : ['no', 'no', 'sign', '']).map((c) => el('col', { class: c || null })));
  const more = el('button', { type: 'button', id: 'more' });

  const gap = (from, to) => {
    const row = el('tr', { class: 'gap' }, el('td', { colspan: 4 }, el('button', { type: 'button', onclick: () => {
      const stopAt = Math.min(to, from + STEP);
      row.replaceWith(...rows.slice(from, stopAt).map(makeRow), ...(stopAt < to ? [gap(stopAt, to)] : []));
    } }, `Show ${count(to - from)} unchanged lines`)));
    return row;
  };
  const next = () => {
    let left = STEP;
    const nodes = [];
    while (parts.length && left > 0) {
      const [from, to, hidden] = parts[0];
      if (hidden) { nodes.push(gap(from, to)); parts.shift(); left -= 1; continue; }
      const stopAt = Math.min(to, from + left);
      nodes.push(...rows.slice(from, stopAt).map(makeRow));
      left -= stopAt - from;
      if (stopAt === to) parts.shift(); else parts[0] = [stopAt, to, false];
    }
    body.append(...nodes);
    const rest = parts.reduce((n, [from, to]) => n + to - from, 0);
    more.hidden = !rest;
    more.textContent = `Show more (${count(rest)} lines left)`;
  };
  more.addEventListener('click', next);
  next();
  $('result').replaceChildren(el('table', { class: side ? 'diff' : 'diff unified' }, widths, body), more);
}

// ---- Page ----

let typing;
for (const id of ['a', 'b']) $(id).addEventListener('beforeinput', beforeInput);
for (const id of ['a', 'b']) $(id).addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(start, 250); });
for (const id of ['whitespace', 'case', 'blank']) $(id).addEventListener('input', () => { remember(); start(); });
for (const node of [$('hide'), ...views]) node.addEventListener('input', () => { remember(); show(); });
$('swap').addEventListener('click', () => { const [a, b] = [textOf('a'), textOf('b')]; setText('a', b); setText('b', a); start(); });
$('clear').addEventListener('click', () => { setText('a', ''); setText('b', ''); start(); $('a').focus(); });

restore();
start();
