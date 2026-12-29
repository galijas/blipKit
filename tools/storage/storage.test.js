import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from './capacity.js';
import { DEFAULTS, readHash, stateUrl } from './state.js';

const TB = 1e12;
const near = (a, b, message) => assert.ok(Math.abs(a - b) <= Math.abs(b) * 1e-9 + 1e-9, `${message ?? ''} ${a} is not ${b}`);

test('RAID levels', () => {
  const r = (level, disks, spares = 0) => {
    const x = c.raid({ level, disks, spares, size: 4 * TB });
    near(x.usable + x.redundancy + x.spare, x.raw, 'adds up');
    return [x.usable / TB, x.survives, x.best];
  };
  assert.deepEqual(r(0, 8), [32, 0, 0]);
  assert.deepEqual(r(1, 2), [4, 1, 1]);
  assert.deepEqual(r(1, 3), [4, 2, 2]);
  assert.deepEqual(r(5, 3), [8, 1, 1]);
  assert.deepEqual(r(5, 8), [28, 1, 1]);
  assert.deepEqual(r(6, 8), [24, 2, 2]);
  assert.deepEqual(r(10, 8), [16, 1, 4]);
  assert.deepEqual(r(6, 9, 1), [24, 2, 2]);
});

test('RAID levels refuse too few or odd disks', () => {
  for (const [level, disks, spares] of [[0, 1, 0], [1, 1, 0], [5, 2, 0], [6, 3, 0], [10, 2, 0], [10, 5, 0], [5, 3, 1], [10, 8, 1], [5, 2, 2], [7, 8, 0]]) {
    assert.throws(() => c.raid({ level, disks, spares, size: TB }), Error, `RAID ${level} ${disks} ${spares}`);
  }
});

test('RAIDZ share for 128 KiB records on 4 KiB sectors', () => {
  // Worked by hand: 32 data sectors + parity rows, rounded up to parity + 1.
  for (const [width, parity, total] of [[3, 1, 48], [4, 1, 44], [5, 1, 40], [6, 2, 48], [8, 2, 45], [10, 2, 42], [11, 3, 44], [2, 1, 64], [3, 2, 96]]) {
    near(c.raidzShare(width, parity), 32 / total, `${width}-wide RAIDZ${parity}`);
  }
  // Never better than plain parity.
  for (let p = 1; p <= 3; p++) for (let w = p + 1; w < 40; w++) assert.ok(c.raidzShare(w, p) <= (w - p) / w + 1e-12);
});

test('ZFS keeps some space for itself', () => {
  const GiB = 2 ** 30;
  assert.equal(c.slopSpace(320 * GiB), 10 * GiB);
  assert.equal(c.slopSpace(100 * 1024 * GiB), 128 * GiB);
  assert.equal(c.slopSpace(GiB), GiB / 8);
});

test('ZFS layouts', () => {
  const z = (layout, disks, width = null, spares = 0) => {
    const x = c.zfs({ layout, disks, spares, size: 4 * TB, width });
    near(x.usable + x.redundancy + x.padding + x.slop + x.spare + x.leftOver * 4 * TB, x.raw, 'adds up');
    return x;
  };
  const slop = 128 * 2 ** 30;
  const m = z('mirror', 8);
  assert.deepEqual([m.groups, m.width, m.survives, m.best], [4, 2, 1, 4]);
  near(m.usable, 16 * TB - slop);
  const three = z('mirror', 6, 3);
  assert.deepEqual([three.groups, three.survives, three.best], [2, 2, 4]);
  const z2 = z('raidz2', 8);
  assert.deepEqual([z2.groups, z2.width, z2.survives, z2.best], [1, 8, 2, 2]);
  near(z2.usable, (32 * TB * 32) / 45 - slop);
  const two = z('raidz2', 13, 6, 1);
  assert.deepEqual([two.groups, two.leftOver, two.survives, two.best], [2, 0, 2, 4]);
  assert.equal(z('raidz1', 10, 4).leftOver, 2);
  assert.equal(z('mirror', 7).leftOver, 1);
  const s = z('stripe', 3);
  assert.deepEqual([s.groups, s.survives, s.padding, s.redundancy], [3, 0, 0, 0]);
});

