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

// Usual letters for time zones, by the English name the browser gives for a
// moment, with the offset they stand for in minutes. The letters are shown only
// if the offset fits. Names without well-known letters are left out.
const LETTERS = {
  'Greenwich Mean Time': ['GMT', 0], 'British Summer Time': ['BST', 60], 'Irish Standard Time': ['IST', 60],
  'Western European Standard Time': ['WET', 0], 'Western European Summer Time': ['WEST', 60],
  'Central European Standard Time': ['CET', 60], 'Central European Summer Time': ['CEST', 120],
  'Eastern European Standard Time': ['EET', 120], 'Eastern European Summer Time': ['EEST', 180],
  'Moscow Standard Time': ['MSK', 180], 'Türkiye Standard Time': ['TRT', 180],
  'Newfoundland Standard Time': ['NST', -210], 'Newfoundland Daylight Time': ['NDT', -150],
  'Atlantic Standard Time': ['AST', -240], 'Atlantic Daylight Time': ['ADT', -180],
  'Eastern Standard Time': ['EST', -300], 'Eastern Daylight Time': ['EDT', -240],
  'Central Standard Time': ['CST', -360], 'Central Daylight Time': ['CDT', -300],
  'Mountain Standard Time': ['MST', -420], 'Mountain Daylight Time': ['MDT', -360],
  'Pacific Standard Time': ['PST', -480], 'Pacific Daylight Time': ['PDT', -420],
  'Alaska Standard Time': ['AKST', -540], 'Alaska Daylight Time': ['AKDT', -480],
  'Hawaii-Aleutian Standard Time': ['HST', -600],
  'Brasilia Standard Time': ['BRT', -180], 'Argentina Standard Time': ['ART', -180], 'Colombia Standard Time': ['COT', -300],
  'Chile Standard Time': ['CLT', -240], 'Chile Summer Time': ['CLST', -180],
  'West Africa Time': ['WAT', 60], 'West Africa Standard Time': ['WAT', 60],
  'Central Africa Time': ['CAT', 120], 'East Africa Time': ['EAT', 180], 'South Africa Standard Time': ['SAST', 120],
  'Israel Standard Time': ['IST', 120], 'Israel Daylight Time': ['IDT', 180],
  'Arabian Standard Time': ['AST', 180], 'Iran Standard Time': ['IRST', 210], 'Gulf Standard Time': ['GST', 240],
  'Afghanistan Time': ['AFT', 270], 'Pakistan Standard Time': ['PKT', 300], 'India Standard Time': ['IST', 330],
  'Nepal Time': ['NPT', 345], 'Bangladesh Standard Time': ['BST', 360], 'Myanmar Time': ['MMT', 390],
  'Indochina Time': ['ICT', 420], 'Western Indonesia Time': ['WIB', 420], 'Central Indonesia Time': ['WITA', 480],
  'Eastern Indonesia Time': ['WIT', 540], 'China Standard Time': ['CST', 480], 'Hong Kong Standard Time': ['HKT', 480],
  'Singapore Standard Time': ['SGT', 480], 'Philippine Standard Time': ['PHT', 480],
  'Korean Standard Time': ['KST', 540], 'Japan Standard Time': ['JST', 540],
  'Australian Western Standard Time': ['AWST', 480],
  'Australian Central Standard Time': ['ACST', 570], 'Australian Central Daylight Time': ['ACDT', 630],
  'Australian Eastern Standard Time': ['AEST', 600], 'Australian Eastern Daylight Time': ['AEDT', 660],
  'New Zealand Standard Time': ['NZST', 720], 'New Zealand Daylight Time': ['NZDT', 780],
};
// These follow British time, but browsers have no name for their summer time.
const BRITISH = ['Europe/Guernsey', 'Europe/Isle_of_Man', 'Europe/Jersey'];

const nameFormats = new Map();
function zoneLetters(zone, ms, offset) {
  if (BRITISH.includes(zone) && offset === 60) return 'BST';
  let f = nameFormats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'long' });
    nameFormats.set(zone, f);
  }
  const name = f.formatToParts(ms).find((p) => p.type === 'timeZoneName')?.value;
  const [letters, expected] = LETTERS[name] ?? [];
  return expected === offset ? letters : null;
}

// What a zone is called at one moment: ['EST', 'UTC−5'], or only the offset.
export function zoneNames(zone, ms) {
  const offset = offsetAt(zone, ms);
  const letters = zoneLetters(zone, ms, offset);
  if (!letters) return [offsetText(offset)];
  return [letters, offset === 0 ? 'UTC+0' : offsetText(offset)];
}

// Difference to the first row, such as "+5:30 h".
export function differenceText(minutes) {
  return minutes === 0 ? 'same time' : offsetText(minutes).slice(3) + '\u00a0h';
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

// ---- Clock changes ----

const changeLists = new Map();

// All clock changes of a zone in one year: [{ at, before, after }], with the
// offsets in minutes. Looks a week at a time, then narrows down to the second.
export function clockChanges(zone, year) {
  const key = `${zone} ${year}`;
  if (changeLists.has(key)) return changeLists.get(key);
  const list = [];
  const end = Date.UTC(year + 1, 0, 1);
  let from = Date.UTC(year, 0, 1);
  let before = offsetAt(zone, from);
  while (from < end) {
    const to = Math.min(from + 7 * DAY, end);
    const after = offsetAt(zone, to);
    if (after !== before) {
      let low = from;
      let high = to;
      while (high - low > 1000) {
        const mid = low + Math.floor((high - low) / 2000) * 1000;
        if (offsetAt(zone, mid) === before) low = mid; else high = mid;
      }
      list.push({ at: high, before, after });
    }
    before = after;
    from = to;
  }
  changeLists.set(key, list);
  return list;
}

// Finds places that have changed their clocks while others in the list still
// have to, such as New York and Paris in the second half of March. Longer gaps
// than this are the normal difference between summer and winter.
const MAX_GAP = 70 * DAY;

export function outOfStep(rows, ms) {
  const year = new Date(ms).getUTCFullYear();
  const places = rows.map((row) => {
    const list = [year - 1, year, year + 1].flatMap((y) => clockChanges(row.zone, y));
    return { row, last: list.findLast((c) => c.at <= ms), next: list.find((c) => c.at > ms) };
  });
  const pair = (a, b) => a.row.zone !== b.row.zone && a.last && b.next && b.next.at - a.last.at <= MAX_GAP;
  const entry = ({ row }, change) => ({
    name: row.name,
    zone: row.zone,
    at: change.at,
    date: localTime(row.zone, change.at).date,
    summer: change.after > change.before, // clocks go forward
  });
  const changed = places.filter((a) => places.some((b) => pair(a, b))).map((a) => entry(a, a.last));
  const waiting = places.filter((b) => places.some((a) => pair(a, b))).map((b) => entry(b, b.next));
  return changed.length ? { changed, waiting } : null;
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

// "Wed 10 Mar 2027, 15:00 – 16:00 (CET, UTC+1)"
export function rangeText(zone, from, to, h12) {
  const a = localTime(zone, from);
  const b = localTime(zone, to);
  const end = (a.date === b.date ? '' : dayText(b.date) + ', ') + clockText(b, h12);
  const names = [...new Set([from, to].map((ms) => zoneNames(zone, ms).join(', ')))].join(' → ');
  return `${dayText(a.date)}, ${clockText(a, h12)} – ${end} (${names})`;
}

export const copyText = (rows, from, to, h12) =>
  rows.map((r) => `${r.name}: ${rangeText(r.zone, from, to, h12)}`).join('\n');
