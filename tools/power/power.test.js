import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import * as m from './maths.js';
import * as r from './results.js';
import * as s from './state.js';

const device = (qty, kind, watts = '', name = '') => ({ name, qty: String(qty), kind: String(kind), watts });
const load = (qty, watts, poe = null, name = '') => ({ name, qty: String(qty), watts: String(watts), poe });
const near = (a, b, by) => assert.ok(Math.abs(a - b) < by, `${a} is not near ${b}`);
const poe = (devices, more = {}) => m.poe({ budget: '370', ports: '48', limit: '30', devices, ...more });
const state = (more) => ({ ...s.blank(), ...more });

test('PoE: 30 phones and 4 access points on 370 W', () => {
  const x = poe([device(30, 2), device(4, 4)]);
  assert.deepEqual([x.used, x.free, x.portsLeft, x.nearBudget, x.overBudget], [330, 40, 14, true, false]);
  const text = r.poeResult(state({ budget: '370', ports: '48', devices: [device(30, 2), device(4, 4)] }));
  assert.equal(text.main, '330 W used');
  assert.equal(text.small, '40 W free');
  assert.equal(text.rows[0][1], '370 W, 89% used');
  assert.equal(text.warnings.length, 1);
  assert.match(text.warnings[0], /Above 80%/);
});

test('PoE: watts for each class', () => {
  assert.deepEqual(m.CLASSES.map((_, c) => poe([device(1, c)]).used), [15.4, 4, 7, 15.4, 30, 45, 60, 75, 90]);
  assert.equal(poe([device(24, 3)]).used, 369.6);
  assert.equal(poe([device(2, 'w', '6,5')]).used, 13);
});

test('PoE: warnings', () => {
  // Exactly at a limit is still fine.
  assert.deepEqual([poe([device(8, 'w', '37')]).nearBudget, poe([device(10, 'w', '37')]).overBudget], [false, false]);
  assert.equal(poe([device(10, 'w', '30'), device(1, 'w', '70.1')]).overBudget, true);
  assert.equal(poe([device(48, 1)]).noPorts, false);
  assert.equal(poe([device(49, 1)]).noPorts, true);
  assert.equal(poe([device(1, 3)], { limit: '15.4' }).overLimit.length, 0);
  assert.equal(poe([device(1, 4)], { limit: '15.4' }).overLimit.length, 1);
  assert.equal(poe([device(1, 8)], { limit: '90' }).overLimit.length, 0);
  const all = r.poeResult(state({ budget: '20', ports: '1', limit: '15.4', devices: [device(2, 4, '', 'AP')] }));
  assert.deepEqual(all.warnings, ['Over budget by 40 W. The switch will not power every device.', 'Not enough PoE ports: 2 devices for 1 port.', 'AP needs 30 W, but a port gives at most 15.4 W.']);
});

test('PoE: empty and unfinished input', () => {
  assert.equal(r.poeResult(s.blank()), null);
  assert.equal(poe([device('', 2, '', 'Phone'), device(1, 'w')]).incomplete, 2);
  const open = r.poeResult(state({ devices: [device(3, 2)] }));
  assert.equal(open.small, '');
  assert.match(open.notes[0], /Enter the PoE budget/);
  assert.throws(() => poe([device(1, 2), device('1.5', 2, '', 'Phone')]), /^Error: Device 2 \(Phone\), quantity: enter a whole number/);
  for (const w of ['0', '-5', 'abc', '1e3', '1.2.3']) assert.throws(() => poe([device(1, 'w', w)]), /Device 1, watts/, w);
  assert.throws(() => poe([], { budget: 'x' }), /PoE budget/);
  assert.throws(() => poe([], { ports: '0' }), /PoE ports/);
});

const power = (loads, more = {}) => m.power(state({ loads, ...more }));

test('power: 1000 W', () => {
  const x = power([load(1, 1000)], { price: '0,25' });
  near(x.heat, 3412, 0.5);
  assert.equal(x.kwh, 730);
  near(x.amps, 4.58, 0.005);
  near(x.va, 1052.63, 0.01);
  assert.equal(x.cost, 182.5);
  const text = r.powerResult(state({ loads: [load(2, 500)], price: '0.25', currency: 'EUR' }));
  assert.equal(text.small, '1,053 VA, 4.58 A');
  assert.deepEqual(text.rows.slice(0, 3).map((x) => x[1]), ['3,412 BTU/h', '730 kWh', '182.50 EUR']);
});

test('power: PoE counts as load but not as heat', () => {
  const x = power([load(1, 60, '330'), load(1, 40)]);
  assert.deepEqual([x.watts, x.poe], [430, 330]);
  near(x.heat, 100 * 3.412142, 1e-6);
  assert.equal(power([load(2, 60, '100')]).poe, 200);
});

const UPS = { upsVa: '', upsWatts: '', battery: 'wh', wh: '', batteryVolts: '', batteryAh: '', batteryCount: '', efficiency: '90', usable: '60' };

test('UPS runtime', () => {
  const at500 = power([load(1, 500)]);
  const x = m.ups({ ...UPS, wh: '216' }, at500);
  near(x.minutes, 14, 0.01);
  assert.equal(r.duration(x.minutes), 'about 14 minutes');
  near(m.ups({ ...UPS, battery: 'ah', batteryVolts: '12', batteryAh: '9', batteryCount: '2' }, at500).minutes, 14, 0.01);
  assert.equal(m.ups({ ...UPS, battery: 'ah', batteryVolts: '12' }, at500).partial, true);
  assert.equal(m.ups(UPS, at500), null);
  assert.equal(m.ups({ ...UPS, wh: '216' }, power([load(1, 0)])).minutes, null);
  assert.deepEqual([0.4, 1, 59.4, 59.8, 61, 125, 6000].map(r.duration), ['under 1 minute', 'about 1 minute', 'about 59 minutes', 'about 1 h', 'about 1 h', 'about 2 h 5 min', 'over 100 hours']);
});

