// Page code for What's My IP.
import { addressRows, checkAnswer, versionOf } from './address.js';
import { copyButton, el, values } from '/web/ui.js';

const result = document.getElementById('result');

// The name of an address host exists only in IPv4 or only in IPv6, so asking
// it shows the address of that kind. No answer means there is no such address.
async function askHost(host, version) {
  if (!host) return undefined;
  try {
    const r = await fetch(`https://${host}/`, { signal: AbortSignal.timeout(5000), credentials: 'omit' });
    return r.ok ? checkAnswer(await r.text(), version) : null;
  } catch {
    return null;
  }
}

const addressBlock = ({ version, ip }, lookup) => el('div', { class: 'address' },
  el('h2', {}, `IPv${version}`),
  ip ? el('div', {}, el('span', { class: 'answer mono' }, ip), copyButton(ip),
    lookup && el('a', { href: `/lookup#q=${ip}` }, 'Look up'))
    : el('p', { class: 'none' }, `Not found. Your connection does not seem to use IPv${version}.`));

function show(own, found) {
  const page = location.origin + location.pathname;
  result.replaceChildren(
    ...addressRows(own.ip, found).map((row) => addressBlock(row, own.lookup && !own.local)),
    own.local ? el('p', { class: 'note' }, 'This is a private address: you reached this site from the same computer or network, so it is not your address on the internet.') : '',
    el('details', {}, el('summary', {}, 'More details'), values([
      ['This page used', `IPv${versionOf(own.ip)}`],
      ['Your browser', navigator.userAgent],
      ['On the command line', `curl ${page}`],
      ['Only IPv4', own.ipv4Host ? `curl https://${own.ipv4Host}` : null],
      ['Only IPv6', own.ipv6Host ? `curl https://${own.ipv6Host}` : null],
    ])));
}

try {
  const r = await fetch('/api/myip');
  if (!r.ok) throw new Error(r.status === 429 ? 'Too many requests. Try again in a minute.' : 'The server could not answer. Try again later.');
  const own = await r.json();
  const [v4, v6] = await Promise.all([askHost(own.ipv4Host, 4), askHost(own.ipv6Host, 6)]);
  show(own, { 4: v4, 6: v6 });
} catch (e) {
  result.replaceChildren(el('p', { class: 'error' }, e instanceof TypeError ? 'No connection to the server. Try again later.' : e.message));
}
