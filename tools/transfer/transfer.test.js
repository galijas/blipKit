import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from './maths.js';

const near = (a, b) => assert.ok(Math.abs(a - b) <= Math.abs(b) * 1e-9, `${a} is not ${b}`);

test('known times at 100%', () => {
  assert.equal(m.formatTime(m.timeFor(4 * m.SIZES.TB, m.SPEEDS.Gbps)), '8 h 53 min 20 s');
  assert.equal(m.formatTime(m.timeFor(m.SIZES.GiB, 100 * m.SPEEDS.Mbps)), '1 min 26 s');
  near(m.timeFor(m.SIZES.GiB, 100 * m.SPEEDS.Mbps), 85.89934592);
  assert.equal(m.timeFor(m.SIZES.MB * 125, m.SPEEDS.Gbps), 1);
  assert.equal(m.timeFor(m.SIZES.MB * 125, m.SPEEDS['MB/s'] * 125), 1);
});

test('efficiency makes it slower, never faster', () => {
  assert.equal(m.formatTime(m.timeFor(4e12, 1e9, 0.9)), '9 h 52 min 36 s');
  near(m.sizeFor(3600, 1e9, 0.9), 405e9);
  near(m.speedFor(405e9, 3600, 0.9), 1e9);
});

test('each of the three follows from the other two', () => {
  for (const e of [1, 0.9, 0.35]) {
    const t = m.timeFor(7.3e11, 2.5e9, e);
    near(m.sizeFor(t, 2.5e9, e), 7.3e11);
    near(m.speedFor(7.3e11, t, e), 2.5e9);
  }
});

test('times people type', () => {
  for (const [text, seconds] of [['2 h 30 min', 9000], ['2h30m', 9000], ['1.5h', 5400], ['1,5 hours', 5400], ['90 min', 5400], ['1:30:00', 5400], ['1 day, 2 hours', 93600], ['45 s', 45], ['8 h 53 min 20 s', 32000]]) {
    assert.equal(m.parseTime(text), seconds, text);
  }
  assert.throws(() => m.parseTime('8'), /add a unit/);
  for (const s of ['', 'h', '1:30', '1:99:00', '5 weeks', '2 h x', '0 s', '-3 h']) assert.throws(() => m.parseTime(s), Error, s);
});

test('formatted times can be read back', () => {
  for (const s of [5, 59.94, 60, 3600, 3661, 86400, 90061, 1e8]) assert.ok(Math.abs(m.parseTime(m.formatTime(s)) - s) < 0.1, String(s));
  assert.equal(m.formatTime(59.97), '1 min');
  assert.equal(m.formatTime(3599.7), '1 h');
  assert.equal(m.formatTime(0.0201), '20 ms');
});

test('numbers and percentages', () => {
  assert.equal(m.parseAmount(' 1,5 ', 'Size'), 1.5);
  for (const s of ['', '0', '-1', '1e3', '1.2.3', 'x']) assert.throws(() => m.parseAmount(s, 'Size'), /^Error: Size/, s);
  assert.equal(m.parsePercent('90'), 0.9);
  assert.equal(m.parsePercent('87.5 %'), 0.875);
  for (const s of ['', '0', '101', '-5', 'x']) assert.throws(() => m.parsePercent(s), /Efficiency/, s);
});

test('bits and bytes', () => {
  assert.equal(m.byteSpeed(1e9), '125 MB/s');
  assert.equal(m.bitSpeed(m.SPEEDS['MB/s'] * 100), '800 Mbps');
  assert.equal(m.byteSpeed(2.5e10), '3.125 GB/s');
  assert.equal(m.decimalSize(4e12), '4 TB');
  assert.equal(m.binarySize(4e12), '3.638 TiB');
  assert.equal(m.decimalSize(999.999e9), '1 TB');
});

test('the oldest of three fields is given up', () => {
  let order = m.touch([], 'size', true);
  order = m.touch(order, 'speed', true);
  assert.deepEqual(order, ['size', 'speed']);
  assert.deepEqual(m.touch(order, 'size', true), ['speed', 'size']); // edited again
  assert.deepEqual(m.touch(order, 'time', true), ['speed', 'time']);
  assert.deepEqual(m.touch(order, 'speed', false), ['size']);
});

test('links', () => {
  const state = { size: '4', sizeUnit: 'TB', speed: '125', speedUnit: 'MB/s', time: '9 h', efficiency: '80' };
  const hash = m.toHash(state, ['size', 'speed']);
  assert.equal(hash, '#size=4+TB&speed=125+MB/s&efficiency=80');
  assert.deepEqual(m.fromHash(hash), { state: { ...state, time: '' }, order: ['size', 'speed'] });
  assert.deepEqual(m.fromHash(m.toHash(state, ['time', 'size'])).order, ['size', 'time']);
  assert.deepEqual(m.fromHash('#size=4+XB&speed=constructor'), { state: m.DEFAULTS, order: [] });
  assert.equal(m.toHash(m.DEFAULTS, []), '');
});
