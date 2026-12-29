import test from 'node:test';
import assert from 'node:assert/strict';
import * as ip from './ip.js';

const net = ip.parseNetwork;
const cidrs = (list) => list.map(ip.formatNetwork);
const show = (v, n) => ip.formatAddress(v, n);
const hosts = (text) => {
  const n = net(text);
  const h = ip.hostRange(n);
  return [show(n.v, h.first), show(n.v, h.last), h.count, h.broadcast === null ? null : show(n.v, h.broadcast)];
};

test('IPv4 networks and hosts', () => {
  assert.equal(ip.formatNetwork(net('192.0.2.77/26')), '192.0.2.64/26');
  assert.deepEqual(hosts('192.0.2.77/26'), ['192.0.2.65', '192.0.2.126', 62n, '192.0.2.127']);
  assert.deepEqual(hosts('192.0.2.0/30'), ['192.0.2.1', '192.0.2.2', 2n, '192.0.2.3']);
  assert.deepEqual(hosts('0.0.0.0/0'), ['0.0.0.1', '255.255.255.254', 4294967294n, '255.255.255.255']);
});

test('/31, /32, /127 and /128 have no reserved addresses', () => {
  assert.deepEqual(hosts('192.0.2.5/31'), ['192.0.2.4', '192.0.2.5', 2n, null]);
  assert.deepEqual(hosts('192.0.2.5/32'), ['192.0.2.5', '192.0.2.5', 1n, null]);
  assert.deepEqual(hosts('2001:db8::5/127'), ['2001:db8::4', '2001:db8::5', 2n, null]);
  assert.deepEqual(hosts('2001:db8::5/128'), ['2001:db8::5', '2001:db8::5', 1n, null]);
});

test('IPv6 networks', () => {
  assert.equal(ip.formatNetwork(net('2001:DB8:0:1::abcd/64')), '2001:db8:0:1::/64');
  assert.deepEqual(hosts('2001:db8::/64'), ['2001:db8::', '2001:db8::ffff:ffff:ffff:ffff', 2n ** 64n, null]);
  assert.equal(ip.hostRange(net('::/0')).count, 2n ** 128n);
});

test('ways to write a network', () => {
  for (const s of ['192.0.2.9/24', '192.0.2.9/255.255.255.0', '192.0.2.9 255.255.255.0', ' 192.0.2.9 / 24 ', '192.0.2.9 0.0.0.255']) {
    assert.equal(ip.formatNetwork(net(s)), '192.0.2.0/24', s);
  }
  assert.equal(net('192.0.2.9').prefix, 32);
  assert.equal(net('2001:db8::1').prefix, 128);
  assert.equal(net('0.0.0.0 0.0.0.0').prefix, 0);
  assert.equal(net('192.0.2.9 255.255.255.255').prefix, 32);
});

test('bad input is refused', () => {
  for (const s of ['', 'x', '1.2.3', '1.2.3.4.5', '256.0.0.1', '1.2.3.04', '1.2.3.4/33', '1.2.3.4/', '1.2.3.4/-1',
    '1.2.3.4 255.0.255.0', '1.2.3.4/24/8', '1::2::3', '1:2:3', '1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7:8::', '12345::', ':1::',
    '2001:db8::/129', '2001:db8::/ffff::', 'fe80::1%eth0', '::ffff:1.2.3.256', '1:2:3:4:5:6:7:1.2.3.4']) {
    assert.throws(() => net(s), Error, s);
  }
});

test('IPv6 text form follows RFC 5952', () => {
  for (const [from, to] of [
    ['0:0:0:0:0:0:0:0', '::'], ['0:0:0:0:0:0:0:1', '::1'], ['1:0:0:0:0:0:0:0', '1::'],
    ['2001:0DB8:0:0:1:0:0:1', '2001:db8::1:0:0:1'], // first of two equal runs
    ['2001:db8:0:1:1:1:1:1', '2001:db8:0:1:1:1:1:1'], // one zero group stays
    ['1:0:0:2:0:0:0:3', '1:0:0:2::3'], // longest run wins
    ['::ffff:c000:201', '::ffff:192.0.2.1'], ['::ffff:192.0.2.1', '::ffff:192.0.2.1'],
  ]) assert.equal(show(6, ip.parseAddress(from).n), to, from);
  assert.equal(ip.expand6(ip.parseAddress('2001:db8::1').n), '2001:0db8:0000:0000:0000:0000:0000:0001');
});

