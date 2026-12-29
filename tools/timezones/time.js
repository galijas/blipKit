// Time zone maths. Uses the browser's own IANA time zone data through Intl,
// so offsets are always looked up for one exact moment and never assumed.
//
// Moments are UTC milliseconds. Dates are 'YYYY-MM-DD' text.

export const HOUR = 3600000;
export const HALF = HOUR / 2;
const DAY = 24 * HOUR;

const formats = new Map(); // creating these is slow, so keep them
function format(zone) {
  let f = formats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formats.set(zone, f);
  }
  return f;
}

export function isZone(name) {
  // Some browsers also accept "+02:00", which is an offset and not a zone.
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(name)) return false;
  try { format(name); return true; } catch { return false; }
}

const pad = (n) => String(n).padStart(2, '0');
export const dateText = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
export const addDays = (date, n) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);

export function isDate(text) {
  if (!/^20\d\d-\d\d-\d\d$/.test(text ?? '')) return false;
  const t = Date.parse(text);
  // The second check refuses dates such as 31 February.
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(text);
}

// What the clock and calendar show in a zone at one moment.
export function localTime(zone, ms) {
  const p = {};
  for (const { type, value } of format(zone).formatToParts(ms)) p[type] = Number(value);
  const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return {
    date: dateText(p.year, p.month, p.day),
    hour: p.hour,
    minute: p.minute,
    weekday: new Date(shown).getUTCDay(),
    offset: Math.round((shown - Math.floor(ms / 1000) * 1000) / 60000), // minutes ahead of UTC
  };
}

export const offsetAt = (zone, ms) => localTime(zone, ms).offset;

// The moment a zone's clock shows this date and time.
// When clocks go back a time happens twice: this gives the first.
// When clocks go forward a time is skipped: this gives the same time counted
// from before the change, so a skipped 02:30 becomes 03:30.
export function toMoment(zone, date, hour = 0, minute = 0) {
  const wall = Date.parse(date) + hour * HOUR + minute * 60000;
  const before = offsetAt(zone, wall - DAY);
  const after = offsetAt(zone, wall + DAY);
  for (const offset of [before, after]) {
    const t = wall - offset * 60000;
    if (offsetAt(zone, t) === offset) return t;
  }
  return wall - before * 60000;
}

// The hours of one day in a zone, as moments. Usually 24, but 23 or 25 on the
// days the clocks change.
export function dayHours(zone, date) {
  const start = toMoment(zone, date);
  const end = toMoment(zone, addDays(date, 1));
  const hours = [];
  for (let t = start; t < end; t += HOUR) hours.push(t);
  return { start, end, hours };
}

export function offsetText(minutes) {
  const abs = Math.abs(minutes);
  const sign = minutes < 0 ? '−' : '+';
  return `UTC${minutes === 0 ? '' : sign + Math.floor(abs / 60) + (abs % 60 ? ':' + pad(abs % 60) : '')}`;
}

// Difference to the first row, such as "+5:30 h".
export function differenceText(minutes) {
  return minutes === 0 ? 'same time' : offsetText(minutes).slice(3) + ' h';
}

export function clockText({ hour, minute }, h12) {
  if (!h12) return `${pad(hour)}:${pad(minute)}`;
  return `${hour % 12 || 12}:${pad(minute)} ${hour < 12 ? 'am' : 'pm'}`;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const weekdayName = (n) => DAYS[n];
export function dayText(date) {
  const [y, m, d] = date.split('-').map(Number);
  return `${DAYS[new Date(Date.parse(date)).getUTCDay()]} ${d} ${MONTHS[m - 1]} ${y}`;
}

// ---- Date field and calendar ----

// '2027-03-05' <-> '05/03/2027'
export const dateFieldText = (date) => date.split('-').reverse().join('/');

// Day first, whatever the separator: 5/3/2027, 05.03.2027, 05-03-2027.
// Returns null for anything that is not a real date.
export function parseDateField(text) {
  const m = text.trim().match(/^(\d{1,2})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{4})\.?$/);
  const date = m && `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return isDate(date) ? date : null;
}

// Same day in another month, or that month's last day if it is shorter.
export function addMonths(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return dateText(y, m + n, Math.min(d, last));
}

// Six weeks from Monday to Sunday that cover the month of a date.
export function monthWeeks(date) {
  const first = date.slice(0, 8) + '01';
  const start = addDays(first, -((new Date(first).getUTCDay() + 6) % 7));
  return Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)));
}

export const monthTitle = (date) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;

// "Wed 10 Mar 2027, 15:00 – 16:00 (UTC+1)"
export function rangeText(zone, from, to, h12) {
  const a = localTime(zone, from);
  const b = localTime(zone, to);
  const end = (a.date === b.date ? '' : dayText(b.date) + ', ') + clockText(b, h12);
  const offsets = a.offset === b.offset ? offsetText(a.offset) : `${offsetText(a.offset)}, then ${offsetText(b.offset)}`;
  return `${dayText(a.date)}, ${clockText(a, h12)} – ${end} (${offsets})`;
}

export const copyText = (rows, from, to, h12) =>
  rows.map((r) => `${r.name}: ${rangeText(r.zone, from, to, h12)}`).join('\n');
