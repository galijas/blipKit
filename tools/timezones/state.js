// The planner's state lives after the # in the URL, which browsers never send
// to the server. The chosen time is stored in UTC, so a shared link always
// means the same moment, whatever the first row is.
import { isDate, isZone, HOUR } from './time.js';

export const MAX_ROWS = 20;

// "Europe/Paris" -> "Paris"
export const zoneLabel = (zone) => {
  const fixed = zone.match(/^Etc\/GMT([+-])(\d+)$/);
  // The signs in these names are the wrong way round: Etc/GMT-2 is UTC+2.
  if (fixed) return `UTC${fixed[1] === '-' ? '+' : '−'}${fixed[2]}`;
  return zone.split('/').at(-1).replaceAll('_', ' ');
};

const stamp = (ms) => new Date(ms).toISOString().slice(0, 16) + 'Z';

export function plannerUrl({ rows, date, from, to }) {
  const p = new URLSearchParams();
  if (from != null) {
    p.set('from', stamp(from));
    p.set('to', stamp(to));
  } else if (date) p.set('date', date);
  for (const r of rows) p.append('z', r.name === zoneLabel(r.zone) ? r.zone : `${r.zone}~${r.name}`);
  const hash = p.toString().replaceAll('%2F', '/').replaceAll('%3A', ':').replaceAll('%7E', '~');
  return '/timezones' + (hash ? '#' + hash : '');
}

export function parseRows(list) {
  return list.map((text) => {
    const [zone, ...name] = String(text).split('~');
    return { zone, name: name.join('~').trim().slice(0, 60) || zoneLabel(zone) };
  }).filter((r) => isZone(r.zone)).slice(0, MAX_ROWS);
}

// Links can be edited by anyone, so anything that makes no sense is left out.
export function readHash(hash) {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const moment = (key) => {
    const s = p.get(key) ?? '';
    return /^20\d\d-\d\d-\d\dT\d\d:\d\dZ$/.test(s) ? Date.parse(s) : NaN;
  };
  const from = moment('from');
  const to = moment('to');
  const ok = to > from && to - from <= 24 * HOUR;
  return {
    rows: parseRows(p.getAll('z')),
    date: isDate(p.get('date')) ? p.get('date') : null,
    from: ok ? from : null,
    to: ok ? to : null,
  };
}
