// Page code for the WireGuard generator. Keys only exist in this page: they are
// not put in the link, stored, logged or sent, and are gone when it is closed.
import { clientConfig, commands, plan, randomSubnet6, SERVER, serverConfig } from './config.js';
import { keyPair, presharedKey, whyNot } from './keys.js';
import { qrcode } from './qrcode.js';
import { copyButton, count, el } from '/web/ui.js';

const $ = (id) => document.getElementById(id);
const FIELDS = ['endpoint', 'port', 'names', 'subnet4', 'subnet6', 'dns', 'networks'];
const isFull = () => document.querySelector('input[name=tunnel]:checked').value === 'full';

// Keys by client name, so that changing for example the DNS server keeps them.
let keys = null;
let run = 0;

async function clientKeys(name) {
  if (!keys.clients.has(name)) keys.clients.set(name, { ...await keyPair(), preshared: presharedKey() });
  const k = keys.clients.get(name);
  return $('preshared').checked ? k : { ...k, preshared: '' };
}

async function update(fresh) {
  const mine = ++run;
  let p;
  try {
    p = plan({ ...Object.fromEntries(FIELDS.map((id) => [id, $(id).value])), full: isFull(), keepalive: $('keepalive').checked });
  } catch (e) {
    $('result').replaceChildren();
    $('status').replaceChildren(el('p', { class: 'error' }, e.message));
    return;
  }
  try {
    if (fresh || !keys) keys = { server: await keyPair(), clients: new Map() };
    const used = { server: keys.server, clients: [] };
    for (const c of p.clients) used.clients.push(await clientKeys(c.name));
    if (mine !== run) return; // the form has changed again meanwhile
    show(p, used);
  } catch {
    if (mine !== run) return;
    $('result').replaceChildren();
    $('status').replaceChildren(el('p', { class: 'error' }, 'The keys could not be made. Reload the page and try again.'));
  }
}

// ---- Showing ----

function download(name, text) {
  // Not text/plain: phones would add .txt to the name.
  const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
  el('a', { href: url, download: `${name}.conf` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function qrCanvas(name, text) {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const scale = 6;
  const edge = 4; // the white border that scanners need
  const size = (n + 2 * edge) * scale;
  const canvas = el('canvas', { width: size, height: size, role: 'img', 'aria-label': `QR code with the config of ${name}` });
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, size, size);
  g.fillStyle = '#000';
  for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) if (qr.isDark(y, x)) g.fillRect((x + edge) * scale, (y + edge) * scale, scale, scale);
  return canvas;
}

function config(name, title, hint, text, { open, qr }) {
  const parts = el('div', { class: 'parts' }, el('div', {}, el('pre', {}, text),
    el('div', { class: 'actions' }, copyButton(text), el('button', { type: 'button', class: 'small', onclick: () => download(name, text) }, 'Download'))));
  const box = el('details', { class: 'config', 'data-name': name, open }, el('summary', {}, title, el('span', { class: 'hint' }, hint)), parts);
  // Drawn when opened, so that 50 clients do not slow the page down.
  const draw = () => { if (qr && box.open && !parts.querySelector('canvas')) parts.append(qrCanvas(name, text)); };
  box.addEventListener('toggle', draw);
  draw();
  return box;
}

function setup(p) {
  const c = commands(p);
  const step = (title, text, code) => [el('h3', {}, title), text && el('p', {}, text), el('pre', {}, code), copyButton(code)];
  return el('details', { class: 'setup' }, el('summary', {}, 'Setting up the server (Ubuntu)'),
    el('p', {}, 'The configs alone are not enough. IP forwarding and firewall rules must be set up separately. In these examples, replace eth0 with the network card of your server, shown by "ip route get 1.1.1.1".'),
    step('Install', `Run this in the folder with the downloaded ${SERVER}.conf.`, c.install),
    step('IP forwarding', 'Needed for clients to reach each other, other networks or the internet.', c.forwarding),
    step('Firewall', `For ufw. The second line lets clients out through eth0. If clients should reach each other, add it once more with "out on ${SERVER}". Also open the UDP port at your hosting provider or router.`, c.firewall),
    step('NAT', `Needed for the internet, and for networks that have no route back to the tunnel. Add these lines to the [Interface] part of ${SERVER}.conf.`, c.nat),
    step('Start', null, c.start));
}

function show(p, used) {
  const open = new Set([...document.querySelectorAll('.config[open]')].map((d) => d.dataset.name));
  const first = !document.querySelector('.config');
  $('generate').textContent = 'New keys';
  $('status').replaceChildren(
    ...p.notes.map((n) => el('p', { class: 'hint' }, n)),
    el('p', { class: 'hint' }, 'Changes above keep these keys. "New keys" replaces all of them. Save the configs before you leave: they cannot be shown again.'),
  );
  $('result').replaceChildren(
    el('h2', {}, `Server and ${count(p.clients.length)} ${p.clients.length === 1 ? 'client' : 'clients'}`),
    config(SERVER, `Server: ${SERVER}.conf`, p.serverAddress.join(', '), serverConfig(p, used), { open: first || open.has(SERVER) }),
    ...p.clients.map((c, i) => config(c.name, c.name, c.addresses.join(', '), clientConfig(p, used, i), { open: first ? i === 0 : open.has(c.name), qr: true })),
    setup(p),
  );
}

// ---- Page ----

$('form').addEventListener('submit', (e) => { e.preventDefault(); update(true); });
let typing;
const changed = () => { clearTimeout(typing); if (keys) typing = setTimeout(update, 300); };
$('form').addEventListener('input', () => { $('more-networks').hidden = isFull(); changed(); });
$('random6').addEventListener('click', () => { $('subnet6').value = randomSubnet6(); changed(); });

// Do not leave keys in a page the browser keeps for the Back button.
window.addEventListener('pagehide', () => {
  run += 1;
  clearTimeout(typing);
  keys = null;
  $('result').replaceChildren();
  $('status').replaceChildren();
  $('generate').textContent = 'Generate';
});

$('more-networks').hidden = isFull();
const reason = await whyNot();
if (reason) {
  $('unsupported').textContent = reason;
  $('generate').disabled = true;
}
