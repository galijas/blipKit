// A date field that always reads DD/MM/YYYY, with a calendar that starts on
// Monday. The browser's own date field follows the visitor's system instead,
// and a page cannot change that.
import { el } from '/web/ui.js';
import { addDays, addMonths, dateFieldText, dayText, isDate, monthTitle, monthWeeks, parseDateField } from './time.js';

const DAYS = [['Mo', 'Monday'], ['Tu', 'Tuesday'], ['We', 'Wednesday'], ['Th', 'Thursday'], ['Fr', 'Friday'], ['Sa', 'Saturday'], ['Su', 'Sunday']];

// input, button and popup are elements in the page. get() and today() return
// 'YYYY-MM-DD', pick(date) takes a new date, and problem(text) shows an error.
export function datePicker({ input, button, popup, get, today, pick, problem }) {
  let cursor; // the day the keyboard is on; its month is the one shown

  const title = el('div', { class: 'cal-title', 'aria-live': 'polite' });
  const body = el('tbody');
  const turn = (n) => { cursor = clamp(addMonths(cursor, n)); draw(); };
  popup.append(
    el('div', { class: 'cal-top' },
      el('button', { type: 'button', 'aria-label': 'Previous month', onclick: () => turn(-1) }, '‹'),
      title,
      el('button', { type: 'button', 'aria-label': 'Next month', onclick: () => turn(1) }, '›')),
    el('table', {},
      el('thead', {}, el('tr', {}, DAYS.map(([short, long]) => el('th', { scope: 'col', abbr: long }, short)))),
      body));

  const clamp = (d) => (d < '2000-01-01' ? '2000-01-01' : d > '2099-12-31' ? '2099-12-31' : d);

  function draw() {
    title.textContent = monthTitle(cursor);
    const now = today();
    body.replaceChildren(...monthWeeks(cursor).map((week) => el('tr', {}, week.map((d) => el('td', {},
      el('button', {
        type: 'button',
        class: [d.slice(0, 7) !== cursor.slice(0, 7) && 'other', d === get() && 'chosen', d === now && 'now'].filter(Boolean).join(' ') || null,
        'data-date': d,
        'aria-label': dayText(d) + (d === now ? ', today' : ''),
        'aria-pressed': String(d === get()),
        tabindex: d === cursor ? 0 : -1,
        disabled: !isDate(d),
        onclick: () => { close(true); pick(d); },
      }, Number(d.slice(8))))))));
  }

  const focusDay = () => body.querySelector('[tabindex="0"]').focus();

  function open(withKeyboard) {
    cursor = get();
    draw();
    popup.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    if (withKeyboard) focusDay();
  }

  function close(returnFocus) {
    if (popup.hidden) return;
    popup.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (returnFocus) button.focus();
  }

  button.addEventListener('click', () => (popup.hidden ? open(true) : close(true)));
  input.addEventListener('click', () => { if (popup.hidden) open(false); });

  body.addEventListener('keydown', (e) => {
    const weekday = (new Date(cursor).getUTCDay() + 6) % 7; // Monday is 0
    const next = {
      ArrowLeft: () => addDays(cursor, -1), ArrowRight: () => addDays(cursor, 1),
      ArrowUp: () => addDays(cursor, -7), ArrowDown: () => addDays(cursor, 7),
      Home: () => addDays(cursor, -weekday), End: () => addDays(cursor, 6 - weekday),
      PageUp: () => addMonths(cursor, -1), PageDown: () => addMonths(cursor, 1),
    }[e.key];
    if (!next) return;
    e.preventDefault();
    cursor = clamp(next());
    draw();
    focusDay();
  });

  // Close on Escape, on a click elsewhere, and when the focus moves away.
  const inside = (node) => popup.contains(node) || node === input || button.contains(node);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !popup.hidden) close(popup.contains(document.activeElement)); });
  document.addEventListener('pointerdown', (e) => { if (!inside(e.target)) close(false); });
  document.addEventListener('focusin', (e) => { if (!inside(e.target)) close(false); });

  // A typed date is used as soon as it is complete. Waiting until the field is
  // left would redraw the page under the click that leaves it, and lose it.
  input.addEventListener('input', () => {
    const d = parseDateField(input.value);
    if (!d) return;
    problem('');
    if (d !== get()) pick(d);
    if (!popup.hidden) { cursor = d; draw(); }
  });
  // On Enter or when leaving the field: tidy up the text, or say what is wrong.
  input.addEventListener('change', () => {
    close(false);
    if (!parseDateField(input.value)) problem(`"${input.value}" is not a date between 2000 and 2099. Use DD/MM/YYYY, such as 31/12/2027.`);
    input.value = dateFieldText(get());
  });
}
