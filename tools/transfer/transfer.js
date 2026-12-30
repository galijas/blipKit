// Page code for the transfer calculator. The maths is in maths.js.
import * as m from './maths.js';
import { el, info, table, values } from '/web/ui.js';

const $ = (id) => document.getElementById(id);
const FIELDS = ['size', 'speed', 'time'];
let order = []; // the fields the visitor filled in, oldest first

const [aboutButton, aboutText] = info('efficiency',
  'Part of every connection goes to addressing and confirming the data, and disks and other traffic slow it down too. About 90% is normal on a good wired network. Wi-Fi, VPNs and many small files often reach far less.');
$('efficiency-field').querySelector('label').after(aboutButton);
$('about-efficiency').append(aboutText);

const state = () => Object.fromEntries(Object.keys(m.DEFAULTS).map((id) => [id, $(id).value]));

function read(field) {
  if (field === 'time') return m.parseTime($('time').value);
  const units = field === 'size' ? m.SIZES : m.SPEEDS;
  return m.parseAmount($(field).value, field === 'size' ? 'Size' : 'Speed') * units[$(`${field}Unit`).value];
}

function solve() {
  const efficiency = m.parsePercent($('efficiency').value);
  const v = Object.fromEntries(order.map((f) => [f, read(f)]));
  const wanted = FIELDS.find((f) => !order.includes(f));
  const by = { time: (e) => m.timeFor(v.size, v.speed, e), size: (e) => m.sizeFor(v.time, v.speed, e), speed: (e) => m.speedFor(v.size, v.time, e) }[wanted];
  return { ...v, efficiency, wanted, real: by(efficiency), theory: by(1), [wanted]: by(efficiency) };
}

const TITLES = { time: 'time', size: 'amount of data', speed: 'speed needed' };
const both = { time: (t) => [m.formatTime(t)], size: (b) => [m.decimalSize(b), m.binarySize(b)], speed: (s) => [m.bitSpeed(s), m.byteSpeed(s)] };

function answer(kind, title, r) {
  const [main, second] = both[r.wanted](kind === 'real' ? r.real : r.theory);
  return el('div', { class: kind === 'real' ? 'real' : 'theory' }, el('h2', {}, title),
    el('p', { class: kind === 'real' ? 'answer' : 'answer other' }, main), second && el('p', { class: 'hint' }, `= ${second}`));
}

// Results are redrawn while typing, so what the visitor opened stays open.
const fold = (id, title, content) => el('details', { id, open: $(id)?.open ?? false }, el('summary', {}, title), content);

function show(r) {
  const percent = `${Number((r.efficiency * 100).toFixed(1))}%`;
  const rows = m.LINKS.map(([name, bps]) => [name, m.byteSpeed(bps), m.formatTime(m.timeFor(r.size, bps, r.efficiency)), m.formatTime(m.timeFor(r.size, bps))]);
  const node = table([{ name: 'Speed', text: true }, { name: 'In bytes', text: true }, { name: `Realistic (${percent})`, text: true }, { name: 'Theoretical', text: true }], rows);
  node.querySelectorAll('tbody tr').forEach((tr, i) => { if (m.LINKS[i][1] === r.speed) tr.classList.add('same'); });
  return [
    el('div', { class: 'answers' },
      answer('real', `Realistic ${TITLES[r.wanted]} (${percent})`, r),
      answer('theory', `Theoretical ${TITLES[r.wanted]} (100%)`, r)),
    fold('details', 'More details', values([
      ['Data size', `${m.decimalSize(r.size)} = ${m.binarySize(r.size)}`],
      ['Speed', `${m.bitSpeed(r.speed)} = ${m.byteSpeed(r.speed)}`],
      ['Time', m.formatTime(r.time)],
    ])),
    fold('speeds', `${m.decimalSize(r.size)} at common speeds`, node),
  ];
}

// Writes the calculated value into its field, in the unit chosen there.
function fill(field, value) {
  // Do not put it back while the visitor is emptying the field to type.
  if (document.activeElement === $(field) && !$(field).value) return;
  if (field === 'time') $('time').value = m.formatTime(value);
  else $(field).value = String(Number((value / (field === 'size' ? m.SIZES : m.SPEEDS)[$(`${field}Unit`).value]).toPrecision(4)));
}

function update(redraw = true) {
  let r = null;
  let content = [];
  if (order.length === 2) {
    try { r = solve(); content = show(r); } catch (e) { content = [el('p', { class: 'error' }, e.message)]; }
  }
  for (const f of FIELDS) {
    const calculated = order.length === 2 && !order.includes(f);
    $(`${f}-field`).classList.toggle('calculated', calculated);
    if (!order.includes(f)) { if (r) fill(f, r.real); else if (document.activeElement !== $(f)) $(f).value = ''; }
    let note = calculated && r ? 'Calculated' : '';
    if (f !== 'time' && !calculated && order.includes(f)) {
      // The same value in the other way of counting.
      try { note = `= ${f === 'size' ? (/i/.test($('sizeUnit').value) ? m.decimalSize : m.binarySize)(read(f)) : ($('speedUnit').value === 'MB/s' ? m.bitSpeed : m.byteSpeed)(read(f))}`; } catch { /* shown below */ }
    }
    $(`${f}-note`).textContent = note;
  }
  if (redraw) $('result').replaceChildren(...content);
}

// Browsers limit how often the URL may change, so wait for a pause in typing.
let timer;
function changed() {
  update();
  clearTimeout(timer);
  timer = setTimeout(() => history.replaceState(null, '', location.pathname + m.toHash(state(), order)), 300);
}

for (const f of FIELDS) {
  $(f).addEventListener('input', () => { order = m.touch(order, f, $(f).value.trim() !== ''); changed(); });
  // Only the fields: redrawing the result here would swallow a click on it.
  $(f).addEventListener('blur', () => update(false));
}
for (const id of ['sizeUnit', 'speedUnit', 'efficiency']) $(id).addEventListener('input', changed);

function readUrl() {
  const link = m.fromHash(location.hash);
  for (const [id, value] of Object.entries(link.state)) $(id).value = value;
  order = link.order;
  update();
}
window.addEventListener('hashchange', readUrl);
readUrl();
