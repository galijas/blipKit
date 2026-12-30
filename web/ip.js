// IP maths shared by Subnet Tools and the WireGuard generator. No page code in
// here, so it can be tested with "node --test".
//
// Addresses are BigInt because IPv6 does not fit in a normal number.
// A network is { v: 4 or 6, addr, prefix, first, last }, where addr is the
// address as typed and first/last are the edges of its network.

export const BITS = { 4: 32, 6: 128 };

const fail = (message) => { throw new Error(message); };

function parse4(text) {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  let n = 0n;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p) || Number(p) > 255) return null;
    // 010 means 8 to some programs and 10 to others, so refuse to guess.
    if (p.length > 1 && p[0] === '0') fail(`"${text}" has a number with a leading zero`);
    n = n * 256n + BigInt(p);
  }
  return n;
}

function parse6(text) {
  let s = text;
  // The last 32 bits may be written as IPv4, as in ::ffff:192.0.2.1
  const dotted = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const n = parse4(dotted[2]);
    if (n === null) return null;
    s = dotted[1] + (n >> 16n).toString(16) + ':' + (n & 0xffffn).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const groups = halves.map((h) => (h === '' ? [] : h.split(':')));
  const count = groups.flat().length;
  if (halves.length === 1 ? count !== 8 : count > 7) return null;
  if (!groups.flat().every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null;
  const zeros = Array(8 - count).fill('0');
  const all = halves.length === 1 ? groups[0] : [...groups[0], ...zeros, ...groups[1]];
  return all.reduce((n, g) => (n << 16n) | BigInt('0x' + g), 0n);
}

export function parseAddress(text) {
  const s = text.trim();
  if (s.includes('%')) fail('Remove the zone (the part after %) from the address');
  const v = s.includes(':') ? 6 : 4;
  const n = v === 6 ? parse6(s) : parse4(s);
  if (n === null) fail(`"${s}" is not a valid IP address`);
  return { v, n };
}

export function formatAddress(v, n) {
  if (v === 4) return [24n, 16n, 8n, 0n].map((s) => (n >> s) & 255n).join('.');
  // IPv4-mapped addresses are easier to read with the IPv4 part in dots.
  if (n >> 32n === 0xffffn) return '::ffff:' + formatAddress(4, n & 0xffffffffn);
  const groups = groups6(n).map((g) => g.toString(16));
  // RFC 5952: shorten the first longest run of two or more zero groups.
  let best = { at: -1, len: 1 };
  for (let i = 0; i < 8; i++) {
    let len = 0;
    while (i + len < 8 && groups[i + len] === '0') len++;
    if (len > best.len) best = { at: i, len };
    i += len;
  }
  if (best.at < 0) return groups.join(':');
  return groups.slice(0, best.at).join(':') + '::' + groups.slice(best.at + best.len).join(':');
}

const groups6 = (n) => Array.from({ length: 8 }, (_, i) => (n >> BigInt(112 - 16 * i)) & 0xffffn);

export const expand6 = (n) => groups6(n).map((g) => g.toString(16).padStart(4, '0')).join(':');

export const blockSize = (v, prefix) => 1n << BigInt(BITS[v] - prefix);

export const maskOf = (v, prefix) => (1n << BigInt(BITS[v])) - blockSize(v, prefix);

export function makeNetwork(v, addr, prefix) {
  const size = blockSize(v, prefix);
  const first = addr - (addr % size);
  return { v, addr, prefix, first, last: first + size - 1n };
}

export const formatNetwork = (net) => `${formatAddress(net.v, net.first)}/${net.prefix}`;

function parsePrefix(v, text) {
  if (/^\d+$/.test(text)) {
    const p = Number(text);
    if (p > BITS[v]) fail(`/${text} is too long: IPv${v} prefixes go up to /${BITS[v]}`);
    return p;
  }
  if (v === 6) fail(`"/${text}" is not a valid IPv6 prefix length`);
  const m = parse4(text);
  if (m === null) fail(`"${text}" is not a valid mask`);
  for (let p = 0; p <= 32; p++) if (maskOf(4, p) === m) return p;
  // Also accept wildcard masks as used in access lists, such as 0.0.0.255.
  for (let p = 0; p <= 32; p++) if (blockSize(4, p) - 1n === m) return p;
  return fail(`${text} is not a valid mask: its bits are not contiguous`);
}

// Accepts 192.0.2.10/24, 192.0.2.10/255.255.255.0, 192.0.2.10 255.255.255.0
// and a bare address, which counts as a single host.
export function parseNetwork(text) {
  const s = text.trim();
  if (!s) fail('Enter an IP address or network');
  const parts = s.split(/\s*\/\s*|\s+/);
  if (parts.length > 2) fail(`"${s}" is not a network`);
  const { v, n } = parseAddress(parts[0]);
  if (parts[1] === '') fail('Add a prefix length after the /');
  const prefix = parts.length === 2 ? parsePrefix(v, parts[1]) : BITS[v];
  return makeNetwork(v, n, prefix);
}

// First and last usable address. IPv4 loses the network and broadcast
// addresses, except in /31 (RFC 3021) and /32. IPv6 has no broadcast.
export function hostRange(net) {
  const reserved = net.v === 4 && net.prefix < 31;
  const first = reserved ? net.first + 1n : net.first;
  const last = reserved ? net.last - 1n : net.last;
  return { first, last, count: last - first + 1n, broadcast: reserved ? net.last : null };
}

const TYPES = [
  ['0.0.0.0/8', 'This network'], ['10.0.0.0/8', 'Private'],
  ['100.64.0.0/10', 'Shared by providers (CGNAT)'], ['127.0.0.0/8', 'Loopback'],
  ['169.254.0.0/16', 'Link-local'], ['172.16.0.0/12', 'Private'],
  ['192.0.0.0/24', 'Protocol assignments'], ['192.0.2.0/24', 'Documentation'],
  ['192.168.0.0/16', 'Private'], ['198.18.0.0/15', 'Benchmarking'],
  ['198.51.100.0/24', 'Documentation'], ['203.0.113.0/24', 'Documentation'],
  ['224.0.0.0/4', 'Multicast'], ['255.255.255.255/32', 'Limited broadcast'],
  ['240.0.0.0/4', 'Reserved'],
  ['::/128', 'Unspecified'], ['::1/128', 'Loopback'], ['::ffff:0:0/96', 'IPv4-mapped'],
  ['64:ff9b::/96', 'NAT64'], ['100::/64', 'Discard-only'], ['2001::/32', 'Teredo'],
  ['2001:db8::/32', 'Documentation'], ['3fff::/20', 'Documentation'], ['2002::/16', '6to4'],
  ['fc00::/7', 'Unique local (private)'], ['fe80::/10', 'Link-local'], ['ff00::/8', 'Multicast'],
].map(([cidr, name]) => ({ net: parseNetwork(cidr), name }));

const GLOBAL6 = parseNetwork('2000::/3');
const inside = (a, b) => a.v === b.v && a.first >= b.first && a.last <= b.last;

export function typeOf(net) {
  const hit = TYPES.find((t) => inside(net, t.net));
  if (hit) return hit.name;
  if (TYPES.some((t) => inside(t.net, net))) return 'Mixed: covers more than one type';
  if (net.v === 4) return 'Public';
  return inside(net, GLOBAL6) ? 'Global unicast (public)' : 'Reserved';
}

// Routers usually get the first host address. That is only a habit, so this is
// a guess, for IPv4 networks from /16 to /30. Larger ones are normally split up
// first, smaller ones have one or two addresses, and IPv6 routers mostly
// announce themselves. Ranges such as loopback have no gateway either.
const WITH_GATEWAY = /public|private|provider|documentation/i;
export function probableGateway(net) {
  if (net.v !== 4 || net.prefix < 16 || net.prefix > 30 || !WITH_GATEWAY.test(typeOf(net))) return null;
  return net.first + 1n;
}

// Name used for reverse DNS (PTR) of one address.
export function reverseName(v, n) {
  if (v === 4) return formatAddress(4, n).split('.').reverse().join('.') + '.in-addr.arpa';
  return [...expand6(n).replaceAll(':', '')].reverse().join('.') + '.ip6.arpa';
}

// Reverse DNS zones that hold the PTR records of a network.
//
// Zones are cut at dots: every 8 bits in IPv4, every 4 bits in IPv6. A prefix
// in between needs several zones, one for each network at the next cut.
// Networks smaller than an IPv4 /24 or IPv6 /124 sit inside one zone that they
// share with their neighbours (shared: true). For an IPv4 /25 to /31, classless
// is the zone a provider can delegate to you instead (RFC 2317).
export function reverseZones(net) {
  const [step, longest] = net.v === 4 ? [8, 24] : [4, 124];
  const name = ({ first, prefix }) => {
    const labels = reverseName(net.v, first).split('.');
    return labels.slice((BITS[net.v] - prefix) / step).join('.');
  };
  if (net.prefix > longest) {
    const zone = name(makeNetwork(net.v, net.first, longest));
    const classless = net.v === 4 && net.prefix < 32 ? `${net.first & 255n}/${net.prefix}.${zone}` : null;
    return { zones: [zone], shared: true, classless };
  }
  const cut = Math.ceil(net.prefix / step) * step;
  return { zones: splitEqual(net, cut, 128).subnets.map(name), shared: false, classless: null };
}

// ---- Split ----

// Returns up to `limit` of the equal subnets, and how many there are in total.
export function splitEqual(net, prefix, limit) {
  if (prefix < net.prefix || prefix > BITS[net.v]) fail(`Cannot split a /${net.prefix} into /${prefix}`);
  const total = 1n << BigInt(prefix - net.prefix);
  const size = blockSize(net.v, prefix);
  const subnets = [];
  for (let i = 0n; i < total && i < BigInt(limit); i++) {
    subnets.push(makeNetwork(net.v, net.first + i * size, prefix));
  }
  return { total, subnets };
}

// Reads "50", "Office 50" or "Office: 50", separated by lines or commas.
export function parseHostList(text) {
  return text.split(/[\n,;]/).map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = s.match(/^(?:(.*?)[\s:=]+)?(\d{1,30})$/);
    if (!m) fail(`"${s}": end each line with a number of hosts`);
    const hosts = BigInt(m[2]);
    if (hosts < 1n) fail(`"${s}": needs at least 1 host`);
    return { name: m[1] ?? '', hosts };
  });
}

