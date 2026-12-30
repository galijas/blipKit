// Works out the addresses and writes the configs. No page code, so it can be
// tested. It only knows public keys: private and preshared keys are always
// placeholders that people fill in on their own devices.
import { formatAddress, formatNetwork, hostRange, makeNetwork, parseAddress, parseNetwork, typeOf } from '../../web/ip.js';

export const MAX_CLIENTS = 50;
export const SERVER = 'wg0'; // name of the server's interface and file

const fail = (message) => { throw new Error(message); };
const words = (text) => text.split(/[\s,;]+/).filter(Boolean);

export function parseEndpoint(text) {
  const s = text.trim().replace(/^\[(.*)\]$/, '$1');
  if (!s) fail('Endpoint: enter the public name or IP address of the server.');
  if (s.includes(':') && !/^[0-9a-f:.]+$/i.test(s)) fail('Endpoint: enter only the name or address. The port has its own field.');
  if (/^[\d.]+$/.test(s) || s.includes(':')) {
    try {
      const a = parseAddress(s);
      return a.v === 6 ? `[${formatAddress(6, a.n)}]` : formatAddress(4, a.n);
    } catch { fail('Endpoint: this is not a complete IP address. The port has its own field.'); }
  }
  const label = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;
  if (s.length > 253 || !s.split('.').every((l) => label.test(l))) fail('Endpoint: enter a name such as vpn.example.com, or an IP address.');
  return s.toLowerCase();
}

export function parsePort(text) {
  const s = text.trim();
  if (!/^\d{1,5}$/.test(s) || Number(s) < 1 || Number(s) > 65535) fail('Port: enter a number from 1 to 65535.');
  return Number(s);
}

// A public key is 32 bytes in base64: 43 characters and "=". The last character
// can only be one of 16, and "wg pubkey" never sets the highest bit.
// Messages never repeat the text, in case it is a private key after all.
export function parseKey(text, who) {
  if (!/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/.test(text)) fail(`Public key of ${who}: this is not a complete key. It has 44 characters and ends with "=".`);
  const bytes = keyBytes(text);
  if (bytes[31] & 128 || bytes.every((b) => b === 0)) fail(`Public key of ${who}: this is not a key that WireGuard makes.`);
  return text;
}
const keyBytes = (key) => Uint8Array.from(atob(key), (c) => c.charCodeAt(0));

// Private and public keys have the same format, so they cannot be told apart
// for sure. "wg genkey" sets certain bits, which 1 in 16 public keys also has.
export function maybePrivate(key) {
  const b = keyBytes(key);
  return (b[0] & 7) === 0 && (b[31] & 192) === 64;
}

// One client per line: a name and, if it is known already, its public key.
// Names become file names, and WireGuard uses those as interface names. That
// allows at most 15 of these characters.
export function parseClients(text) {
  if (/private\s*key|preshared/i.test(text)) fail('Clients: enter only names and public keys. Never paste private or preshared keys here.');
  const rows = text.split('\n').map((s) => s.trim().split(/[\s,;]+/).filter(Boolean)).filter((r) => r.length);
  if (!rows.length) fail('Clients: enter at least one name.');
  if (rows.length > MAX_CLIENTS) fail(`Clients: ${MAX_CLIENTS} is the most this page makes at once.`);
  const seen = new Set([SERVER]);
  return rows.map(([name, key, more], i) => {
    const line = `Clients, line ${i + 1}`;
    if (name.length > 40) fail(`${line}: start with a name, then the public key.`);
    if (!/^[a-z0-9_=+.-]{1,15}$/i.test(name) || /^\.+$/.test(name)) fail(`${line}: this name cannot be used. Names have up to 15 letters, digits or - _ . without spaces.`);
    if (more) fail(`${line}: enter only a name and a public key.`);
    if (seen.has(name.toLowerCase())) fail(name.toLowerCase() === SERVER ? `Clients: "${name}" is the name of the server's own config.` : `Clients: "${name}" is there twice.`);
    seen.add(name.toLowerCase());
    return { name, key: key ? parseKey(key, name) : '' };
  });
}

