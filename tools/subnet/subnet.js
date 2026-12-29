// Page code for the subnet tabs. The maths is in ip.js.
import * as ip from './ip.js';
import { el, values, table, copyButton, count } from '/web/ui.js';

const $ = (id) => document.getElementById(id);
const PAGE = 256; // rows shown at a time in long lists
const EXAMPLE = '192.0.2.10/26';

const tabs = {
  calculate: {
    title: 'Subnet calculator',
    label: 'IP address or network',
    hint: 'IPv4 or IPv6, such as 192.0.2.10/26, 192.0.2.10 255.255.255.192 or 2001:db8::/48.',
    show: showCalculate,
  },
  split: {
    title: 'Split a network',
    label: 'Network to split',
    hint: 'IPv4 or IPv6, such as 192.0.2.0/24.',
    show: showSplit,
  },
  ranges: {
    title: 'IP ranges and CIDRs',
    label: 'Ranges, networks and addresses',
    hint: 'One per line, such as 192.0.2.10 - 192.0.2.99, 192.0.2.10-99 or 198.51.100.0/24. They are merged into the shortest list.',
    show: showRanges,
  },
};
const siteName = document.title.split(' · ').at(-1);
let tab;
let shown = PAGE;

const text = (net, n) => ip.formatAddress(net.v, n);
const lines = () => $('q').value.split('\n').map((s) => s.trim()).filter(Boolean);
const sizeText = (v, prefix) => {
  const n = ip.blockSize(v, prefix);
  return n < 10n ** 12n ? count(n) : `2^${ip.BITS[v] - prefix}`;
};

// Calculate and Split work on one network, so they use the first line.
function firstNetwork() {
  const all = lines();
  const net = ip.parseNetwork(all[0] ?? '');
  const note = all.length > 1
    ? el('p', { class: 'hint' }, `Using the first of ${all.length} lines. The Ranges tab uses them all.`) : null;
  return { net, note };
}

// ---- Calculate ----

function showCalculate() {
  const { net, note } = firstNetwork();
  const h = ip.hostRange(net);
  const v4 = net.v === 4;
  const name = ip.formatNetwork(net);
  const mask = text(net, ip.maskOf(net.v, net.prefix));
  const single = h.count === 1n;
  const hosts = h.count < 10n ** 12n ? count(h.count) : `2^${ip.BITS[net.v] - net.prefix}`;
  const binary = (n) => ip.formatAddress(4, n).split('.').map((o) => Number(o).toString(2).padStart(8, '0')).join('.');
  return [
    note,
    el('div', { class: 'head' }, el('p', { class: 'main' }, name), copyButton(name)),
    values([
      ['Network', text(net, net.first)],
      ['Broadcast', v4 ? (h.broadcast === null ? `None in a /${net.prefix}` : text(net, h.broadcast)) : null],
      [v4 ? 'Host range' : 'Address range', single ? text(net, h.first) : `${text(net, h.first)} – ${text(net, h.last)}`],
      [v4 ? 'Usable hosts' : 'Addresses', hosts],
      ['Subnet mask', v4 ? mask : null],
      ['Prefix length', `/${net.prefix}`],
    ]),
    el('details', { id: 'details' }, el('summary', {}, 'More details'), values([
      ['Address entered', net.addr === net.first ? null : text(net, net.addr)],
      ['Address type', ip.typeOf(net)],
      ['Total addresses', count(ip.blockSize(net.v, net.prefix))],
      ['Wildcard mask', v4 ? text(net, ip.blockSize(4, net.prefix) - 1n) : null],
      ['Mask in full', v4 ? null : mask],
      ['Written in full', v4 ? null : ip.expand6(net.addr)],
      ['/64 networks', !v4 && net.prefix < 64 ? count(1n << BigInt(64 - net.prefix)) : null],
      ['Reverse DNS name', ip.reverseName(net.v, net.addr)],
      ['Address in hex', '0x' + net.addr.toString(16).padStart(v4 ? 8 : 32, '0')],
      ['Address as number', net.addr.toString()],
      ['Address in binary', v4 ? binary(net.addr) : null],
      ['Mask in binary', v4 ? binary(ip.maskOf(4, net.prefix)) : null],
    ])),
  ];
}

// ---- Split ----

let optionsFor = '';
let wantedPrefix = null; // kept while the network is changed or half typed

function fillPrefixes(net) {
  const key = `${net.v}/${net.prefix}`;
  if (optionsFor !== key) {
    optionsFor = key;
    $('prefix').replaceChildren(...Array.from({ length: ip.BITS[net.v] - net.prefix }, (_, i) => {
      const p = net.prefix + 1 + i;
      const n = i + 1 < 40 ? count(1n << BigInt(i + 1)) : `2^${i + 1}`;
      return el('option', { value: p }, `/${p}: ${n} subnets of ${sizeText(net.v, p)}`);
    }));
  }
  const usual = net.v === 6 && net.prefix < 64 ? 64 : net.prefix + 1;
  const ok = wantedPrefix > net.prefix && wantedPrefix <= ip.BITS[net.v];
  $('prefix').value = ok ? wantedPrefix : usual;
}