// Smallest subnet that fits this many hosts.
function prefixFor(v, hosts, allow31) {
  const longest = v === 6 ? 128 : allow31 ? 31 : 30;
  for (let p = longest; p >= 0; p--) {
    if (hostRange(makeNetwork(v, 0n, p)).count >= hosts) return p;
  }
  return -1;
}

// Hands out subnets from largest to smallest. In that order every subnet
// starts on a boundary that suits it, so no gaps appear in between.
export function splitByHosts(net, wants, allow31 = false) {
  const queue = wants.map((w) => ({ ...w, prefix: prefixFor(net.v, w.hosts, allow31) }))
    .sort((a, b) => a.prefix - b.prefix);
  let next = net.first;
  const placed = [];
  const missing = [];
  for (const w of queue) {
    const size = w.prefix < 0 ? null : blockSize(net.v, w.prefix);
    if (size === null || next + size - 1n > net.last) {
      missing.push(w);
      continue;
    }
    placed.push({ ...w, net: makeNetwork(net.v, next, w.prefix) });
    next += size;
  }
  const unused = next > net.last ? [] : rangeToNetworks({ v: net.v, first: next, last: net.last });
  return { placed, missing, unused, used: next - net.first };
}

// ---- Ranges ----

// Fewest networks that cover exactly first..last.
export function rangeToNetworks({ v, first, last }) {
  const out = [];
  let at = first;
  while (at <= last) {
    let prefix = BITS[v];
    // Grow the block while it stays aligned and does not pass the end.
    while (prefix > 0) {
      const size = blockSize(v, prefix - 1);
      if (at % size !== 0n || at + size - 1n > last) break;
      prefix--;
    }
    out.push(makeNetwork(v, at, prefix));
    at += blockSize(v, prefix);
  }
  return out;
}