test('ZFS refuses impossible groups', () => {
  for (const x of [{ layout: 'mirror', disks: 1 }, { layout: 'raidz1', disks: 1 }, { layout: 'raidz2', disks: 2 }, { layout: 'raidz3', disks: 8, width: 3 },
    { layout: 'raidz2', disks: 6, width: 8 }, { layout: 'nope', disks: 6 }]) {
    assert.throws(() => c.zfs({ spares: 0, size: TB, ...x }), Error, JSON.stringify(x));
  }
});

test('speed compared with one disk', () => {
  const r = (level, disks, spares = 0) => c.raid({ level, disks, spares, size: TB }).speed;
  assert.deepEqual(r(0, 8), [8, 8, 8]);
  assert.deepEqual(r(1, 2), [2, 1, 1]);
  assert.deepEqual(r(5, 8), [7, 7, 2]);
  assert.deepEqual(r(6, 12), [10, 10, 2]);
  assert.deepEqual(r(10, 8), [8, 4, 4]);
  assert.deepEqual(r(5, 9, 1), [7, 7, 2]); // spares do not help
  const z = (layout, disks, width = null) => c.zfs({ layout, disks, width, spares: 0, size: TB }).speed;
  assert.deepEqual(z('mirror', 8), [8, 4, 4]);
  assert.deepEqual(z('mirror', 6, 3), [6, 2, 2]);
  assert.deepEqual(z('raidz2', 8), [6, 6, 1]);
  assert.deepEqual(z('raidz2', 12, 6), [8, 8, 2]);
  assert.deepEqual(z('stripe', 3), [3, 3, 3]);
  assert.equal(c.speedText([6, 6, 1]), 'Up to 6× read and write');
  assert.equal(c.speedText([8, 4, 4]), 'Up to 8× read, 4× write');
  assert.equal(c.speedText([2, 1, 1]), 'Up to 2× read, no write gain');
  assert.equal(c.speedText([1, 1, 1]), 'None');
  assert.equal(c.smallWriteText([6, 6, 8 / 6]), 'About 1.3× one disk');
});

test('input', () => {
  assert.equal(c.parseSize('3.84', 'TB'), 3.84e12);
  assert.equal(c.parseSize(' 3,84 ', 'TB'), 3.84e12);
  assert.equal(c.parseSize('960', 'GB'), 9.6e11);
  for (const s of ['', '0', '-4', 'x', '1.2.3', '4TB', '1e9']) assert.throws(() => c.parseSize(s, 'TB'), Error, s);
  assert.equal(c.parseCount('8', 'Disks', 1), 8);
  for (const s of ['0', '1.5', '1001', '-1', 'x', '']) assert.throws(() => c.parseCount(s, 'Disks', 1), Error, s);
});

test('text', () => {
  assert.equal(c.bothSizes(24 * TB), '24 TB (21.83 TiB)');
  assert.equal(c.bothSizes(9.6e11), '960 GB (894.07 GiB)');
  assert.equal(c.bothSizes(0), '0 GB (0 GiB)');
  assert.equal(c.survivesText({ survives: 1, best: 4 }, 'each is in a different pair'), 'Any 1 disk, or up to 4 if each is in a different pair');
  assert.equal(c.survivesText({ survives: 2, best: 2 }), 'Any 2 disks');
});

test('links keep the input after the #', () => {
  const s = { ...DEFAULTS, disks: '12', size: '3,84', unit: 'GB', spares: '1', layout: 'mirror', width: '3', level: '10' };
  const url = new URL(stateUrl('zfs', s), 'https://example.com');
  assert.equal(url.pathname + url.search, '/storage/zfs');
  assert.deepEqual(readHash(url.hash), s);
  assert.equal(stateUrl('raid', DEFAULTS), '/storage/raid');
  assert.deepEqual(readHash('#level=99&layout=constructor&unit=x'), DEFAULTS);
});
