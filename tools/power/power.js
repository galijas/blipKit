// Page code for the Power Planner. The maths is in maths.js, the wording of the
// results in results.js, and the link in state.js.
import { CLASSES, parseNumber, PORT_LIMITS } from './maths.js';
import { asText, poeResult, powerResult } from './results.js';
import { addRow, addSwitch, EXAMPLES, FIELDS, MAX_ROWS, newDevice, newLoad, readHash, stateUrl } from './state.js';
import { copyButton, el, values } from '/web/ui.js';

const $ = (id) => document.getElementById(id);
const TITLES = { poe: 'PoE Budget', ups: 'Power & UPS' };
const siteName = document.title.split(' · ').at(-1);
let tab;
let state;

$('limit').append(...Object.entries(PORT_LIMITS).sort((a, b) => a[0] - b[0]).map(([value, name]) => el('option', { value }, name)));

// ---- Rows ----

let ids = 0;
function input(row, key, caption, cls, props = {}) {
  const id = `row-${ids += 1}`;
  const node = el('input', { id, autocomplete: 'off', ...props, oninput: () => { row[key] = node.value; changed(); } });
  node.value = row[key];
  return el('div', { class: cls }, el('label', { for: id, class: 'caption' }, caption), node);
}
const number = { inputmode: 'decimal', maxlength: 20 };

function removeButton(list, row, what) {
  return el('button', { type: 'button', class: 'remove', 'aria-label': `Remove ${what}`, title: 'Remove', onclick: () => {
    state[list] = state[list].filter((r) => r !== row);
    if (!state[list].length) state[list] = [list === 'devices' ? newDevice() : newLoad()];
    drawRows();
    changed();
  } }, '×');
}

function deviceRow(d) {
  const watts = input(d, 'watts', 'Watts each', 'watts', number);
  const id = `row-${ids += 1}`;
  const kind = el('select', { id, oninput: () => { d.kind = kind.value; watts.hidden = d.kind !== 'w'; changed(); } },
    CLASSES.map((w, c) => el('option', { value: c }, `Class ${c} (${w} W)`)), el('option', { value: 'w' }, 'Watts'));
  kind.value = d.kind;
  watts.hidden = d.kind !== 'w';
  return el('div', { class: 'line' }, input(d, 'name', 'Device', 'name', { maxlength: 40, placeholder: 'Desk phone' }), input(d, 'qty', 'Quantity', 'qty', { inputmode: 'numeric', maxlength: 20, placeholder: '1' }),
    el('div', { class: 'kind' }, el('label', { for: id, class: 'caption' }, 'PoE class or watts'), kind), watts, removeButton('devices', d, 'device'));
}

function loadRow(l) {
  return el('div', { class: 'line' }, input(l, 'name', 'Load', 'name', { maxlength: 40, placeholder: 'Server' }), input(l, 'qty', 'Quantity', 'qty', { inputmode: 'numeric', maxlength: 20, placeholder: '1' }),
    input(l, 'watts', 'Watts each', 'watts', number), l.poe !== null && input(l, 'poe', 'PoE watts', 'poe', number), removeButton('loads', l, 'load'));
}

// Only when rows come or go: drawing them while typing would lose the cursor.
function drawRows() {
  $('devices').replaceChildren(...state.devices.map(deviceRow));
  $('loads').replaceChildren(...state.loads.map(loadRow));
  for (const b of document.querySelectorAll('[data-example], #add-device')) b.disabled = state.devices.length >= MAX_ROWS;
  $('add-load').disabled = state.loads.length >= MAX_ROWS;
}

function add(list, row, focus) {
  state[list] = addRow(state[list], row);
  drawRows();
  changed();
  $(list).lastElementChild.querySelector(focus).focus();
}
for (const b of document.querySelectorAll('[data-example]')) b.addEventListener('click', () => add('devices', newDevice(...EXAMPLES[b.dataset.example]), '.qty input'));
$('add-device').addEventListener('click', () => { state.devices = [...state.devices, newDevice()]; drawRows(); $('devices').lastElementChild.querySelector('input').focus(); });
$('add-load').addEventListener('click', () => { state.loads = [...state.loads, newLoad()]; drawRows(); $('loads').lastElementChild.querySelector('input').focus(); });

