// Search over cities, countries, states and time zones.
import { PLACES, ZONES } from './places.js';
import { isZone, offsetAt, offsetText } from './time.js';
import { zoneLabel } from './state.js';

// Time zones people know by name: [name, abbreviations, IANA zone].
// They follow the clock changes of that zone, so EST also finds Eastern Time
// in summer. Short names used by several zones find all of them.
const NAMED = [
  ['UTC', 'UTC GMT Z Zulu Coordinated Universal Time', 'Etc/UTC'],
  ['UK Time', 'GMT BST Greenwich British', 'Europe/London'],
  ['Irish Time', 'GMT IST', 'Europe/Dublin'],
  ['Western European Time', 'WET WEST', 'Europe/Lisbon'],
  ['Central European Time', 'CET CEST MEZ', 'Europe/Paris'],
  ['Eastern European Time', 'EET EEST', 'Europe/Athens'],
  ['Moscow Time', 'MSK', 'Europe/Moscow'],
  ['Turkey Time', 'TRT', 'Europe/Istanbul'],
  ['Eastern Time', 'ET EST EDT', 'America/New_York'],
  ['Central Time', 'CT CST CDT', 'America/Chicago'],
  ['Mountain Time', 'MT MST MDT', 'America/Denver'],
  ['Mountain Time, no clock change', 'MST Arizona', 'America/Phoenix'],
  ['Pacific Time', 'PT PST PDT', 'America/Los_Angeles'],
  ['Alaska Time', 'AKST AKDT', 'America/Anchorage'],
  ['Hawaii Time', 'HST', 'Pacific/Honolulu'],
  ['Atlantic Time', 'AT AST ADT', 'America/Halifax'],
  ['Newfoundland Time', 'NST NDT', 'America/St_Johns'],
  ['Brasilia Time', 'BRT', 'America/Sao_Paulo'],
  ['Argentina Time', 'ART', 'America/Argentina/Buenos_Aires'],
  ['Chile Time', 'CLT CLST', 'America/Santiago'],
  ['Colombia Time', 'COT', 'America/Bogota'],
  ['West Africa Time', 'WAT', 'Africa/Lagos'],
  ['Central Africa Time', 'CAT', 'Africa/Maputo'],
  ['East Africa Time', 'EAT', 'Africa/Nairobi'],
  ['South Africa Time', 'SAST', 'Africa/Johannesburg'],
  ['Israel Time', 'IST IDT', 'Asia/Jerusalem'],
  ['Arabia Time', 'AST', 'Asia/Riyadh'],
  ['Iran Time', 'IRST', 'Asia/Tehran'],
  ['Gulf Time', 'GST', 'Asia/Dubai'],
  ['Afghanistan Time', 'AFT', 'Asia/Kabul'],
  ['Pakistan Time', 'PKT', 'Asia/Karachi'],
  ['India Time', 'IST Indian Standard Time', 'Asia/Kolkata'],
  ['Nepal Time', 'NPT', 'Asia/Kathmandu'],
  ['Bangladesh Time', 'BST', 'Asia/Dhaka'],
  ['Myanmar Time', 'MMT', 'Asia/Yangon'],
  ['Indochina Time', 'ICT', 'Asia/Bangkok'],
  ['Western Indonesia Time', 'WIB', 'Asia/Jakarta'],
  ['China Time', 'CST', 'Asia/Shanghai'],
  ['Hong Kong Time', 'HKT', 'Asia/Hong_Kong'],
  ['Singapore Time', 'SGT', 'Asia/Singapore'],
  ['Philippine Time', 'PHT PST', 'Asia/Manila'],
  ['Korea Time', 'KST', 'Asia/Seoul'],
  ['Japan Time', 'JST', 'Asia/Tokyo'],
  ['Australian Western Time', 'AWST', 'Australia/Perth'],
  ['Australian Central Time', 'ACST ACDT', 'Australia/Adelaide'],
  ['Australian Eastern Time', 'AEST AEDT', 'Australia/Sydney'],
  ['Australian Eastern Time, no clock change', 'AEST Queensland', 'Australia/Brisbane'],
  ['New Zealand Time', 'NZST NZDT', 'Pacific/Auckland'],
];

