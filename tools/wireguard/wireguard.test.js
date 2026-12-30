import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import * as c from './config.js';

// Public keys of the published test keys in RFC 7748, as "wg pubkey" prints them.
const SERVER_KEY = 'hSDwCYkwp1R0i33ctD73Wg2/Og0mOBr066SpjqqbTmo=';
const LAPTOP_KEY = '3p7bfXt9wbTTW2HC7OQ1Nz+DQ8hbeGdNrfx+FG+IK08=';
// The private key of the first pair, which is published too.
const PRIVATE = 'dwdtCnMYpX08FsFyUbJmRd9ML4frwJkqsXf7pR25LCo=';

const FORM = { endpoint: 'vpn.example.com', port: '51820', serverKey: SERVER_KEY, clients: `laptop ${LAPTOP_KEY}\nphone`, subnet4: '10.8.0.0/24', subnet6: '', dns: '', networks: '', full: false, preshared: false, keepalive: false };
const make = (changes = {}) => c.plan({ ...FORM, ...changes });

test('the configs', () => {
  const p = make({ subnet6: 'fd12:3456:789a:1::/64', dns: '10.8.0.1', networks: '192.168.1.7/24', keepalive: true, preshared: true });
  assert.equal(c.serverConfig(p), `[Interface]
Address = 10.8.0.1/24, fd12:3456:789a:1::1/64
ListenPort = 51820
PrivateKey = <private key of server>

[Peer]
# laptop
PublicKey = ${LAPTOP_KEY}
PresharedKey = <preshared key of laptop>
AllowedIPs = 10.8.0.2/32, fd12:3456:789a:1::2/128

[Peer]
# phone
PublicKey = <public key of phone>
PresharedKey = <preshared key of phone>
AllowedIPs = 10.8.0.3/32, fd12:3456:789a:1::3/128
`);
  assert.equal(c.clientConfig(p, 0), `[Interface]
PrivateKey = <private key of laptop>
Address = 10.8.0.2/32, fd12:3456:789a:1::2/128
DNS = 10.8.0.1

[Peer]
PublicKey = ${SERVER_KEY}
PresharedKey = <preshared key of laptop>
Endpoint = vpn.example.com:51820
AllowedIPs = 10.8.0.0/24, fd12:3456:789a:1::/64, 192.168.1.0/24
PersistentKeepalive = 25
`);
  assert.doesNotMatch(c.clientConfig(make(), 1), /DNS|PresharedKey|Keepalive/);
  assert.match(c.clientConfig(make({ serverKey: '' }), 0), /PublicKey = <public key of server>/);
  assert.match(c.clientConfig(make({ full: true }), 0), /AllowedIPs = 0\.0\.0\.0\/0, ::\/0\n/);
});

test('on the server, every client has single addresses of its own', () => {
  const clients = Array.from({ length: c.MAX_CLIENTS }, (_, i) => `client${i + 1}`).join('\n');
  for (const full of [true, false]) {
    const p = make({ clients, subnet4: '10.8.0.128/26', subnet6: 'fd00::/120', full, networks: '192.168.0.0/16' });
    const all = p.clients.flatMap((x) => x.addresses);
    assert.equal(all.length, 100);
    for (const a of all) assert.match(a, /^(10\.8\.0\.\d+\/32|fd00::[0-9a-f]+\/128)$/);
    assert.equal(new Set([...all, '10.8.0.129/32', 'fd00::1/128']).size, 102); // the server's are not used again
    const peers = c.serverConfig(p).split('[Peer]').slice(1);
    for (const peer of peers) assert.match(peer, /AllowedIPs = [\d.]+\/32, [0-9a-f:]+\/128\n/);
  }
});

