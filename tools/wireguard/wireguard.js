// Page code for the WireGuard builder. It takes public keys only. Private and
// preshared keys are placeholders, filled in on the visitor's own devices.
import { clientConfig, commands, plan, randomSubnet6, SERVER, serverConfig } from './config.js';
import { copyButton, count, el } from '/web/ui.js';

const $ = (id) => document.getElementById(id);
const isFull = () => document.querySelector('input[name=tunnel]:checked').value === 'full';

function update() {
  $('more-networks').hidden = isFull();
  $('status').replaceChildren();
  // Nothing to say until the two fields without a default are filled in.
  if (!$('endpoint').value.trim() || !$('clients').value.trim()) { $('result').replaceChildren(); return; }
  try {
    show(plan({
      endpoint: $('endpoint').value, port: $('port').value, serverKey: $('server-key').value, clients: $('clients').value,
      subnet4: $('subnet4').value, subnet6: $('subnet6').value, dns: $('dns').value, networks: $('networks').value,
      full: isFull(), preshared: $('preshared').checked, keepalive: $('keepalive').checked,
    }));
  } catch (e) {
    $('result').replaceChildren();
    $('status').replaceChildren(el('p', { class: 'error' }, e.message));
  }
}

// ---- Showing ----

function download(name, text) {
  // Not text/plain: phones would add .txt to the name.
  const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
  el('a', { href: url, download: `${name}.conf` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function config(name, title, hint, text, open) {
  // Placeholders stand out, because they have to be replaced.
  const marked = text.split(/(<[^>]+>)/).map((part) => (part.startsWith('<') ? el('mark', {}, part) : part));
  return el('details', { class: 'config', 'data-name': name, open }, el('summary', {}, title, el('span', { class: 'hint' }, hint)),
    el('pre', {}, marked),
    el('div', { class: 'actions' }, copyButton(text), el('button', { type: 'button', class: 'small', onclick: () => download(name, text) }, 'Download')));
}

const step = (title, text, code) => [el('h3', {}, title), text && el('p', {}, text), el('pre', {}, code), copyButton(code)];

function finish(p) {
  return el('details', { class: 'setup' }, el('summary', {}, 'Filling in the keys, and QR codes for phones'),
    el('h3', {}, 'Private keys'),
    el('p', {}, 'Save each config on the device it is for, and replace <private key of …> with the contents of its private.key. WireGuard refuses a config with a placeholder left in it.'),
    p.preshared && step('Preshared keys', 'Make one for each client. Put it into the config of that client and into its [Peer] part on the server, and move it between them only in a safe way, such as over SSH.', 'umask 077\nwg genpsk > preshared.key'),
    step('QR code for a phone', 'Run this on your own computer when all keys are filled in, then scan the code with the WireGuard app. The code contains the private key, so do not share a picture of it.', 'sudo apt install qrencode\nqrencode -t ansiutf8 < client.conf'));
}

function setup(p) {
  const c = commands(p);
  return el('details', { class: 'setup' }, el('summary', {}, 'Setting up the server (Ubuntu)'),
    el('p', {}, 'The configs alone are not enough. IP forwarding and firewall rules must be set up separately. In these examples, replace eth0 with the network card of your server, shown by "ip route get 1.1.1.1".'),
    step('Install', `Run this in the folder with ${SERVER}.conf, after filling in the keys. The wg command for making keys comes with the same package.`, c.install),
    step('IP forwarding', 'Needed for clients to reach each other, other networks or the internet.', c.forwarding),
    step('Firewall', `For ufw. The second line lets clients out through eth0. If clients should reach each other, add it once more with "out on ${SERVER}". Also open the UDP port at your hosting provider or router.`, c.firewall),
    step('NAT', `Needed for the internet, and for networks that have no route back to the tunnel. Add these lines to the [Interface] part of ${SERVER}.conf.`, c.nat),
    step('Start', null, c.start));
}

function show(p) {
  // Redrawn while typing, so what the visitor opened or closed is kept.
  const before = new Map([...$('result').querySelectorAll('details')].map((d) => [d.dataset.name ?? d.querySelector('summary').textContent, d.open]));
  const nodes = [
    el('h2', {}, `Server and ${count(p.clients.length)} ${p.clients.length === 1 ? 'client' : 'clients'}`),
    config(SERVER, `Server: ${SERVER}.conf`, p.serverAddress.join(', '), serverConfig(p), before.get(SERVER) ?? true),
    ...p.clients.map((c, i) => config(c.name, c.name, c.addresses.join(', '), clientConfig(p, i), before.get(c.name) ?? i === 0)),
    finish(p),
    setup(p),
  ];
  for (const d of nodes) if (d.className === 'setup') d.open = before.get(d.querySelector('summary').textContent) ?? false;
  $('status').replaceChildren(...p.notes.map((n) => el('p', { class: 'hint' }, n)));
  $('result').replaceChildren(...nodes);
}

// ---- Page ----

$('keygen-copy').append(copyButton($('keygen').textContent));
$('form').addEventListener('submit', (e) => e.preventDefault());
$('form').addEventListener('input', update);
$('random6').addEventListener('click', () => { $('subnet6').value = randomSubnet6(); update(); });
update();