const range = (net) => {
  const h = ip.hostRange(net);
  return h.count === 1n ? text(net, h.first) : `${text(net, h.first)} – ${text(net, h.last)}`;
};

function showSplit() {
  const { net, note } = firstNetwork();
  $('p31-label').hidden = net.v === 6;
  if (net.prefix === ip.BITS[net.v]) throw new Error(`${ip.formatNetwork(net)} is a single address, so it cannot be split. Add a prefix length such as /24.`);
  fillPrefixes(net);
  const byHosts = document.querySelector('[name=mode]:checked').value === 'hosts';
  return [note, ...(byHosts ? splitByHosts(net) : splitEqual(net))];
}

function splitEqual(net) {
  const prefix = Number($('prefix').value);
  const { total, subnets } = ip.splitEqual(net, prefix, shown);
  const part = total > BigInt(subnets.length);
  return [
    el('div', { class: 'head' }, el('h2', {}, `${count(total)} × /${prefix} in ${ip.formatNetwork(net)}`),
      copyButton(subnets.map(ip.formatNetwork).join('\n'), part ? `Copy first ${count(subnets.length)}` : 'Copy all')),
    table([{ name: 'Subnet' }, { name: net.v === 4 ? 'Host range' : 'Address range' }, { name: net.v === 4 ? 'Hosts' : 'Addresses', num: true }],
      subnets.map((s) => [ip.formatNetwork(s), range(s), net.v === 4 ? count(ip.hostRange(s).count) : sizeText(6, prefix)])),
    part && moreButton(),
    el('p', { class: 'hint' }, 'No unused space: equal subnets fill the network exactly.'),
  ];
}

const moreButton = () => el('button', { type: 'button', class: 'more', onclick: () => { shown += PAGE; update(); } }, `Show ${PAGE} more`);

function splitByHosts(net) {
  const wants = ip.parseHostList($('hosts').value);
  if (!wants.length) throw new Error('Enter at least one number of hosts');
  if (wants.length > 2000) throw new Error('Enter at most 2,000 subnets');
  const r = ip.splitByHosts(net, wants, $('p31').checked);
  const named = wants.some((w) => w.name);
  const total = ip.blockSize(net.v, net.prefix);
  const label = (w) => (w.name ? `${w.name} (${count(w.hosts)} hosts)` : `${count(w.hosts)} hosts`);
  return [
    r.missing.length > 0 && el('p', { class: 'error' }, `Not enough space in ${ip.formatNetwork(net)} for: ${r.missing.map(label).join(', ')}.`),
    r.placed.length > 0 && el('div', { class: 'head' }, el('h2', {}, `Subnets in ${ip.formatNetwork(net)}`),
      copyButton(r.placed.map((p) => [p.name, ip.formatNetwork(p.net)].filter(Boolean).join('\t')).join('\n'), 'Copy all')),
    r.placed.length > 0 && table(
      [...(named ? [{ name: 'Name', text: true }] : []), { name: 'Subnet' }, { name: net.v === 4 ? 'Host range' : 'Address range' }, { name: 'Needed', num: true }, { name: 'Available', num: true }],
      r.placed.map((p) => [...(named ? [p.name] : []), ip.formatNetwork(p.net), range(p.net), count(p.hosts), count(ip.hostRange(p.net).count)])),
    net.v === 6 && el('p', { class: 'hint' }, 'IPv6 networks with hosts normally use /64 whatever the host count. Smaller subnets break automatic addressing.'),
    el('section', {}, el('h2', {}, 'Unused space'),
      r.unused.length
        ? [el('p', {}, `${count(total - r.used)} of ${count(total)} addresses are free.`),
          table([{ name: 'Free block' }, { name: 'Addresses', num: true }], r.unused.map((u) => [ip.formatNetwork(u), sizeText(u.v, u.prefix)]))]
        : el('p', {}, 'None. The network is full.')),
  ];
}

// ---- Ranges ----