test('subnets', () => {
  assert.deepEqual(make({ subnet4: '10.8.0.77/24' }).serverAddress, ['10.8.0.1/24']);
  assert.deepEqual(make({ subnet4: '', subnet6: 'fd00:1::/64' }).clients[0].addresses, ['fd00:1::2/128']);
  assert.deepEqual(make({ subnet4: '10.0.0.0/30', clients: 'a' }).clients[0].addresses, ['10.0.0.2/32']);
  assert.throws(() => make({ subnet4: '10.0.0.0/30' }), /too small for the server and 2 clients/);
  assert.throws(() => make({ subnet4: '10.0.0.0/31', clients: 'a' }), /too small/);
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
  assert.deepEqual(c.parseClients(`a\n\n b  ${LAPTOP_KEY} \n`), [{ name: 'a', key: '' }, { name: 'b', key: LAPTOP_KEY }]);
  for (const s of ['', 'my phone', 'a\nA', 'wg0', '../x', '..', 'x'.repeat(16), Array.from({ length: 51 }, (_, i) => `x${i}`).join('\n'), 'a]', LAPTOP_KEY, `a ${LAPTOP_KEY} b`]) assert.throws(() => c.parseClients(s), /Clients|Public key/, s);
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

test('public keys are checked', () => {
  const ok = (k) => c.parseKey(k, 'laptop');
  assert.equal(ok(LAPTOP_KEY), LAPTOP_KEY);
  const bytes = (f) => Buffer.from(Array.from({ length: 32 }, (_, i) => f(i))).toString('base64');
  for (const k of ['x', LAPTOP_KEY.slice(0, -1), `${LAPTOP_KEY}=`, LAPTOP_KEY.slice(1), LAPTOP_KEY.replace(/.=$/, 'B='), LAPTOP_KEY.replace(/^./, '-'), `${LAPTOP_KEY}\nPostUp = id`,
    Buffer.alloc(31, 1).toString('base64'), Buffer.alloc(33, 1).toString('base64'), bytes(() => 0), bytes(() => 255)]) assert.throws(() => ok(k), /Public key of laptop/, k);
  assert.throws(() => make({ clients: `a ${SERVER_KEY}` }), /a has the same public key as the server/);
  assert.throws(() => make({ clients: `a ${LAPTOP_KEY}\nb ${LAPTOP_KEY}` }), /b has the same public key as a/);
});

test('private keys are turned away where they can be recognised', () => {
  for (const s of [`PrivateKey = ${PRIVATE}`, `a ${LAPTOP_KEY}\nPresharedKey = ${PRIVATE}`]) assert.throws(() => c.parseClients(s), /Never paste private or preshared/);
  assert.match(make({ serverKey: Buffer.concat([Buffer.alloc(31, 8), Buffer.of(0x48)]).toString('base64') }).notes[0], /not the private one, for the server/);
  assert.deepEqual(make().notes, []);
  // No message repeats what was typed, in case it was a private key.
  for (const s of [PRIVATE, `a b ${PRIVATE}`, `a ${PRIVATE.slice(1)}`, `${PRIVATE} a`]) assert.throws(() => c.parseClients(s), (e) => !e.message.includes(PRIVATE.slice(1, 20)));
});

const wg = process.env.WG ?? 'wg';
test('keys made by wg are recognised', { skip: spawnSync(wg, ['--version']).status !== 0 }, () => {
  for (let i = 0; i < 30; i += 1) {
    const secret = execFileSync(wg, ['genkey'], { encoding: 'utf8' });
    assert.ok(c.maybePrivate(secret.trim()));
    c.parseKey(execFileSync(wg, ['pubkey'], { input: secret, encoding: 'utf8' }).trim(), 'x');
  }
});

test('the tool cannot make keys, and nothing leaves the page', () => {
  const folder = new URL('.', import.meta.url);
  for (const file of readdirSync(folder).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'))) {
    const code = readFileSync(new URL(file, folder), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    for (const bad of ['crypto.subtle', 'X25519', 'generateKey', 'Math.random', 'localStorage', 'sessionStorage', 'indexedDB', 'cookie', 'location', 'history', 'fetch', 'XMLHttpRequest', 'sendBeacon', 'console', 'innerHTML']) {
      assert.ok(!code.includes(bad), `${file} uses ${bad}`);
    }
    // The only random numbers are for the private IPv6 network.
    assert.equal(code.split('getRandomValues').length - 1, file === 'config.js' ? 1 : 0);
  }
  for (const gone of ['keys.js', 'qrcode.js']) assert.ok(!existsSync(new URL(gone, folder)));
  const page = readFileSync(new URL('page.html', folder), 'utf8');
  assert.ok(page.includes('umask 077\nwg genkey | tee private.key | wg pubkey &gt; public.key'));
  assert.ok(!/<(input|textarea)[^>]*id="[^"]*(private|psk)/i.test(page));
});
