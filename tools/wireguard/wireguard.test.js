import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as c from './config.js';
import { fromJwk, keyPair, presharedKey, whyNot } from './keys.js';
import { qrcode } from './qrcode.js';

// The published test keys of RFC 7748, with the output of "wg pubkey" for them.
const KNOWN = [
  ['dwdtCnMYpX08FsFyUbJmRd9ML4frwJkqsXf7pR25LCo=', 'hSDwCYkwp1R0i33ctD73Wg2/Og0mOBr066SpjqqbTmo='],
  ['XasIfmJKikt54X+Lg4AO5m87sSkmGLb9HC+LJ/+I4Os=', '3p7bfXt9wbTTW2HC7OQ1Nz+DQ8hbeGdNrfx+FG+IK08='],
];
// The private key in the file format that Node.js and Web Crypto can read.
const pkcs8 = (key) => Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), Buffer.from(key, 'base64')]);
const nodePublic = (key) => {
  const pub = createPublicKey(createPrivateKey({ key: pkcs8(key), format: 'der', type: 'pkcs8' }));
  return pub.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
};

test('public keys match "wg pubkey"', async () => {
  for (const [privateKey, publicKey] of KNOWN) {
    const key = await crypto.subtle.importKey('pkcs8', pkcs8(privateKey), { name: 'X25519' }, true, ['deriveBits']);
    assert.deepEqual(fromJwk(await crypto.subtle.exportKey('jwk', key)), { privateKey, publicKey });
  }
  const wg = process.env.WG ?? 'wg';
  const hasWg = spawnSync(wg, ['--version']).status === 0;
  const seen = new Set();
  for (let i = 0; i < 20; i += 1) {
    const pair = await keyPair();
    assert.match(pair.privateKey, /^[A-Za-z0-9+/]{43}=$/);
    assert.equal(pair.publicKey, nodePublic(pair.privateKey));
    if (hasWg) assert.equal(execFileSync(wg, ['pubkey'], { input: `${pair.privateKey}\n`, encoding: 'utf8' }).trim(), pair.publicKey);
    seen.add(pair.privateKey);
  }
  assert.equal(seen.size, 20);
  assert.equal(await whyNot(), null);
  assert.match(presharedKey(), /^[A-Za-z0-9+/]{43}=$/);
  assert.notEqual(presharedKey(), presharedKey());
});

const FORM = { endpoint: 'vpn.example.com', port: '51820', names: 'laptop\nphone', subnet4: '10.8.0.0/24', subnet6: '', dns: '', networks: '', full: false, keepalive: false };
const make = (changes = {}) => c.plan({ ...FORM, ...changes });
const KEYS = { server: { privateKey: 'SPRIV', publicKey: 'SPUB' }, clients: [{ privateKey: 'AP', publicKey: 'AU', preshared: 'AS' }, { privateKey: 'BP', publicKey: 'BU' }] };

test('the configs', () => {
  const p = make({ subnet6: 'fd12:3456:789a:1::/64', dns: '10.8.0.1', networks: '192.168.1.7/24', keepalive: true });
  assert.equal(c.serverConfig(p, KEYS), `[Interface]
Address = 10.8.0.1/24, fd12:3456:789a:1::1/64
ListenPort = 51820
PrivateKey = SPRIV

[Peer]
# laptop
PublicKey = AU
PresharedKey = AS
AllowedIPs = 10.8.0.2/32, fd12:3456:789a:1::2/128

[Peer]
# phone
PublicKey = BU
AllowedIPs = 10.8.0.3/32, fd12:3456:789a:1::3/128
`);
  assert.equal(c.clientConfig(p, KEYS, 0), `[Interface]
PrivateKey = AP
Address = 10.8.0.2/32, fd12:3456:789a:1::2/128
DNS = 10.8.0.1

[Peer]
PublicKey = SPUB
PresharedKey = AS
Endpoint = vpn.example.com:51820
AllowedIPs = 10.8.0.0/24, fd12:3456:789a:1::/64, 192.168.1.0/24
PersistentKeepalive = 25
`);
  assert.doesNotMatch(c.clientConfig(make(), KEYS, 1), /DNS|PresharedKey|Keepalive|SPRIV|AP/);
  assert.match(c.clientConfig(make({ full: true }), KEYS, 0), /AllowedIPs = 0\.0\.0\.0\/0, ::\/0\n/);
});

test('on the server, every client has single addresses of its own', () => {
  const names = Array.from({ length: c.MAX_CLIENTS }, (_, i) => `client${i + 1}`).join('\n');
  for (const full of [true, false]) {
    const p = make({ names, subnet4: '10.8.0.128/26', subnet6: 'fd00::/120', full, networks: '192.168.0.0/16' });
    const all = p.clients.flatMap((x) => x.addresses);
    assert.equal(all.length, 100);
    for (const a of all) assert.match(a, /^(10\.8\.0\.\d+\/32|fd00::[0-9a-f]+\/128)$/);
    assert.equal(new Set([...all, '10.8.0.129/32', 'fd00::1/128']).size, 102); // the server's are not used again
    const peers = c.serverConfig(p, { server: KEYS.server, clients: p.clients.map(() => KEYS.clients[1]) }).split('[Peer]').slice(1);
    for (const peer of peers) assert.match(peer, /AllowedIPs = [\d.]+\/32, [0-9a-f:]+\/128\n/);
  }
});