function parseSubnet(text, v, clients) {
  if (!text.trim()) return null;
  const label = `IPv${v} tunnel subnet`;
  let typed;
  try { typed = parseNetwork(text); } catch (e) { fail(`${label}: ${e.message}`); }
  if (typed.v !== v) fail(`${label}: this is an IPv${typed.v} network.`);
  if (/multicast|loopback|link-local|unspecified|reserved|mixed|broadcast|this network/i.test(typeOf(typed))) fail(`${label}: this range cannot be used for a network.`);
  const net = makeNetwork(v, typed.first, typed.prefix);
  // The first IPv6 address has a special meaning, so ::1 is the server.
  const range = hostRange(net);
  const first = v === 6 ? net.first + 1n : range.first;
  const room = range.last - first + 1n;
  if (net.prefix > (v === 4 ? 30 : 126) || room < BigInt(clients + 1)) {
    fail(`${label}: too small for the server and ${clients} ${clients === 1 ? 'client' : 'clients'}. Use a smaller number after the slash.`);
  }
  return { net, first };
}

function parseNetworks(text) {
  return words(text).map((w) => {
    try { const n = parseNetwork(w); return makeNetwork(n.v, n.first, n.prefix); } catch { return fail(`More networks: "${w}" is not a network such as 192.168.1.0/24.`); }
  });
}

function parseDns(text) {
  return words(text).map((w) => {
    try { return parseAddress(w); } catch { return fail(`DNS: "${w}" is not an IP address.`); }
  });
}

// Everything for the configs. input holds the texts of the form.
export function plan(input) {
  const endpoint = parseEndpoint(input.endpoint);
  const port = parsePort(input.port);
  const serverKey = input.serverKey.trim() && parseKey(input.serverKey.trim(), 'the server');
  const clients = parseClients(input.clients);
  const owners = new Map(serverKey ? [[serverKey, 'the server']] : []);
  for (const { name, key } of clients) {
    if (key && owners.has(key)) fail(`${name} has the same public key as ${owners.get(key)}. Every device needs its own.`);
    if (key) owners.set(key, name);
  }
  const subnets = [parseSubnet(input.subnet4, 4, clients.length), parseSubnet(input.subnet6, 6, clients.length)].filter(Boolean);
  if (!subnets.length) fail('Tunnel subnet: enter an IPv4 or an IPv6 network.');
  const dns = parseDns(input.dns);
  const extra = input.full ? [] : parseNetworks(input.networks);

  const single = ({ net }, n) => `${formatAddress(net.v, n)}/${net.v === 4 ? 32 : 128}`;
  const inside = [...subnets.map((s) => s.net), ...extra];
  const notes = [];
  const suspects = [...owners].filter(([key]) => maybePrivate(key)).map(([, who]) => who);
  if (suspects.length) notes.push(`Check that you entered the public key, not the private one, for ${suspects.join(', ')}. The two look alike, and 1 in 16 public keys triggers this message. If it was a private key, make a new pair.`);
  for (const { net } of subnets) {
    if (!/private|provider/i.test(typeOf(net))) notes.push(`${formatNetwork(net)} is not a private range. Use one only if it belongs to you.`);
  }
  if (input.full && !dns.length) notes.push('Without a DNS server, clients keep using their current one. In a full tunnel it may be out of reach, or see which names they look up.');
  for (const a of dns) {
    if (!input.full && /private/i.test(typeOf(makeNetwork(a.v, a.n, a.v === 4 ? 32 : 128))) && !inside.some((n) => n.v === a.v && a.n >= n.first && a.n <= n.last)) {
      notes.push(`The DNS server ${formatAddress(a.v, a.n)} is private but not in the networks sent through the tunnel, so clients may not reach it.`);
    }
  }
  return {
    endpoint, port, notes, serverKey, preshared: input.preshared, keepalive: input.keepalive, dns: dns.map((a) => formatAddress(a.v, a.n)),
    subnets: subnets.map((s) => ({ v: s.net.v, text: formatNetwork(s.net) })),
    serverAddress: subnets.map((s) => `${formatAddress(s.net.v, s.first)}/${s.net.prefix}`),
    // In a full tunnel, IPv6 goes in as well even if the tunnel has none.
    // Otherwise it would quietly go around it.
    allowed: input.full ? ['0.0.0.0/0', '::/0'] : [...new Set(inside.map(formatNetwork))],
    clients: clients.map((c, i) => ({ ...c, addresses: subnets.map((s) => single(s, s.first + BigInt(i + 1))) })),
  };
}