// One line: a network, an address, "first - last", or "192.0.2.10-20".
export function parseRange(text) {
  const s = text.trim();
  const dash = s.split(/\s*[-–]\s*/);
  if (dash.length === 1) {
    const { v, first, last } = parseNetwork(s);
    return { v, first, last, text: s };
  }
  if (dash.length !== 2 || !dash[0] || !dash[1]) fail(`"${s}" is not a range`);
  const a = parseAddress(dash[0]);
  const b = a.v === 4 && /^\d{1,3}$/.test(dash[1])
    ? parseAddress(dash[0].replace(/\d+$/, dash[1]))
    : parseAddress(dash[1]);
  if (a.v !== b.v) fail(`"${s}" mixes IPv4 and IPv6`);
  if (a.n > b.n) fail(`"${s}": the first address is after the last one`);
  return { v: a.v, first: a.n, last: b.n, text: s };
}

const byStart = (a, b) =>
  a.v - b.v || (a.first < b.first ? -1 : a.first > b.first ? 1 : a.last > b.last ? -1 : a.last < b.last ? 1 : 0);

// Joins ranges that overlap or touch.
export function mergeRanges(ranges) {
  const out = [];
  for (const r of [...ranges].sort(byStart)) {
    const top = out.at(-1);
    if (top && top.v === r.v && r.first <= top.last + 1n) {
      if (r.last > top.last) top.last = r.last;
    } else {
      out.push({ v: r.v, first: r.first, last: r.last });
    }
  }
  return out;
}

// Pairs that share addresses. Stops at `limit` pairs; `more` says so.
export function findOverlaps(ranges, limit = 100) {
  const sorted = [...ranges].sort(byStart);
  const pairs = [];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      if (b.v !== a.v || b.first > a.last) break;
      if (pairs.length === limit) return { pairs, more: true };
      const same = a.first === b.first && a.last === b.last;
      const kind = same ? 'same' : b.last <= a.last ? 'contains' : 'partly';
      pairs.push({ a, b, kind, first: b.first, last: b.last < a.last ? b.last : a.last });
    }
  }
  return { pairs, more: false };
}