function showRanges() {
  const all = lines();
  if (!all.length) throw new Error('Enter at least one range, network or address');
  if (all.length > 5000) throw new Error('Enter at most 5,000 lines');
  const ranges = [];
  const errors = [];
  all.forEach((line, i) => {
    try { ranges.push(ip.parseRange(line)); } catch (e) { errors.push(all.length > 1 ? `Line ${i + 1}: ${e.message}` : e.message); }
  });
  const problems = errors.length > 0 && el('div', { class: 'error', role: 'status' },
    errors.slice(0, 10).map((e) => el('p', {}, e)), errors.length > 10 && el('p', {}, `And ${errors.length - 10} more lines with errors.`));
  if (!ranges.length) return [problems];

  const merged = ip.mergeRanges(ranges);
  const nets = merged.flatMap(ip.rangeToNetworks);
  const { pairs, more } = ip.findOverlaps(ranges);
  const kinds = { same: 'is the same as', contains: 'contains', partly: 'partly overlaps' };
  const part = nets.length > shown;
  return [
    problems,
    el('div', { class: 'head' }, el('h2', {}, `${count(nets.length)} ${nets.length === 1 ? 'network covers' : 'networks cover'} ${all.length === 1 ? 'this' : 'all of these'}`),
      copyButton(nets.map(ip.formatNetwork).join('\n'), 'Copy all')),
    table([{ name: 'Network' }, { name: 'First – last address' }, { name: 'Addresses', num: true }],
      nets.slice(0, shown).map((n) => [ip.formatNetwork(n), `${text(n, n.first)} – ${text(n, n.last)}`, sizeText(n.v, n.prefix)])),
    part && moreButton(),
    ranges.length > 1 && el('section', {}, el('h2', {}, 'Overlaps'),
      pairs.length === 0 ? el('p', {}, 'None. No address appears twice.')
        : table([{ name: 'Entry' }, { name: '', text: true }, { name: 'Entry' }, { name: 'Shared addresses', num: true }],
          pairs.map((p) => [p.a.text, kinds[p.kind], p.b.text, count(p.last - p.first + 1n)])),
      more && el('p', { class: 'hint' }, `Only the first ${pairs.length} overlaps are shown.`)),
    el('details', { id: 'details' }, el('summary', {}, 'More details'),
      el('p', {}, 'The same addresses as continuous ranges:'),
      table([{ name: 'First address' }, { name: 'Last address' }, { name: 'Addresses', num: true }],
        merged.slice(0, 1000).map((m) => [text(m, m.first), text(m, m.last), count(m.last - m.first + 1n)])),
      merged.length > 1000 && el('p', { class: 'hint' }, 'Only the first 1,000 ranges are shown.')),
  ];
}

// ---- Page state ----

// The input and options are kept in the URL, so any result can be shared.
function urlFor(name) {
  const p = new URLSearchParams();
  if ($('q').value.trim()) p.set('q', $('q').value.trim());
  if (document.querySelector('[name=mode]:checked').value === 'hosts') p.set('mode', 'hosts');
  if (wantedPrefix) p.set('prefix', wantedPrefix);
  if ($('hosts').value.trim() !== HOSTS) p.set('hosts', $('hosts').value.trim());
  if ($('p31').checked) p.set('p31', '1');
  // Keep / and : readable; they are allowed in a query.
  const query = p.toString().replaceAll('%2F', '/').replaceAll('%3A', ':');
  return `/subnet/${name}${query ? '?' + query : ''}`;
}

const HOSTS = 'Office 28\nPhones 12\nRouter link 2';

function readUrl() {
  const p = new URLSearchParams(location.search);
  tab = location.pathname.split('/').at(-1);
  if (!tabs[tab]) tab = 'calculate';
  $('q').value = p.get('q') ?? EXAMPLE;
  $('hosts').value = p.get('hosts') ?? HOSTS;
  $('p31').checked = p.get('p31') === '1';
  wantedPrefix = Number(p.get('prefix')) || null;
  document.querySelector(`[name=mode][value=${p.get('mode') === 'hosts' ? 'hosts' : 'equal'}]`).checked = true;
}

function update() {
  const t = tabs[tab];
  document.title = `${t.title} · ${siteName}`;
  $('q-label').textContent = t.label;
  $('q-hint').textContent = t.hint;
  $('q').rows = tab === 'ranges' ? 5 : 1;
  $('split-options').hidden = tab !== 'split';
  const byHosts = document.querySelector('[name=mode]:checked').value === 'hosts';
  $('equal-options').hidden = byHosts;
  $('hosts-options').hidden = !byHosts;

  const open = $('details')?.open; // stay open while typing
  let content;
  try { content = t.show(); } catch (e) { content = [el('p', { class: 'error' }, e.message)]; }
  $('result').replaceChildren(...content.filter(Boolean));
  if (open && $('details')) $('details').open = true;

  for (const a of document.querySelectorAll('.tabs a')) {
    const name = a.pathname.split('/').at(-1);
    a.href = urlFor(name);
    if (name === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}

// Browsers limit how often the URL may change, so wait for a pause in typing.
let timer;
function changed() {
  shown = PAGE;
  update();
  clearTimeout(timer);
  timer = setTimeout(() => {
    const url = urlFor(tab);
    if (url.length < 4000) history.replaceState(null, '', url);
  }, 300);
}

for (const id of ['q', 'hosts', 'p31']) $(id).addEventListener('input', changed);
for (const r of document.querySelectorAll('[name=mode]')) r.addEventListener('change', changed);
$('prefix').addEventListener('change', () => { wantedPrefix = Number($('prefix').value); changed(); });
// The example is replaced by typing: the first click selects all of it.
$('q').addEventListener('focus', () => { if ($('q').value === EXAMPLE) $('q').select(); });

for (const a of document.querySelectorAll('.tabs a')) {
  a.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; // new tab or window
    e.preventDefault();
    clearTimeout(timer);
    tab = a.pathname.split('/').at(-1);
    shown = PAGE;
    // A very long input stays on the page but does not go in the address.
    const url = urlFor(tab);
    history.pushState(null, '', url.length < 4000 ? url : `/subnet/${tab}`);
    update();
  });
}
window.addEventListener('popstate', () => { clearTimeout(timer); readUrl(); shown = PAGE; update(); });

readUrl();
update();
