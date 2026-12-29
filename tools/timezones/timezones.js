// Page code for the time zone planner. Time maths is in time.js, search in
// search.js, links in state.js.
import * as t from './time.js';
import { datePicker } from './calendar.js';
import { search } from './search.js';
import { plannerUrl, readHash, parseRows, zoneLabel, MAX_ROWS } from './state.js';
import { el, values, copyButton } from '/web/ui.js';

const $ = (id) => document.getElementById(id);
const SAVED = 'timezones.rows';

let rows = [];     // { zone, name }; the first row sets the day shown
let date = null;   // chosen day in the first row's zone, or null for today
let from = null;   // chosen time, as moments
let to = null;
let day;           // dayHours() of the day shown

const home = () => rows[0]?.zone ?? 'Etc/UTC';
const today = () => t.localTime(home(), Date.now()).date;
const shownDate = () => (from !== null ? t.localTime(home(), from).date : date ?? today());
const h12 = () => $('h12').checked;

// Storage can be blocked in the browser; the planner works without it.
const load = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not saved */ } };

// ---- Grid ----

const icon = (path) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
};
const GRIP = 'M7 4.5h.01M13 4.5h.01M7 10h.01M13 10h.01M7 15.5h.01M13 15.5h.01'; // six dots
const CROSS = 'M5 5l10 10M15 5L5 15';

function cell(zone, ms, previous) {
  const l = t.localTime(zone, ms);
  const kind = l.hour >= 8 && l.hour < 18 ? 'work' : l.hour >= 6 && l.hour < 22 ? 'edge' : 'night';
  const newDay = previous !== l.date;
  const minutes = l.minute ? `:${String(l.minute).padStart(2, '0')}` : '';
  const half = h12() ? (l.hour < 12 ? 'am' : 'pm') : '';
  // Both ":30" and "am" do not fit on one line, so am/pm then goes on top.
  const top = newDay ? el('span', { class: 'day' }, t.weekdayName(l.weekday)) : el('span', {}, minutes ? half : '');
  const node = el('div', { class: `tz-cell ${kind}${newDay && previous ? ' newday' : ''}` },
    top,
    el('span', { class: 'hour' }, h12() ? l.hour % 12 || 12 : l.hour),
    el('span', {}, minutes || half));
  return { node, date: l.date };
}

// Offsets are shown for the chosen time, otherwise for now or midday.
const moment = () => from ?? (shownDate() === today() ? Date.now() : (day.start + day.end) / 2);

function rowNode(row, i) {
  const at = moment();
  const offset = t.offsetAt(row.zone, at);
  const changes = t.offsetAt(row.zone, day.start) !== t.offsetAt(row.zone, day.end);
  const difference = i === 0 ? null : t.differenceText(offset - t.offsetAt(home(), at));
  const cells = el('div', { class: 'tz-cells', 'aria-hidden': 'true' });
  let previous = null;
  for (const ms of day.hours) {
    const c = cell(row.zone, ms, previous);
    previous = c.date;
    cells.append(c.node);
  }
  const button = (label, path, onclick) => el('button', { type: 'button', class: 'tz-remove', title: label, 'aria-label': `${label}: ${row.name}`, onclick }, icon(path));
  return el('div', { class: 'tz-row' },
    el('div', { class: 'tz-head' },
      el('div', {},
        el('div', { class: 'tz-name' }, row.name),
        el('div', { class: 'tz-info' }, [...t.zoneNames(row.zone, at), difference].filter(Boolean).join(' · ')),
        el('div', { class: 'tz-info tz-time' }),
        changes && el('div', { class: 'tz-info' }, el('span', { class: 'change' }, 'Clocks change during this day'))),
      el('div', { class: 'tz-buttons' },
        el('button', {
          type: 'button', class: 'tz-grip', title: 'Drag to move, or use the up and down arrow keys',
          'aria-label': `Move ${row.name}, row ${i + 1} of ${rows.length}. Use the up and down arrow keys.`,
          onkeydown: (e) => moveByKey(e, i),
        }, icon(GRIP)),
        button('Remove', CROSS, () => remove(i)))),
    cells);
}