test('address types', () => {
  for (const [s, type] of [
    ['10.1.2.3/8', 'Private'], ['172.32.0.0/16', 'Public'], ['172.31.0.0/16', 'Private'], ['8.8.8.8', 'Public'],
    ['100.64.0.0/10', 'Shared by providers (CGNAT)'], ['0.0.0.0/0', 'Mixed: covers more than one type'],
    ['fe80::1/64', 'Link-local'], ['fd00::/8', 'Unique local (private)'], ['2a00::/12', 'Global unicast (public)'],
    ['255.255.255.255', 'Limited broadcast'], ['4000::/3', 'Reserved'],
  ]) assert.equal(ip.typeOf(net(s)), type, s);
});

test('reverse DNS names', () => {
  assert.equal(ip.reverseName(4, ip.parseAddress('192.0.2.1').n), '1.2.0.192.in-addr.arpa');
  assert.equal(ip.reverseName(6, ip.parseAddress('2001:db8::1').n),
    '1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa');
});

test('reverse DNS zones on a boundary', () => {
  const zones = (s) => ip.reverseZones(net(s));
  for (const [s, zone] of [
    ['192.0.2.77/24', '2.0.192.in-addr.arpa'], ['172.16.0.0/16', '16.172.in-addr.arpa'], ['10.0.0.0/8', '10.in-addr.arpa'],
    ['0.0.0.0/0', 'in-addr.arpa'], ['::/0', 'ip6.arpa'],
    ['2001:db8::/32', '8.b.d.0.1.0.0.2.ip6.arpa'], ['2001:db8:0:1::/64', '1.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa'],
  ]) assert.deepEqual(zones(s), { zones: [zone], shared: false, classless: null }, s);
});

test('reverse DNS zones between boundaries', () => {
  const zones = (s) => ip.reverseZones(net(s)).zones;
  assert.deepEqual(zones('198.51.100.0/22'), ['100', '101', '102', '103'].map((n) => `${n}.51.198.in-addr.arpa`));
  const p12 = zones('172.16.0.0/12');
  assert.deepEqual([p12.length, p12[0], p12.at(-1)], [16, '16.172.in-addr.arpa', '31.172.in-addr.arpa']);
  assert.equal(zones('10.0.0.0/9').length, 128);
  assert.equal(zones('128.0.0.0/1').at(-1), '255.in-addr.arpa');
  assert.deepEqual(zones('2001:db8:0:4::/62'), ['4', '5', '6', '7'].map((n) => `${n}.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa`));
  assert.equal(zones('2001:db8::/29').length, 8);
});

test('reverse DNS zones of small networks', () => {
  const zones = (s) => ip.reverseZones(net(s));
  const parent = '2.0.192.in-addr.arpa';
  assert.deepEqual(zones('192.0.2.77/26'), { zones: [parent], shared: true, classless: `64/26.${parent}` });
  assert.deepEqual(zones('192.0.2.5/31'), { zones: [parent], shared: true, classless: `4/31.${parent}` });
  assert.deepEqual(zones('192.0.2.5/32'), { zones: [parent], shared: true, classless: null });
  const v6 = zones('2001:db8::15/127');
  assert.deepEqual([v6.shared, v6.zones], [true, ['1.' + '0.'.repeat(22) + '8.b.d.0.1.0.0.2.ip6.arpa']]);
});

test('equal split', () => {
  const r = ip.splitEqual(net('192.0.2.99/24'), 26, 100);
  assert.equal(r.total, 4n);
  assert.deepEqual(cidrs(r.subnets), ['192.0.2.0/26', '192.0.2.64/26', '192.0.2.128/26', '192.0.2.192/26']);
  const big = ip.splitEqual(net('2001:db8::/32'), 64, 2);
  assert.equal(big.total, 2n ** 32n);
  assert.deepEqual(cidrs(big.subnets), ['2001:db8::/64', '2001:db8:0:1::/64']);
  assert.throws(() => ip.splitEqual(net('192.0.2.0/24'), 23, 1));
});

test('split by host count', () => {
  const r = ip.splitByHosts(net('192.0.2.0/24'), ip.parseHostList('Link 2\nOffice: 100, 25'));
  assert.deepEqual(r.placed.map((p) => [p.name, ip.formatNetwork(p.net)]),
    [['Office', '192.0.2.0/25'], ['', '192.0.2.128/27'], ['Link', '192.0.2.160/30']]);
  assert.equal(r.used, 164n);
  assert.deepEqual(cidrs(r.unused), ['192.0.2.164/30', '192.0.2.168/29', '192.0.2.176/28', '192.0.2.192/26']);
});

