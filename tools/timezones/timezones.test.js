import test from 'node:test';
import assert from 'node:assert/strict';
import * as t from './time.js';
import { search } from './search.js';
import { plannerUrl, readHash, zoneLabel, MAX_ROWS } from './state.js';
import { PLACES, ZONES } from './places.js';

const at = (iso) => Date.parse(iso);
const clock = (zone, iso) => t.clockText(t.localTime(zone, at(iso)));
const iso = (ms) => new Date(ms).toISOString().slice(0, 16) + 'Z';

test('New York and Paris: the gap changes while only one has changed clocks', () => {
  const gap = (when) => (t.offsetAt('Europe/Paris', at(when)) - t.offsetAt('America/New_York', at(when))) / 60;
  // In 2027 the US changes on 14 March and 7 November, the EU on 28 March and 31 October.
  assert.equal(gap('2027-03-10T12:00Z'), 6);
  assert.equal(gap('2027-03-20T12:00Z'), 5);
  assert.equal(gap('2027-03-30T12:00Z'), 6);
  assert.equal(gap('2027-11-03T12:00Z'), 5);
  assert.equal(gap('2027-11-10T12:00Z'), 6);
});

test('exact moment of a change', () => {
  assert.equal(clock('America/New_York', '2027-03-14T06:59Z'), '01:59');
  assert.equal(clock('America/New_York', '2027-03-14T07:00Z'), '03:00');
  assert.equal(clock('Europe/Paris', '2027-10-31T00:59Z'), '02:59');
  assert.equal(clock('Europe/Paris', '2027-10-31T01:00Z'), '02:00');
});

test('half-hour and 45-minute zones', () => {
  assert.equal(clock('Asia/Kolkata', '2027-01-01T00:00Z'), '05:30');
  assert.equal(clock('Asia/Kathmandu', '2027-01-01T00:00Z'), '05:45');
  assert.equal(t.offsetText(t.offsetAt('America/St_Johns', at('2027-01-01T00:00Z'))), 'UTC−3:30');
  assert.equal(t.offsetAt('Australia/Lord_Howe', at('2027-01-01T00:00Z')), 660); // summer: +11
  assert.equal(t.offsetAt('Australia/Lord_Howe', at('2027-07-01T00:00Z')), 630); // a half-hour change
});

test('days have 23, 24 or 25 hours', () => {
  const n = (zone, date) => t.dayHours(zone, date).hours.length;
  assert.equal(n('Europe/Paris', '2027-01-15'), 24);
  assert.equal(n('Europe/Paris', '2027-03-28'), 23);
  assert.equal(n('Europe/Paris', '2027-10-31'), 25);
  assert.equal(n('America/New_York', '2027-03-14'), 23);
  assert.equal(n('America/New_York', '2027-11-07'), 25);
  assert.equal(n('Asia/Kolkata', '2027-03-28'), 24);
  assert.equal(iso(t.dayHours('Asia/Kolkata', '2027-03-28').start), '2027-03-27T18:30Z');
});

test('skipped and repeated times', () => {
  assert.equal(iso(t.toMoment('America/New_York', '2027-03-14', 2, 30)), '2027-03-14T07:30Z'); // shown as 03:30
  assert.equal(iso(t.toMoment('America/New_York', '2027-11-07', 1, 30)), '2027-11-07T05:30Z'); // the first 01:30
  // Santiago changes at midnight, so that day starts at 01:00.
  assert.equal(clock('America/Santiago', iso(t.toMoment('America/Santiago', '2025-09-07'))), '01:00');
});