// Explains why differences are unusual between two places' clock changes.
function drawNotice() {
  const at = moment();
  const found = t.outOfStep(rows, at);
  $('notice').hidden = !found;
  if (!found) return $('notice').replaceChildren();
  const { changed, waiting } = found;
  // Places that change on the same day are named together.
  const list = (places) => {
    const groups = new Map();
    for (const p of places) {
      const when = `to ${p.summer ? 'summer' : 'winter'} time on ${t.dayText(p.date)}`;
      groups.set(when, [...(groups.get(when) ?? []), p.name]);
    }
    return [...groups].map(([when, names]) => `${names.join(', ')} (${when})`).join('; ');
  };
  const next = waiting.reduce((a, b) => (b.at < a.at ? b : a));
  let effect = `Time differences between these places change again on ${t.dayText(next.date)}.`;
  if (changed.length === 1 && waiting.length === 1) {
    const gap = (ms) => t.offsetText(Math.abs(t.offsetAt(changed[0].zone, ms) - t.offsetAt(waiting[0].zone, ms))).slice(4) || '0';
    effect = `The difference between them is ${gap(at)} h on this date, and ${gap(next.at)} h from ${t.dayText(next.date)}.`;
  }
  $('notice').replaceChildren(
    el('p', {}, el('strong', {}, 'Some clocks have changed, others have not. '), effect),
    el('p', {}, `Already changed: ${list(changed)}.`),
    el('p', {}, `Still to change: ${list(waiting)}.`));
}

// The parts that change while dragging: highlight, times and result.
function drawSelection() {
  const span = day.hours.length * t.HOUR;
  const percent = (ms) => `${Math.min(100, Math.max(0, ((ms - day.start) / span) * 100))}%`;
  const now = Date.now();
  document.querySelectorAll('.tz-row').forEach((node, i) => {
    const cells = node.querySelector('.tz-cells');
    cells.querySelectorAll('.tz-sel, .tz-now').forEach((n) => n.remove());
    if (now >= day.start && now < day.end) {
      const line = el('div', { class: 'tz-now' });
      line.style.left = percent(now);
      cells.append(line);
    }
    if (from !== null) {
      const box = el('div', { class: 'tz-sel' });
      box.style.left = percent(from);
      box.style.right = `calc(100% - ${percent(to)})`;
      cells.append(box);
    }
    const clock = (ms) => t.clockText(t.localTime(rows[i].zone, ms), h12());
    node.querySelector('.tz-time').textContent = from !== null ? `${clock(from)} – ${clock(to)}` : `Now ${clock(now)}`;
  });

  $('clear').hidden = from === null;
  $('how').hidden = from !== null;
  drawSelects();
  if (from === null) return $('result').replaceChildren();
  $('result').replaceChildren(
    values(rows.map((r) => {
      const text = t.timeText(r.zone, from, h12());
      const copy = copyButton(text);
      copy.title = `Copy the time for ${r.name}`;
      return [r.name, [el('span', {}, text), copy]];
    })),
    el('div', { class: 'actions' }, copyButton(location.origin + currentUrl(), 'Copy link')));
}

function drawSelects() {
  const clock = (ms) => t.clockText(t.localTime(home(), ms), h12());
  const starts = [];
  for (let ms = day.start; ms < day.end; ms += t.HALF) starts.push(ms);
  // A time chosen in another zone may fall between the half hours of this one.
  if (from !== null && !starts.includes(from)) starts.push(from);
  starts.sort((a, b) => a - b);
  $('start').replaceChildren(from === null && el('option', { value: '' }, 'Not set') || '',
    ...starts.map((ms) => el('option', { value: ms }, clock(ms))));
  $('start').value = from ?? '';

  const lengths = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 24].map((h) => h * t.HOUR);
  const length = from === null ? t.HOUR : to - from;
  if (!lengths.includes(length)) lengths.push(length);
  lengths.sort((a, b) => a - b);
  $('length').replaceChildren(...lengths.map((ms) => el('option', { value: ms }, lengthText(ms / 60000))));
  $('length').value = length;
}