test('UPS ratings: both VA and W are checked', () => {
  const x = power([load(1, 950)]); // 1000 VA
  const check = (upsVa, upsWatts) => { const u = m.ups({ ...UPS, upsVa, upsWatts, wh: '500' }, x); return [u.va.over, u.va.near, u.watts.over, u.watts.near, u.minutes === null]; };
  assert.deepEqual(check('1500', '1500'), [false, false, false, false, false]);
  assert.deepEqual(check('1500', '1000'), [false, false, false, true, false]);
  assert.deepEqual(check('1500', '900'), [false, false, true, false, true]);
  assert.deepEqual(check('990', '1500'), [true, false, false, false, true]);
  const text = r.powerResult(state({ loads: [load(1, 950)], upsVa: '1500', upsWatts: '900', wh: '500' }));
  assert.match(text.warnings[0], /950 W is more than the UPS is rated for \(900 W\)/);
  assert.match(text.notes.join(), /no runtime for an overloaded UPS/);
});

test('two feeds', () => {
  const x = power([load(1, 2622)]); // 12 A
  assert.equal(m.feeds({ feedA: '', feedB: '' }, x), null);
  assert.equal(m.feeds({ feedA: '16', feedB: '16' }, x).ok, true);
  assert.deepEqual(m.feeds({ feedA: '16', feedB: '10' }, x).list.map((f) => f.enough), [true, false]);
  assert.equal(m.feeds({ feedA: '16', feedB: '' }, x).complete, false);
  assert.match(r.powerResult(state({ loads: [load(1, 2622)], feedA: '16', feedB: '10' })).warnings[0], /^Feed B \(10 A\) cannot carry the full load of 12 A alone/);
});

test('power: wrong input', () => {
  assert.equal(r.powerResult(s.blank()), null);
  const bad = (more, message) => assert.throws(() => r.powerResult(state({ loads: [load(1, 100)], ...more })), message);
  bad({ volts: '' }, /Voltage/);
  bad({ factor: '1.1' }, /Power factor: enter a number from 0.1 to 1\./);
  bad({ price: 'free' }, /Electricity price/);
  bad({ upsVa: '0' }, /UPS rating in VA/);
  bad({ wh: '100', usable: '0' }, /Usable capacity/);
  bad({ wh: '100', efficiency: '101' }, /UPS efficiency/);
  bad({ feedA: 'x' }, /Feed A/);
  bad({ loads: [load(1, 'x', null, 'NAS')] }, /Load 1 \(NAS\), watts/);
});

test('the link keeps both tabs', () => {
  const full = state({ budget: '370', ports: '48', limit: '60', currency: '€', price: '0.3', battery: 'ah', feedA: '16',
    devices: [device(30, 2, '', 'Phone, desk & "lobby" <b>'), device(1, 'w', '12.5', 'ü#?=')], loads: [load(1, 60, '330', 'PoE switch'), load(2, 90, null, 'NAS')] });
  const url = s.stateUrl('ups', full);
  assert.match(url, /^\/power\/ups#/);
  assert.ok(!url.includes('?'));
  assert.deepEqual(s.readHash(url.slice(url.indexOf('#'))), full);
  assert.equal(s.stateUrl('poe', s.blank()), '/power/poe');
  assert.deepEqual(s.readHash(''), s.blank());
  const odd = s.readHash(`#limit=7&battery=x&d=1,99,,a&d=1,__proto__&l=&${'l=1,2,-,x&'.repeat(80)}`);
  assert.deepEqual([odd.limit, odd.battery, odd.devices[0].kind, odd.devices[1].kind, odd.loads.length], ['30', 'wh', '3', '3', s.MAX_ROWS]);
  assert.equal(s.readHash(s.stateUrl('poe', state({ devices: [device(2, 'w', '6,5')] })).slice(10)).devices[0].watts, '6.5');
});

test('adding the switch to the loads', () => {
  let loads = s.addSwitch(s.blank().loads, 'PoE switch', '60', 330);
  assert.deepEqual(loads, [load(1, 60, '330', 'PoE switch')]);
  loads = s.addSwitch([...loads, load(1, 90)], 'PoE switch', '65', 200);
  assert.deepEqual(loads, [load(1, 65, '200', 'PoE switch'), load(1, 90)]);
  assert.equal(s.addSwitch(loads, 'Second switch', '50', 100).length, 3);
});

test('copy as text', () => {
  const text = r.asText('PoE Budget', r.poeResult(state({ budget: '370', ports: '48', devices: [device(30, 2, '', '<b>Phone</b>'), device(4, 4)] })));
  assert.match(text, /^PoE Budget\n330 W used, 40 W free\nPoE budget: 370 W, 89% used\nPorts: 34 of 48 used, 14 left\n\nWarnings\n- Above 80%/);
  assert.match(text, /<b>Phone<\/b>: 30 × 7 W \(class 2\) = 210 W\nDevice 2: 4 × 30 W \(class 4\) = 120 W/);
  assert.doesNotMatch(r.asText('x', r.powerResult(state({ loads: [load(1, 100)] }))), /null|undefined|NaN/);
});

test('names are only ever shown as text', () => {
  const folder = new URL('.', import.meta.url);
  for (const file of readdirSync(folder).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'))) {
    assert.doesNotMatch(readFileSync(new URL(file, folder), 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|localStorage|fetch\(/, file);
  }
});