const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[_/.,'’()-]+/g, ' ').replace(/\s+/g, ' ').trim();

let entries;
function allEntries() {
  if (entries) return entries;
  const countries = new Intl.DisplayNames('en', { type: 'region' });
  const make = (name, detail, zone, words, rank) => ({ name, detail, zone, key: plain(name), words: plain(`${name} ${words}`), rank });
  const names = new Set([...ZONES, ...(Intl.supportedValuesOf?.('timeZone') ?? [])]);
  entries = [
    ...NAMED.map(([name, short, zone]) => make(name, short.split(' ').filter((w) => /^[A-Z]{2,}$/.test(w)).join(', '), zone, short, 0)),
    // PLACES starts with the biggest city; the sort below keeps that order.
    ...PLACES.map(([name, cc, zone, state]) => {
      const country = countries.of(cc);
      return make(name, state ? `${state}, ${country}` : country, ZONES[zone], `${state ?? ''} ${country} ${cc === 'US' ? 'USA' : cc === 'GB' ? 'UK' : ''}`, 1);
    }),
    ...[...names].sort().map((zone) => make(zone, 'Time zone', zone, '', 2)),
  ];
  return entries;
}

// "UTC+2", "gmt -3", "+5:30" -> minutes, otherwise null.
function parseOffset(text) {
  const m = text.match(/^(?:utc|gmt)?\s*([+\-−])\s*(\d{1,2})(?::?([0-5]\d))?$/i);
  if (!m) return null;
  const minutes = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return minutes > 14 * 60 ? null : minutes * (m[1] === '+' ? 1 : -1);
}

// `at` is the moment used to find zones by offset.
export function search(text, at, limit = 12) {
  const typed = text.trim();
  if (!typed) return [];

  const offset = parseOffset(typed);
  if (offset !== null) {
    const found = [];
    const h = offset / 60;
    if (h === 0) found.push({ name: 'UTC', detail: 'Never changes', zone: 'Etc/UTC' });
    else if (Number.isInteger(h) && h >= -12) {
      const zone = `Etc/GMT${h > 0 ? '-' : '+'}${Math.abs(h)}`; // reversed sign, see zoneLabel
      found.push({ name: zoneLabel(zone), detail: 'Fixed, never changes', zone });
    }
    const same = (zone) => isZone(zone) && offsetAt(zone, at) === offset;
    const used = new Set(found.map((f) => f.zone));
    for (const e of [...allEntries().filter((x) => x.rank === 0), ...allEntries().filter((x) => x.rank === 2)]) {
      if (found.length >= limit) break;
      if (used.has(e.zone) || !same(e.zone)) continue;
      used.add(e.zone);
      found.push({ name: e.rank === 2 ? zoneLabel(e.zone) : e.name, detail: `${offsetText(offset)} on this date`, zone: e.zone });
    }
    return found;
  }

  const q = plain(typed);
  if (!q) return [];
  const parts = q.split(' ');
  const hits = [];
  for (const e of allEntries()) {
    const words = e.words.split(' ');
    // Every typed word must start a word of the entry, in any order.
    if (!parts.every((p) => words.some((w) => w.startsWith(p)))) continue;
    const score = e.key === q ? 0 : e.rank === 0 && parts.length === 1 && words.includes(q) ? 1 : e.key.startsWith(q) ? 2 : 3;
    hits.push({ e, score: score * 10 + e.rank });
  }
  hits.sort((a, b) => a.score - b.score);
  const found = [];
  for (const { e } of hits) {
    if (found.length >= limit) break;
    if (isZone(e.zone)) found.push({ name: e.rank === 2 ? zoneLabel(e.zone) : e.name, detail: e.rank === 2 ? e.zone : e.detail, zone: e.zone });
  }
  // Any other valid IANA name, such as an old spelling the lists do not have.
  if (!found.length && typed.includes('/') && isZone(typed)) found.push({ name: zoneLabel(typed), detail: typed, zone: typed });
  return found;
}