function lengthText(minutes) {
  const h = Math.floor(minutes / 60);
  return [h && `${h} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(' ');
}

function drawDays() {
  const shown = shownDate();
  const now = today();
  // The buttons are replaced, so give the focus back to the same day.
  const focused = $('days').contains(document.activeElement) ? document.activeElement.dataset.date : null;
  $('full-date').textContent = t.slashDate(shown);
  $('days').replaceChildren(...t.dayStrip(shown).map((d) => {
    const weekday = t.dayText(d).slice(0, 3);
    return el('button', {
      type: 'button',
      class: [d === shown && 'chosen', d === now && 'now', t.isWeekend(d) && 'weekend'].filter(Boolean).join(' ') || null,
      'data-date': d,
      'aria-label': t.dayText(d) + (d === now ? ', today' : ''),
      'aria-pressed': String(d === shown),
      disabled: !t.isDate(d),
      onclick: () => setDate(d),
    }, d === shown ? t.monthDay(d) : Number(d.slice(8)),
    el('span', { class: 'tip', 'aria-hidden': 'true' }, d === now ? `${weekday} / Today` : weekday));
  }));
  if (focused) ($('days').querySelector(`[data-date="${focused}"]`) ?? $('days').querySelector('.chosen')).focus();
}

function draw() {
  day = t.dayHours(home(), shownDate());
  drawDays();
  $('grid').replaceChildren(...rows.map(rowNode));
  drawNotice();
  $('key-work').textContent = h12() ? '8 am – 6 pm' : '8:00 – 18:00';
  $('key-edge').textContent = h12() ? '6 – 8 am, 6 – 10 pm' : '6:00 – 8:00, 18:00 – 22:00';
  $('key-night').textContent = h12() ? '10 pm – 6 am' : '22:00 – 6:00';
  drawSelection();
}

// ---- Changes ----

const currentUrl = () => plannerUrl({ rows, date, from, to });

// Browsers limit how often the URL may change, so wait for a pause.
let timer;
function changed() {
  draw();
  clearTimeout(timer);
  timer = setTimeout(() => history.replaceState(null, '', currentUrl()), 300);
}

function rowsChanged() {
  save(SAVED, rows.map((r) => `${r.zone}~${r.name}`));
  changed();
}

function moveByKey(e, i) {
  const to = i + ({ ArrowUp: -1, ArrowDown: 1 }[e.key] ?? 0);
  if (to === i) return;
  e.preventDefault();
  if (to < 0 || to >= rows.length) return;
  const row = rows[i];
  withSlide(() => {
    rows = rows.toSpliced(i, 1).toSpliced(to, 0, row);
    rowsChanged();
  }, row);
  document.querySelectorAll('.tz-grip')[to].focus(); // the row was redrawn
}

function remove(i) {
  rows.splice(i, 1);
  $('message').textContent = '';
  rowsChanged();
  $('add').focus({ preventScroll: true });
}

function add({ zone, name }) {
  closeList();
  $('add').value = '';
  if (rows.some((r) => r.zone === zone && r.name === name)) $('message').textContent = `${name} is already in the list.`;
  else if (rows.length >= MAX_ROWS) $('message').textContent = `The list is full (${MAX_ROWS} rows). Remove one first.`;
  else {
    $('message').textContent = '';
    rows.push({ zone, name });
    rowsChanged();
  }
}

function setDate(next) {
  if (!t.isDate(next)) return;
  if (from !== null) {
    // Keep the chosen time of day and length on the new day.
    const l = t.localTime(home(), from);
    const length = to - from;
    from = t.toMoment(home(), next, l.hour, l.minute);
    to = from + length;
  }
  // Today is not fixed in the link: a saved page opens on the current day.
  date = next === today() ? null : next;
  changed();
}

function choose(a, b) {
  from = a;
  to = b;
}

function clearTime() {
  date = shownDate();
  from = to = null;
  changed();
}

datePicker({
  button: $('open-calendar'), popup: $('calendar'), get: shownDate, today, pick: setDate,
});
$('h12').addEventListener('change', () => { save('timezones.h12', h12()); draw(); });
$('clear').addEventListener('click', clearTime);
$('start').addEventListener('change', () => {
  if (!$('start').value) return;
  const start = Number($('start').value);
  choose(start, start + Number($('length').value));
  changed();
});
$('length').addEventListener('change', () => {
  if (from === null) return; // used once a start is chosen
  to = from + Number($('length').value);
  changed();
});

// ---- Picking on the grid ----

// The half hour under the pointer.
function slotAt(cells, x) {
  const box = cells.getBoundingClientRect();
  const slots = day.hours.length * 2;
  const n = Math.floor(((x - box.left) / box.width) * slots);
  return day.start + Math.min(slots - 1, Math.max(0, n)) * t.HALF;
}
const wholeHour = (ms) => day.start + Math.floor((ms - day.start) / t.HOUR) * t.HOUR;

let drag = null;
$('grid').addEventListener('pointerdown', (e) => {
  const cells = e.target.closest('.tz-cells');
  // Touch scrolls the grid instead; a tap arrives as a click below.
  if (!cells || e.pointerType !== 'mouse' || e.button !== 0) return;
  e.preventDefault();
  drag = { cells, first: slotAt(cells, e.clientX) };
  choose(drag.first, drag.first + t.HALF);
  drawSelection();
});
window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const slot = slotAt(drag.cells, e.clientX);
  choose(Math.min(slot, drag.first), Math.max(slot, drag.first) + t.HALF);
  drawSelection();
});
for (const type of ['pointerup', 'pointercancel']) {
  window.addEventListener(type, () => {
    if (!drag) return;
    drag = null;
    changed();
  });
}
$('grid').addEventListener('click', (e) => {
  const cells = e.target.closest('.tz-cells');
  if (!cells || e.pointerType === 'mouse') return;
  // Half an hour is too narrow for a finger, so a tap takes the whole hour.
  const start = wholeHour(slotAt(cells, e.clientX));
  choose(start, start + t.HOUR);
  changed();
});

// ---- Moving rows ----

// Grab a row by its dots, or with a mouse anywhere on its name. The row follows
// the pointer and the others slide aside; the grid is recalculated on release.
let move = null;

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const screenTop = (node) => node.getBoundingClientRect().top;
// Where a row belongs, ignoring any sliding that is still going on.
const placeOf = (node) => screenTop($('grid')) + node.offsetTop - $('grid').offsetTop;

// Slides a row from an earlier position on the screen to where it belongs.
function slide(node, fromTop) {
  node.getAnimations().forEach((a) => a.cancel());
  const distance = fromTop - placeOf(node);
  if (calm.matches || Math.abs(distance) < 1) return;
  node.animate([{ transform: `translateY(${distance}px)` }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
}

// Runs a change that redraws the grid, then slides every row to its new place.
// `lifted` is a row to keep on top while it lands.
function withSlide(change, lifted) {
  const tops = new Map([...$('grid').children].map((node, i) => [rows[i], screenTop(node)]));
  change();
  [...$('grid').children].forEach((node, i) => {
    if (rows[i] === lifted) {
      node.classList.add('landing');
      setTimeout(() => node.classList.remove('landing'), 180);
    }
    slide(node, tops.get(rows[i]));
  });
}

$('grid').addEventListener('pointerdown', (e) => {
  const head = e.target.closest('.tz-head');
  const grip = e.target.closest('.tz-grip');
  if (move || !head || e.button !== 0 || (!grip && (e.pointerType !== 'mouse' || e.target.closest('button')))) return;
  if (!grip) e.preventDefault(); // no text selection
  const node = head.closest('.tz-row');
  node.getAnimations().forEach((a) => a.cancel());
  move = { node, y: e.clientY, held: e.clientY - screenTop(node), pointer: e.pointerId, before: [...rows] };
  node.classList.add('moving');
  requestAnimationFrame(moveLoop);
});

function moveLoop() {
  if (!move) return;
  // Scroll the page when held near its top or bottom edge.
  const edge = 60;
  if (move.y < edge) window.scrollBy(0, -10);
  else if (move.y > window.innerHeight - edge) window.scrollBy(0, 10);
  moveStep();
  requestAnimationFrame(moveLoop);
}

function moveStep() {
  const { node, y, held } = move;
  const grid = $('grid').getBoundingClientRect();
  const height = node.offsetHeight;
  // The row stays inside the grid.
  const top = Math.max(grid.top, Math.min(grid.bottom - height, y - held));

  const middle = (n) => placeOf(n) + n.offsetHeight / 2;
  const pass = (other, down) => {
    const was = screenTop(other);
    const i = [...$('grid').children].indexOf(node) - (down ? 0 : 1);
    rows.splice(i, 2, rows[i + 1], rows[i]);
    // Move the other row, not this one, so the browser keeps the pointer here.
    if (down) node.before(other); else node.after(other);
    slide(other, was);
  };
  // A row gives way once the moving one covers half of it. The 2 pixels keep
  // two rows from swapping back and forth on a rounding difference.
  let other;
  while ((other = node.nextElementSibling) && top + height > middle(other) + 2) pass(other, true);
  while ((other = node.previousElementSibling) && top < middle(other) - 2) pass(other, false);
  node.style.transform = `translateY(${top - placeOf(node)}px)`;
}

function endMove(cancelled) {
  moveStep(); // include the last bit of movement
  const { node, before } = move;
  const lifted = rows[[...$('grid').children].indexOf(node)];
  move = null;
  withSlide(() => {
    if (cancelled) rows = before;
    if (rows.some((r, i) => r !== before[i])) rowsChanged();
    else draw();
  }, lifted);
}

window.addEventListener('pointermove', (e) => { if (move?.pointer === e.pointerId) move.y = e.clientY; });
window.addEventListener('pointerup', (e) => { if (move?.pointer === e.pointerId) endMove(false); });
window.addEventListener('pointercancel', (e) => { if (move?.pointer === e.pointerId) endMove(true); });
window.addEventListener('keydown', (e) => { if (move && e.key === 'Escape') endMove(true); });

// ---- Search box ----

let found = [];
let active = -1;

function closeList() {
  found = [];
  active = -1;
  $('found').hidden = true;
  $('add').setAttribute('aria-expanded', 'false');
  $('add').removeAttribute('aria-activedescendant');
}

function mark(i) {
  active = i;
  [...$('found').children].forEach((li, n) => li.setAttribute('aria-selected', n === i));
  $('add').setAttribute('aria-activedescendant', `found-${i}`);
  $('found').children[i].scrollIntoView({ block: 'nearest' });
}

function openList() {
  $('message').textContent = '';
  if (!$('add').value.trim()) return closeList();
  found = search($('add').value, from ?? (day.start + day.end) / 2);
  $('found').hidden = false;
  $('add').setAttribute('aria-expanded', 'true');
  if (!found.length) {
    active = -1;
    $('add').removeAttribute('aria-activedescendant');
    return $('found').replaceChildren(el('li', { class: 'none' }, 'Nothing found. Try a larger city nearby, the country, or an offset such as UTC+2.'));
  }
  $('found').replaceChildren(...found.map((f, i) => el('li', { role: 'option', id: `found-${i}`, onclick: () => add(f) },
    el('span', {}, f.name), el('span', { class: 'detail' }, f.detail))));
  mark(0);
}

$('add').addEventListener('input', openList);
$('add').addEventListener('focus', openList);
$('add').addEventListener('blur', closeList);
$('found').addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus, so the click arrives
$('add').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return closeList();
  if (!found.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    mark((active + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    add(found[active]);
  }
});

// ---- Start ----

function start() {
  const link = readHash(location.hash);
  ({ date, from, to } = link);
  rows = link.rows;
  // Without a link: the list from last time, or your own zone and UTC.
  const saved = load(SAVED);
  if (!rows.length && Array.isArray(saved)) rows = parseRows(saved);
  if (!rows.length) {
    const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
    rows = [{ zone: 'Etc/UTC', name: 'UTC' }];
    if (t.isZone(own) && !['UTC', 'Etc/UTC'].includes(own)) rows.unshift({ zone: own, name: zoneLabel(own) });
  }
  draw();
  // On narrow screens, begin at the chosen time or the working day.
  const scroll = document.querySelector('.tz-scroll');
  const cells = document.querySelector('.tz-cells');
  if (scroll.scrollWidth > scroll.clientWidth) {
    const hour = from !== null ? (from - day.start) / t.HOUR - 1 : 7;
    scroll.scrollLeft = (cells.scrollWidth / day.hours.length) * hour;
  }
}

$('h12').checked = load('timezones.h12') === true;
window.addEventListener('popstate', () => { clearTimeout(timer); start(); });
start();
// Move the "now" line, but not during a drag or while a control that would be
// redrawn has the focus.
setInterval(() => {
  if (!drag && !move && !document.activeElement?.closest('#grid, #chosen')) draw();
}, 60000);
