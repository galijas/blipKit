// Page code for the password generator. Passwords only ever exist on the page
// and, after pressing Copy, on the clipboard: not in the link, not in storage.
// Only the settings of the form are remembered (settings.js).
import { copyButton, count, el, info } from '/web/ui.js';
import { characters, GROUPS, LIMITS, phrase, PRESETS, rate, readNumber, strength } from './generate.js';
import { load, save } from './settings.js';

const $ = (id) => document.getElementById(id);
const form = $('form');
const result = $('result');
const presets = () => [...document.querySelectorAll('input[name=preset]')];

const ABOUT = {
  server: 'For accounts, databases and services. The symbols are ones that rarely cause trouble in shells and config files.',
  sip: 'Letters and digits only, because some phones and PBXs do not accept symbols.',
  wifi: 'Easy to read and type on a phone or TV. Wi-Fi passwords can have 8 to 63 characters.',
  phrase: 'Easy to remember and type, such as for a password manager or disk encryption.',
};

let words; // loaded the first time a passphrase is wanted
let run = 0;

function apply(name) {
  const p = PRESETS[name];
  $('mode').value = p.mode;
  if (p.mode === 'characters') {
    $('length').value = p.length;
    for (const g of Object.keys(GROUPS)) $(g).checked = p.groups.includes(g);
    $('clear').checked = p.clear;
  } else {
    $('words').value = p.words;
    $('separator').value = p.separator;
    $('capitals').checked = p.capitals;
    $('digit').checked = p.digit;
  }
  $('about').textContent = ABOUT[name];
}

// Fills in what the current type needs, if no preset has done so yet.
function fillGaps() {
  if ($('mode').value === 'phrase' && !$('words').value) {
    const p = PRESETS.phrase;
    $('words').value = p.words;
    $('separator').value = p.separator;
  }
}

const SWITCHES = [...Object.keys(GROUPS), 'clear', 'capitals', 'digit'];

function restore() {
  apply('server'); // for anything that was not saved
  const saved = load();
  for (const id of ['mode', 'separator', ...Object.keys(LIMITS)]) if (id in saved) $(id).value = saved[id];
  for (const id of SWITCHES) if (id in saved) $(id).checked = saved[id];
  const preset = saved.preset ?? 'server';
  presets().forEach((r) => { r.checked = r.value === preset; });
  $('about').textContent = ABOUT[preset] ?? '';
  fillGaps();
}

function remember() {
  const settings = { preset: presets().find((r) => r.checked)?.value ?? '', mode: $('mode').value, separator: $('separator').value };
  for (const id of Object.keys(LIMITS)) settings[id] = readNumber($(id).value, id);
  for (const id of SWITCHES) settings[id] = $(id).checked;
  save(settings);
}

function readOptions() {
  const mode = $('mode').value;
  const number = (id, label) => {
    const n = readNumber($(id).value, id);
    if (n === null) throw new Error(`${label} must be a number from ${LIMITS[id][0]} to ${LIMITS[id][1]}.`);
    return n;
  };
  const amount = number('count', 'How many');
  if (mode === 'phrase') {
    return { mode, amount, words: number('words', 'Words'), separator: $('separator').value, capitals: $('capitals').checked, digit: $('digit').checked };
  }
  const groups = Object.keys(GROUPS).filter((g) => $(g).checked);
  if (!groups.length) throw new Error('Choose at least one kind of character.');
  return { mode, amount, length: number('length', 'Length'), groups, clear: $('clear').checked };
}

async function generate() {
  run += 1;
  const id = run;
  const mode = $('mode').value;
  document.querySelectorAll('[data-mode]').forEach((n) => { n.hidden = n.dataset.mode !== mode; });
  let options;
  try {
    options = readOptions();
    remember();
    if (mode === 'phrase' && !words) {
      result.replaceChildren();
      words = await import('./words.js').then((m) => m.WORDS, () => { throw new Error('The word list could not be loaded. Try again.'); });
      if (id !== run) return;
    }
  } catch (e) {
    if (id === run) result.replaceChildren(el('p', { class: 'error', role: 'alert' }, e.message));
    return;
  }
  const list = Array.from({ length: options.amount }, () => (mode === 'phrase' ? phrase(options, words) : characters(options)));
  show(list, strength(options, words?.length));
}

function show(list, bits) {
  const { text, weak } = rate(bits);
  const power = el('p', { class: 'bits' }, 'Strength: ', el('strong', {}, `${Math.floor(bits)} bits`), ', ',
    el('span', { class: weak ? 'weak' : null }, text), list.length > 1 && ' (each)',
    info('strength', 'Each extra bit doubles the number of guesses needed. From about 75 bits, guessing is hopeless even with stolen password data and fast computers. This only holds for generated passwords you have not changed.'));
  if (list.length === 1) {
    result.replaceChildren(el('div', { class: 'one' }, el('span', { class: 'secret' }, list[0]), copyButton(list[0])), power);
    return;
  }
  result.replaceChildren(
    el('div', { class: 'one' }, el('strong', {}, `${count(list.length)} passwords`), copyButton(list.join('\n'), 'Copy list')),
    power,
    el('ul', { class: 'many' }, list.map((p) => el('li', {}, el('span', { class: 'secret' }, p), copyButton(p)))));
}

form.addEventListener('submit', (e) => { e.preventDefault(); generate(); });
form.addEventListener('input', (e) => {
  if (e.target.name === 'preset') {
    apply(e.target.value);
  } else if (e.target.id !== 'count') {
    presets().forEach((r) => { r.checked = false; }); // no longer the preset
    $('about').textContent = '';
    fillGaps();
  }
  generate();
});

// Do not leave passwords in a page the browser keeps for the Back button.
window.addEventListener('pagehide', () => { run += 1; result.replaceChildren(); });
window.addEventListener('pageshow', (e) => { if (e.persisted) generate(); });

restore();
generate();