test('split by host count: edges', () => {
  const fit = (n, wants, p31) => ip.splitByHosts(net(n), ip.parseHostList(wants), p31);
  assert.equal(fit('192.0.2.0/24', '254').placed[0].prefix, 24);
  assert.deepEqual(fit('192.0.2.0/24', '254').unused, []);
  assert.equal(fit('192.0.2.0/24', '255').missing.length, 1); // needs a /23
  assert.equal(fit('192.0.2.0/24', '2', true).placed[0].prefix, 31);
  // A subnet that does not fit is reported, and smaller ones still get space.
  const r = fit('192.0.2.0/25', '100 \n 60 \n 60');
  assert.deepEqual([r.placed.length, r.missing.length], [1, 2]);
  assert.equal(fit('10.0.0.0/8', '99999999999').missing.length, 1);
  assert.equal(fit('2001:db8::/64', '256').placed[0].prefix, 120);
  for (const bad of ['abc', '0', '-5x', 'Office']) assert.throws(() => ip.parseHostList(bad), Error, bad);
});

test('range to CIDR', () => {
  const conv = (s) => cidrs(ip.rangeToNetworks(ip.parseRange(s)));
  assert.deepEqual(conv('192.0.2.0 - 192.0.2.255'), ['192.0.2.0/24']);
  assert.deepEqual(conv('192.0.2.1-6'), ['192.0.2.1/32', '192.0.2.2/31', '192.0.2.4/31', '192.0.2.6/32']);
  assert.deepEqual(conv('0.0.0.0-255.255.255.255'), ['0.0.0.0/0']);
  assert.deepEqual(conv('2001:db8::-2001:db8::ffff'), ['2001:db8::/112']);
  assert.deepEqual(conv('::-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'), ['::/0']);
  for (const bad of ['192.0.2.9-192.0.2.1', '192.0.2.1-::1', '192.0.2.1-', '192.0.2.1-300', '1-2-3']) {
    assert.throws(() => ip.parseRange(bad), Error, bad);
  }
});

test('any range is covered exactly once', () => {
  for (let first = 0n; first < 20n; first++) {
    for (let last = first; last < 40n; last++) {
      let at = first;
      for (const n of ip.rangeToNetworks({ v: 4, first, last })) {
        assert.equal(n.first, at);
        at = n.last + 1n;
      }
      assert.equal(at, last + 1n);
    }
  }
});

test('merge', () => {
  const merge = (...s) => ip.mergeRanges(s.map(ip.parseRange)).flatMap(ip.rangeToNetworks).map(ip.formatNetwork);
  assert.deepEqual(merge('192.0.2.128/25', '192.0.2.0/25'), ['192.0.2.0/24']);
  assert.deepEqual(merge('10.0.0.0/8', '10.1.0.0/16'), ['10.0.0.0/8']);
  assert.deepEqual(merge('192.0.2.0/25', '198.51.100.0/24'), ['192.0.2.0/25', '198.51.100.0/24']);
  // The end of IPv4 and the start of IPv6 must not be joined.
  assert.deepEqual(merge('255.255.255.255', '::/128'), ['255.255.255.255/32', '::/128']);
});

test('overlaps', () => {
  const find = (...s) => ip.findOverlaps(s.map(ip.parseRange)).pairs.map((p) => [p.a.text, p.b.text, p.kind]);
  assert.deepEqual(find('10.1.0.0/16', '10.0.0.0/8'), [['10.0.0.0/8', '10.1.0.0/16', 'contains']]);
  assert.deepEqual(find('10.0.0.0/24', '10.0.1.0/24'), []);
  assert.deepEqual(find('192.0.2.1-20', '192.0.2.10-30'), [['192.0.2.1-20', '192.0.2.10-30', 'partly']]);
  assert.deepEqual(find('10.0.0.0/24', '10.0.0.0/24'), [['10.0.0.0/24', '10.0.0.0/24', 'same']]);
  const many = ip.findOverlaps(Array(50).fill(ip.parseRange('10.0.0.0/24')), 10);
  assert.deepEqual([many.pairs.length, many.more], [10, true]);
});

test('probable gateway', () => {
  const gateway = (s) => { const g = ip.probableGateway(net(s)); return g === null ? null : show(net(s).v, g); };
  assert.equal(gateway('192.168.1.77/24'), '192.168.1.1');
  assert.equal(gateway('8.8.8.200/26'), '8.8.8.193');
  assert.equal(gateway('192.0.2.5/30'), '192.0.2.5');
  assert.equal(gateway('172.16.5.5/16'), '172.16.0.1');
  for (const s of ['172.16.0.0/15', '10.0.0.0/8', '0.0.0.0/0', '192.0.2.4/31', '192.0.2.5', '2001:db8:0:1::/64', 'fd00::/120', '2001:db8::5', '127.0.0.0/24', '224.0.0.0/24']) {
    assert.equal(gateway(s), null, s);
  }
});