test('subnets', () => {
  assert.deepEqual(make({ subnet4: '10.8.0.77/24' }).serverAddress, ['10.8.0.1/24']);
  assert.deepEqual(make({ subnet4: '', subnet6: 'fd00:1::/64' }).clients[0].addresses, ['fd00:1::2/128']);
  assert.deepEqual(make({ subnet4: '10.0.0.0/30', names: 'a' }).clients[0].addresses, ['10.0.0.2/32']);
  assert.throws(() => make({ subnet4: '10.0.0.0/30' }), /too small for the server and 2 clients/);
  assert.throws(() => make({ subnet4: '10.0.0.0/31', names: 'a' }), /too small/);
  assert.throws(() => make({ subnet4: '', subnet6: '' }), /enter an IPv4 or an IPv6/);
  assert.throws(() => make({ subnet4: 'fd00::/64' }), /this is an IPv6 network/);
  assert.throws(() => make({ subnet4: '224.0.0.0/24' }), /cannot be used/);
  assert.match(make({ subnet4: '8.8.8.0/24' }).notes[0], /not a private range/);
  assert.match(make({ dns: '192.168.1.1' }).notes[0], /may not reach it/);
  assert.deepEqual(make({ dns: '192.168.1.1', full: true }).notes, []);
  assert.match(make({ full: true }).notes[0], /Without a DNS server/);
  for (let i = 0; i < 50; i += 1) {
    const net = c.randomSubnet6();
    assert.match(net, /^fd[0-9a-f]{2}:.*::\/64$/);
    assert.equal(make({ subnet6: net }).subnets[1].text, net);
  }
});

test('other fields', () => {
  assert.equal(c.parseEndpoint(' VPN.example.com '), 'vpn.example.com');
  assert.equal(c.parseEndpoint('203.0.113.5'), '203.0.113.5');
  assert.equal(c.parseEndpoint('[2001:db8::1]'), '[2001:db8::1]');
  assert.equal(c.parseEndpoint('2001:DB8::1'), '[2001:db8::1]');
  for (const s of ['', 'vpn.example.com:51820', '203.0.113', '203.0.113.5:51820', 'https://example.com', 'a b', 'x\nPostUp = id', '-a.com']) assert.throws(() => c.parseEndpoint(s), /Endpoint/, s);
  assert.equal(c.parsePort('51820'), 51820);
  for (const s of ['', '0', '65536', '1e3', 'x']) assert.throws(() => c.parsePort(s), /Port/, s);
  assert.deepEqual(c.parseNames('a\n\n b \n'), ['a', 'b']);
  for (const s of ['', 'my phone', 'a\nA', 'wg0', '../x', '..', 'x'.repeat(16), 'x\n'.repeat(51), 'a]']) assert.throws(() => c.parseNames(s), /Clients/, s);
  assert.throws(() => make({ dns: 'dns.example.com' }), /DNS/);
  assert.throws(() => make({ networks: '192.168.1.0/33' }), /More networks/);
});

test('example commands', () => {
  const both = c.commands(make({ subnet6: 'fd00::/64', port: '443' }));
  assert.match(both.forwarding, /ip_forward = 1.*tee \/etc.*\n.*ipv6.*tee -a /);
  assert.match(both.firewall, /ufw allow 443\/udp/);
  assert.equal(both.nat.split('\n').length, 4);
  assert.doesNotMatch(Object.values(c.commands(make())).join(), /ipv6|ip6tables/);
});

test('the longest config fits into a QR code', () => {
  const key = 'x'.repeat(44);
  const p = make({ endpoint: `${'a'.repeat(60)}.${'b'.repeat(60)}.example.com`, subnet6: 'fd12:3456:789a:bcde::/64', full: true, dns: '10.8.0.1, fd12:3456:789a:bcde::1', keepalive: true });
  const qr = qrcode(0, 'M');
  qr.addData(c.clientConfig(p, { server: { publicKey: key }, clients: [{ privateKey: key, preshared: key }] }, 0), 'Byte');
  qr.make();
  assert.ok(qr.getModuleCount() < 100);
});

test('keys have no way out of the page', () => {
  for (const file of ['config.js', 'keys.js', 'wireguard.js']) {
    const code = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    for (const bad of ['Math.random', 'localStorage', 'sessionStorage', 'indexedDB', 'cookie', 'location', 'history', 'fetch', 'XMLHttpRequest', 'sendBeacon', 'console', 'innerHTML']) {
      assert.ok(!code.includes(bad), `${file} uses ${bad}`);
    }
  }
});