const section = (name, rows) => [`[${name}]`, ...rows.filter(([, value]) => value).map(([key, value]) => (key === '#' ? `# ${value}` : `${key} = ${value}`))].join('\n');

// Placeholders contain spaces and <>, so WireGuard refuses a config in which one
// was forgotten.
const secret = (what, who) => `<${what} key of ${who}>`;
const publicKey = (key, who) => key || secret('public', who);

export function serverConfig(p) {
  return `${[
    section('Interface', [['Address', p.serverAddress.join(', ')], ['ListenPort', p.port], ['PrivateKey', secret('private', 'server')]]),
    ...p.clients.map((c) => section('Peer', [
      ['#', c.name], ['PublicKey', publicKey(c.key, c.name)], ['PresharedKey', p.preshared && secret('preshared', c.name)],
      ['AllowedIPs', c.addresses.join(', ')],
    ])),
  ].join('\n\n')}\n`;
}

export function clientConfig(p, i) {
  const { name, addresses } = p.clients[i];
  return `${[
    section('Interface', [['PrivateKey', secret('private', name)], ['Address', addresses.join(', ')], ['DNS', p.dns.join(', ')]]),
    section('Peer', [
      ['PublicKey', publicKey(p.serverKey, 'server')], ['PresharedKey', p.preshared && secret('preshared', name)],
      ['Endpoint', `${p.endpoint}:${p.port}`], ['AllowedIPs', p.allowed.join(', ')], ['PersistentKeepalive', p.keepalive && 25],
    ]),
  ].join('\n\n')}\n`;
}

// Example commands for an Ubuntu server. eth0 has to be replaced.
export function commands(p) {
  const v4 = p.subnets.find((s) => s.v === 4);
  const v6 = p.subnets.find((s) => s.v === 6);
  const nat = (action) => [
    v4 && `iptables -t nat -${action} POSTROUTING -s ${v4.text} -o eth0 -j MASQUERADE`,
    v6 && `ip6tables -t nat -${action} POSTROUTING -s ${v6.text} -o eth0 -j MASQUERADE`,
  ].filter(Boolean);
  return {
    install: ['sudo apt install wireguard', `sudo install -m 600 ${SERVER}.conf /etc/wireguard/${SERVER}.conf`].join('\n'),
    forwarding: [
      v4 && "echo 'net.ipv4.ip_forward = 1' | sudo tee /etc/sysctl.d/99-wireguard.conf",
      v6 && `echo 'net.ipv6.conf.all.forwarding = 1' | sudo tee ${v4 ? '-a ' : ''}/etc/sysctl.d/99-wireguard.conf`,
      'sudo sysctl --system',
    ].filter(Boolean).join('\n'),
    firewall: [`sudo ufw allow ${p.port}/udp`, `sudo ufw route allow in on ${SERVER} out on eth0`].join('\n'),
    nat: [...nat('A').map((c) => `PostUp = ${c}`), ...nat('D').map((c) => `PostDown = ${c}`)].join('\n'),
    start: `sudo systemctl enable --now wg-quick@${SERVER}\nsudo wg show`,
  };
}

// A random private IPv6 network (RFC 4193), so that it does not clash with
// other networks.
export function randomSubnet6() {
  const b = [0xfd, ...crypto.getRandomValues(new Uint8Array(7))];
  const n = b.reduce((sum, x) => (sum << 8n) | BigInt(x), 0n) << 64n;
  return `${formatAddress(6, n)}/64`;
}