// ---- Result ----

function show(result) {
  return [
    el('h2', {}, tab === 'poe' ? 'PoE power' : 'Total load'),
    el('p', { class: 'answer' }, result.main, ' ', result.small && el('small', {}, result.small)),
    result.warnings.length > 0 && el('ul', { class: 'warnings' }, result.warnings.map((w) => el('li', {}, w))),
    values(result.rows),
    result.notes.map((n) => el('p', { class: 'hint' }, n)),
    el('div', { class: 'copy' }, copyButton(asText(TITLES[tab], result), 'Copy as text')),
    el('details', { id: 'details', open: $('details')?.open ?? false }, el('summary', {}, 'More details'), values(result.details)),
  ];
}

let current = null; // the PoE result, for "Add to Power & UPS"
function update() {
  document.title = `${TITLES[tab]} · ${siteName}`;
  for (const node of document.querySelectorAll('[data-tab]')) node.hidden = node.dataset.tab !== tab;
  for (const node of document.querySelectorAll('[data-battery]')) node.hidden = node.dataset.battery !== state.battery;
  let content = [];
  current = null;
  try {
    const result = tab === 'poe' ? poeResult(state) : powerResult(state);
    if (tab === 'poe') current = result;
    if (result) content = show(result);
  } catch (e) {
    content = [el('p', { class: 'error' }, e.message)];
  }
  $('result').replaceChildren(...content.flat().filter(Boolean));
  $('send').hidden = !current;
  for (const a of document.querySelectorAll('.tabs a')) {
    const name = a.pathname.split('/').at(-1);
    a.href = stateUrl(name, state);
    if (name === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}

// ---- Page state ----

// Browsers limit how often the URL may change, so wait for a pause in typing.
let timer;
function changed() {
  update();
  clearTimeout(timer);
  timer = setTimeout(() => history.replaceState(null, '', stateUrl(tab, state)), 300);
}

for (const id of Object.keys(FIELDS)) $(id).addEventListener('input', () => { state[id] = $(id).value; $('send-error').textContent = ''; changed(); });

function readUrl() {
  tab = location.pathname.endsWith('/ups') ? 'ups' : 'poe';
  state = readHash(location.hash);
  for (const id of Object.keys(FIELDS)) $(id).value = state[id];
  // Open what a shared link has filled in.
  if (['upsVa', 'upsWatts', 'wh', 'batteryVolts', 'batteryAh', 'batteryCount'].some((id) => state[id])) $('ups-box').open = true;
  if (state.feedA || state.feedB) $('feeds-box').open = true;
  drawRows();
  update();
}

function goTo(name) {
  clearTimeout(timer);
  history.replaceState(null, '', stateUrl(tab, state)); // so that Back returns to what was just typed
  tab = name;
  history.pushState(null, '', stateUrl(tab, state));
  update();
}
for (const a of document.querySelectorAll('.tabs a')) {
  a.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; // new tab or window
    e.preventDefault();
    goTo(a.pathname.split('/').at(-1));
  });
}

$('send').addEventListener('submit', (e) => {
  e.preventDefault();
  try {
    if (!current) return;
    parseNumber(state.switchWatts, 'Switch itself');
    const name = state.switchName.trim() || FIELDS.switchName;
    // A switch cannot give more than its budget.
    const watts = Math.min(current.r.used, current.r.budget ?? Infinity);
    const loads = addSwitch(state.loads, name, state.switchWatts.trim(), watts);
    if (loads === state.loads) throw new Error(`There are already ${MAX_ROWS} loads. Remove one first.`);
    state.loads = loads;
    drawRows();
    goTo('ups');
    document.querySelector('.tabs').scrollIntoView();
  } catch (problem) {
    $('send-error').textContent = problem.message;
    $('switchWatts').focus();
  }
});

window.addEventListener('popstate', () => { clearTimeout(timer); readUrl(); });
readUrl();