test('every time converts back to itself, across a year', () => {
  for (const zone of ['America/New_York', 'Europe/Paris', 'Asia/Kathmandu', 'Australia/Lord_Howe', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
    for (let d = '2027-01-01'; d < '2028-01-01'; d = t.addDays(d, 1)) {
      const l = t.localTime(zone, t.toMoment(zone, d, 12));
      assert.deepEqual([l.date, l.hour, l.minute], [d, 12, 0], `${zone} ${d}`);
    }
  }
});

test('zone letters follow the season', () => {
  const winter = at('2027-01-15T12:00Z');
  const summer = at('2027-07-15T12:00Z');
  const text = (zone, ms) => t.zoneNames(zone, ms).join(' ');
  for (const [zone, w, s] of [
    ['America/New_York', 'EST UTC−5', 'EDT UTC−4'], ['America/Los_Angeles', 'PST UTC−8', 'PDT UTC−7'],
    ['America/Phoenix', 'MST UTC−7', 'MST UTC−7'], ['Europe/London', 'GMT UTC+0', 'BST UTC+1'],
    ['Europe/Jersey', 'GMT UTC+0', 'BST UTC+1'], ['Europe/Dublin', 'GMT UTC+0', 'IST UTC+1'],
    ['Europe/Sarajevo', 'CET UTC+1', 'CEST UTC+2'], ['Europe/Athens', 'EET UTC+2', 'EEST UTC+3'],
    ['Asia/Kolkata', 'IST UTC+5:30', 'IST UTC+5:30'], ['Australia/Sydney', 'AEDT UTC+11', 'AEST UTC+10'],
    ['Etc/UTC', 'UTC', 'UTC'], ['Etc/GMT-2', 'UTC+2', 'UTC+2'], ['Asia/Tashkent', 'UTC+5', 'UTC+5'],
  ]) assert.deepEqual([text(zone, winter), text(zone, summer)], [w, s], zone);
  // Letters change at the same moment as the clocks.
  assert.equal(text('America/New_York', at('2027-03-14T06:59Z')), 'EST UTC−5');
  assert.equal(text('America/New_York', at('2027-03-14T07:00Z')), 'EDT UTC−4');
});

test('clock changes in a year', () => {
  const list = (zone, year = 2027) => t.clockChanges(zone, year).map((c) => [iso(c.at), c.after - c.before]);
  assert.deepEqual(list('America/New_York'), [['2027-03-14T07:00Z', 60], ['2027-11-07T06:00Z', -60]]);
  assert.deepEqual(list('Europe/Sarajevo'), [['2027-03-28T01:00Z', 60], ['2027-10-31T01:00Z', -60]]);
  assert.deepEqual(list('Australia/Lord_Howe').map((c) => c[1]), [-30, 30]);
  for (const zone of ['Asia/Kolkata', 'America/Phoenix', 'Etc/UTC']) assert.deepEqual(list(zone), [], zone);
});

test('warns while some places have changed their clocks and others have not', () => {
  const rows = (...list) => list.map((zone) => ({ zone, name: zoneLabel(zone) }));
  const check = (when, ...list) => {
    const r = t.outOfStep(rows(...list), at(when));
    return r && [r.changed.map((c) => `${c.name} ${c.date} ${c.summer}`), r.waiting.map((c) => `${c.name} ${c.date} ${c.summer}`)];
  };
  const NY = 'America/New_York', PAR = 'Europe/Paris', IND = 'Asia/Kolkata', SYD = 'Australia/Sydney';
  const spring = [['New York 2027-03-14 true'], ['Paris 2027-03-28 true']];
  assert.equal(check('2027-03-14T06:59Z', NY, PAR), null);
  assert.deepEqual(check('2027-03-14T07:00Z', NY, PAR), spring);
  assert.deepEqual(check('2027-03-20T12:00Z', PAR, IND, 'Etc/UTC', NY), spring); // order and other rows do not matter
  assert.deepEqual(check('2027-03-28T00:59Z', NY, PAR), spring);
  assert.equal(check('2027-03-28T01:00Z', NY, PAR), null);
  assert.deepEqual(check('2027-11-03T12:00Z', NY, PAR), [['Paris 2027-10-31 false'], ['New York 2027-11-07 false']]);
  // Opposite seasons: Sydney goes to summer time while Paris still has to leave it.
  assert.deepEqual(check('2027-10-15T12:00Z', PAR, SYD), [['Sydney 2027-10-03 true'], ['Paris 2027-10-31 false']]);
  // Nothing to warn about: same rules, no changes, or simply summer and winter.
  assert.equal(check('2027-03-20T12:00Z', PAR, 'Europe/London', IND), null);
  assert.equal(check('2027-03-20T12:00Z', NY, IND), null);
  for (const d of ['2027-01-15', '2027-06-15', '2027-12-15']) assert.equal(check(d + 'T12:00Z', NY, PAR, SYD), null, d);
});

test('text for copying', () => {
  const rows = [{ name: 'Paris', zone: 'Europe/Paris' }, { name: 'New York', zone: 'America/New_York' }, { name: 'India', zone: 'Asia/Kolkata' }];
  assert.equal(t.copyText(rows, at('2027-03-20T18:00Z'), at('2027-03-20T19:00Z')), [
    'Paris: Sat 20 Mar 2027, 19:00 – 20:00 (CET, UTC+1)',
    'New York: Sat 20 Mar 2027, 14:00 – 15:00 (EDT, UTC−4)',
    'India: Sat 20 Mar 2027, 23:30 – Sun 21 Mar 2027, 00:30 (IST, UTC+5:30)'].join('\n'));
  assert.equal(t.rangeText('Europe/Paris', at('2027-03-28T00:30Z'), at('2027-03-28T01:30Z')),
    'Sun 28 Mar 2027, 01:30 – 03:30 (CET, UTC+1 → CEST, UTC+2)');
  assert.equal(t.clockText({ hour: 0, minute: 5 }, true), '12:05 am');
  assert.equal(t.clockText({ hour: 12, minute: 0 }, true), '12:00 pm');
});

test('dates and zones from outside are checked', () => {
  for (const d of ['2027-02-31', '2027-13-01', '1999-01-01', 'x', '', null]) assert.equal(t.isDate(d), false, d);
  for (const z of ['Mars/Base', '+02:00', '', '<b>']) assert.equal(t.isZone(z), false, z);
});

test('the date field reads day first', () => {
  assert.equal(t.dateFieldText('2027-03-05'), '05/03/2027');
  for (const s of ['05/03/2027', '5/3/2027', '05.03.2027', '5. 3. 2027.', '05-03-2027', ' 05/03/2027 ']) assert.equal(t.parseDateField(s), '2027-03-05', s);
  assert.equal(t.parseDateField('29/02/2028'), '2028-02-29');
  for (const s of ['29/02/2027', '31/04/2027', '03/20/2027', '2027/03/05', '05/03/27', '05/03/1999', '', 'x']) assert.equal(t.parseDateField(s), null, s);
});

test('calendar weeks run from Monday to Sunday', () => {
  for (let d = '2026-01-15'; d < '2029-01-01'; d = t.addMonths(d, 1)) {
    const weeks = t.monthWeeks(d);
    assert.ok(weeks.every((w) => w.length === 7 && t.dayText(w[0]).startsWith('Mon') && t.dayText(w[6]).startsWith('Sun')), d);
    assert.ok(weeks[0].includes(d.slice(0, 8) + '01'), d);
    const last = t.addDays(t.addMonths(d.slice(0, 8) + '01', 1), -1);
    assert.ok(weeks.flat().includes(last), last);
  }
  assert.equal(t.monthWeeks('2027-03-20')[0][0], '2027-03-01'); // starts on a Monday
  assert.equal(t.monthWeeks('2027-08-20')[0][0], '2027-07-26'); // starts on a Sunday
  assert.equal(t.monthTitle('2027-08-20'), 'Aug 2027');
});

test('moving by months stays inside the month', () => {
  assert.equal(t.addMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(t.addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(t.addMonths('2027-12-15', 1), '2028-01-15');
  assert.equal(t.addMonths('2027-01-15', -1), '2026-12-15');
  assert.equal(t.addMonths('2027-03-31', -1), '2027-02-28');
});

test('a shared link gives back the same plan, all after the #', () => {
  const s = {
    rows: [{ zone: 'America/Los_Angeles', name: 'San Francisco' }, { zone: 'Etc/GMT-2', name: 'UTC+2' }, { zone: 'America/Sao_Paulo', name: 'São Paulo & co ~1' }],
    date: null, from: at('2027-03-20T18:00Z'), to: at('2027-03-20T19:30Z'),
  };
  const url = new URL(plannerUrl(s), 'https://example.com');
  assert.equal(url.pathname + url.search, '/timezones');
  assert.deepEqual(readHash(url.hash), s);
});

test('bad links are cleaned up', () => {
  const none = { rows: [], date: null, from: null, to: null };
  assert.deepEqual(readHash(''), none);
  assert.deepEqual(readHash('#z=Mars/Base&date=2027-02-31&from=2027-03-20T18:00Z&to=2027-03-20T17:00Z'), none);
  assert.deepEqual(readHash('#from=2027-03-20T18:00Z&to=2027-03-29T18:00Z'), none);
  assert.equal(readHash('#' + 'z=UTC&'.repeat(50)).rows.length, MAX_ROWS);
});

const now = at('2027-01-15T12:00Z');
const names = (q, when = now) => search(q, when).map((r) => r.name);
const zones = (q, when = now) => search(q, when).map((r) => r.zone);

test('search finds cities, countries and states', () => {
  assert.equal(names('sarajevo')[0], 'Sarajevo');
  assert.equal(names('sao paulo')[0], 'São Paulo');
  assert.equal(names('london')[0], 'London');
  assert.ok(zones('bosnia').includes('Europe/Sarajevo'));
  assert.ok(names('texas').includes('Houston'));
  assert.ok(names('portland maine').length === 1);
  assert.deepEqual(search('nosuchplace', now), []);
  assert.deepEqual(search('  ', now), []);
});

test('search finds time zones by name, abbreviation and IANA name', () => {
  for (const [q, zone] of [['CET', 'Europe/Paris'], ['cest', 'Europe/Paris'], ['EST', 'America/New_York'], ['pacific time', 'America/Los_Angeles'],
    ['utc', 'Etc/UTC'], ['JST', 'Asia/Tokyo'], ['Europe/Sarajevo', 'Europe/Sarajevo'], ['asia/kolkata', 'Asia/Kolkata']]) {
    assert.equal(zones(q)[0], zone, q);
  }
  // Shared abbreviations offer each meaning.
  for (const zone of ['Asia/Kolkata', 'Europe/Dublin', 'Asia/Jerusalem']) assert.ok(zones('IST').includes(zone), zone);
});

test('search by offset uses the offset on the date', () => {
  assert.deepEqual([names('UTC+2')[0], zones('UTC+2')[0]], ['UTC+2', 'Etc/GMT-2']);
  assert.equal(t.offsetAt(zones('gmt-5')[0], now), -300);
  assert.ok(zones('+5:30').includes('Asia/Kolkata'));
  assert.ok(!zones('UTC+2').includes('Europe/Paris'));
  assert.ok(zones('UTC+2', at('2027-07-15T12:00Z')).includes('Europe/Paris'));
  assert.deepEqual(names('UTC+99'), []);
});

test('zone labels', () => {
  assert.equal(zoneLabel('America/Argentina/Buenos_Aires'), 'Buenos Aires');
  assert.equal(zoneLabel('Etc/GMT+5'), 'UTC−5');
});

test('every zone in the city list is known, and every city has one', () => {
  assert.deepEqual(ZONES.filter((z) => !t.isZone(z)), []);
  assert.ok(PLACES.every(([name, cc, zone]) => name && cc.length === 2 && ZONES[zone]));
});
