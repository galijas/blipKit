// Page code for the chmod calculator. The rules are in mode.js.
import * as m from './mode.js';
import { copyButton, el, values } from '/web/ui.js';

const $ = (id) => document.getElementById(id);
const boxes = [...document.querySelectorAll('[data-bit]')];
const kinds = [...document.querySelectorAll('input[name=kind]')];
let mode = 0o644;

const isFolder = () => kinds.find((k) => k.checked).value === 'folder';
const setKind = (kind) => kinds.forEach((k) => { k.checked = k.value === kind; });
const capital = (s) => s[0].toUpperCase() + s.slice(1);
const mono = (text) => el('span', { class: 'mono' }, text);

// Writes the mode everywhere except in the field being typed in.
function show(typing) {
  const folder = isFolder();
  const open = $('details')?.open;
  for (const box of boxes) box.checked = Boolean(mode & parseInt(box.dataset.bit, 8));
  if (typing !== 'octal') $('octal').value = m.toOctal(mode);
  if (typing !== 'symbolic') $('symbolic').value = m.toSymbolic(mode);
  $('problem').textContent = '';
  $('name').placeholder = folder ? 'folder' : 'file';
  const name = m.quote($('name').value.trim() || $('name').placeholder);
  const command = `chmod ${m.toOctal(mode)} ${name}`;
  const letters = `chmod ${m.toLetters(mode, folder)} ${name}`;
  $('result').replaceChildren(
    el('div', { class: 'command' }, el('code', { class: 'answer mono' }, command), copyButton(command)),
    ...m.warnings(mode, folder).map((w) => el('p', { class: `warning ${w.level}` }, w.text)),
    values([
      ...m.explain(mode, folder).map(({ who, text }) => [capital(who), capital(text)]),
      ...m.specials(mode, folder),
    ]),
    el('details', { id: 'details', open: Boolean(open) }, el('summary', {}, 'More details'), values([
      ['With letters', [mono(letters), ' ', copyButton(letters)]],
      ['In ls -l', mono((folder ? 'd' : '-') + m.toSymbolic(mode))],
      ['Four digits', mono(m.toOctal(mode).padStart(4, '0'))],
    ]), folder && !(mode & (m.SETUID | m.SETGID)) && el('p', { class: 'hint' },
      'On a folder, the command with digits keeps a setuid or setgid bit that is already there. The one with letters removes it.')));
}

let timer;
function set(value, typing) {
  mode = value;
  show(typing);
  // Browsers limit how often the URL may change. The name is not put in it.
  clearTimeout(timer);
  timer = setTimeout(() => history.replaceState(null, '', `#mode=${m.toOctal(mode)}${isFolder() ? '&for=folder' : ''}`), 300);
}

for (const box of boxes) box.addEventListener('input', () => set(mode ^ parseInt(box.dataset.bit, 8)));
for (const node of [...kinds, $('name')]) node.addEventListener('input', () => set(mode));

for (const [id, parse, enough] of [['octal', m.parseOctal, 3], ['symbolic', m.parseSymbolic, 9]]) {
  $(id).addEventListener('input', () => {
    try { set(parse($(id).value), id); } catch (e) {
      $('result').replaceChildren(); // no command that does not match the text
      // Do not complain about text that is only half typed.
      $('problem').textContent = $(id).value.trim().length >= enough ? e.message : '';
    }
  });
  $(id).addEventListener('change', () => { try { set(parse($(id).value)); } catch (e) { $('problem').textContent = e.message; } });
}

$('common').append(...m.COMMON.map(([value, text, kind]) => el('li', {},
  el('button', { type: 'button', class: 'small', onclick: () => {
    if (kind) setKind(kind);
    set(value);
    $('octal').scrollIntoView({ block: 'center' });
  } }, m.toOctal(value)), text)));

function readUrl() {
  const p = new URLSearchParams(location.hash.slice(1));
  try { mode = m.parseOctal(p.get('mode') ?? '644'); } catch { mode = 0o644; }
  setKind(p.get('for') === 'folder' ? 'folder' : 'file');
  show();
}
window.addEventListener('hashchange', readUrl);
readUrl();
