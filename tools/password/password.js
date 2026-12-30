// Page code for the password generator. Passwords only ever exist on the page
// and, after pressing Copy, on the clipboard: not in the link, not in storage.
// Only the settings of the form are remembered (settings.js).
import { copyButton, count, el, info } from '/web/ui.js';
import { characters, GROUPS, LIMITS, phrase, PHRASE, PRESETS, rate, readNumber, strength } from './generate.js';
import { load, save } from './settings.js';

const $ = (id) => document.getElementById(id);
const form = $('form');
const result = $('result');
const radios = (name) => [...form.querySelectorAll(`input[name=${name}]`)];
const chosen = (name) => radios(name).find((r) => r.checked)?.value ?? '';
const choose = (name, value) => radios(name).forEach((r) => { r.checked = r.value === value; });

const ABOUT = {
  server: 'For accounts, databases and services. The symbols are ones that rarely cause trouble in shells and config files.',
  sip: 'Letters and digits only, because some phones and PBXs do not accept symbols.',
  wifi: 'Easy to read and type on a phone or TV. Wi-Fi passwords can have 8 to 63 characters.',
  phrase: 'Easy to remember and type, such as for a password manager or disk encryption. Six words also fit into a Wi-Fi password.',
};
const SWITCHES = [...Object.keys(GROUPS), 'clear', 'capitals', 'digit'];

let words; // loaded the first time a passphrase is wanted
let run = 0;

function applyPreset(name) {
  const p = PRESETS[name];
  $('length').value = p.length;
  for (const g of Object.keys(GROUPS)) $(g).checked = p.groups.includes(g);
  $('clear').checked = p.clear;
}

function restore() {
  const saved = load();
  applyPreset('server'); // for anything that was not saved
  $('words').value = PHRASE.words;
  $('separator').value = PHRASE.separator;
  for (const id of ['separator', ...Object.keys(LIMITS)]) if (id in saved) $(id).value = saved[id];
  for (const id of SWITCHES) if (id in saved) $(id).checked = saved[id];
  choose('mode', saved.mode ?? 'characters');
  choose('preset', saved.preset ?? (saved.mode ? '' : 'server'));
}

function remember() {
  const settings = { preset: chosen('preset'), mode: chosen('mode'), separator: $('separator').value };
  for (const id of Object.keys(LIMITS)) settings[id] = readNumber($(id).value, id);
  for (const id of SWITCHES) settings[id] = $(id).checked;
  save(settings);
}

function readOptions() {
  const mode = chosen('mode');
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
  const mode = chosen('mode');
  document.querySelectorAll('[data-mode]').forEach((n) => { n.hidden = n.dataset.mode !== mode; });
  $('about').textContent = ABOUT[mode === 'phrase' ? mode : chosen('preset')] ?? '';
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
    result.replaceChildren(el('div', { class: 'one' }, el('span', { class: 'answer mono secret' }, list[0]), copyButton(list[0])), power);
    return;
  }
  result.replaceChildren(
    el('div', { class: 'one' }, el('span', { class: 'answer' }, `${count(list.length)} passwords`), copyButton(list.join('\n'), 'Copy list')),
    power,
    el('ul', { class: 'many' }, list.map((p) => el('li', {}, el('span', { class: 'secret' }, p), copyButton(p)))));
}

form.addEventListener('submit', (e) => { e.preventDefault(); generate(); });
form.addEventListener('input', (e) => {
  if (e.target.name === 'preset') applyPreset(e.target.value);
  // Changing the length or the kinds of characters makes it your own version.
  else if (e.target.name !== 'mode' && e.target.closest('[data-mode=characters]')) choose('preset', '');
  generate();
});

// Do not leave passwords in a page the browser keeps for the Back button.
window.addEventListener('pagehide', () => { run += 1; result.replaceChildren(); });
window.addEventListener('pageshow', (e) => { if (e.persisted) generate(); });

restore();
generate();
