// Page code for Lookup. Each part of the answer is asked for separately and
// fills in its own rows, so a slow registry does not hold up the rest.
import { copyButton, el, info, table, values } from '/web/ui.js';
import { ageNote, expiryNote, explainStatus, formatDate, hashFor, isEmail, queryFromHash, readQuery } from './query.js';

const $ = (id) => document.getElementById(id);
const form = $('form');
const input = $('query');
const result = $('result');
const problem = $('problem');
const title = document.title;
let current = 0; // answers to an older question are ignored

async function ask(path, q) {
  let r;
  try {
    r = await fetch(`/api/lookup/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q }), signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error('No connection to the server. Try again later.');
  }
  if (r.status === 429) throw new Error('Too many lookups. Try again in a minute.');
  const answer = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(answer.error ?? 'The server could not answer. Try again later.');
  return answer;
}

const say = (text) => el('span', { class: 'say' }, text);
const aside = (text, warn) => (text ? el('span', { class: warn ? 'aside soon-over' : 'aside' }, ` (${text})`) : null);
const link = (q) => el('a', { href: hashFor(q) }, q);
const outside = (href, text) => el('a', { href, rel: 'noopener noreferrer', target: '_blank' }, text);
const lines = (list) => list.map((x) => el('span', { class: 'line' }, x));
const email = (address) => (isEmail(address)
  ? [el('a', { href: `mailto:${address}` }, address), ' ', copyButton(address)] : address);
const date = (iso, note, warn) => (formatDate(iso) ? [formatDate(iso), aside(note, warn)] : null);

// A list of rows whose values arrive later: rows.set('owner', ...).
// null removes a row.
function rowList(names) {
  const cells = {};
  const node = el('dl', { class: 'values' });
  for (const [key, label] of Object.entries(names)) {
    const dt = el('dt', {}, label);
    const dd = el('dd', {}, el('span', { class: 'loading' }, 'Loading…'));
    cells[key] = { dt, dd };
    node.append(dt, dd);
  }
  return {
    node,
    set(key, ...content) {
      const { dt, dd } = cells[key];
      if (content.length === 1 && content[0] == null) { dt.remove(); dd.remove(); return; }
      dd.replaceChildren(...content.flat(Infinity).filter((c) => c != null && c !== false));
    },
    // When a request fails, its first row says why and its others go away.
    fail(keys, error) {
      keys.forEach((key, i) => this.set(key, i ? null : el('span', { class: 'say error' }, error.message)));
    },
  };
}

// Runs one request and hands over its answer, unless there is a new question.
async function part(id, path, q, rows, keys, show) {
  let answer;
  try {
    answer = await ask(path, q);
  } catch (e) {
    if (id === current) rows.fail(keys, e);
    return;
  }
  if (id === current) show(answer);
}

const heading = (query) => el('h2', { class: 'answer mono' }, query.shown,
  query.q !== query.shown && el('small', {}, `In DNS: ${query.q}`));
const more = (...content) => el('details', {}, el('summary', {}, 'More details'), content);

// ---- IP address ----

async function lookUpIP(id, query) {
  let place;
  let placeError;
  try { place = await ask('location', query.q); } catch (e) { placeError = e; }
  if (id !== current) return;
  if (place?.reserved) {
    result.replaceChildren(heading(query), el('p', {},
      `This is not a public address. It is ${place.reserved}, so it has no owner or location.`));
    return;
  }
  const rows = rowList({ place: 'Location', network: 'Network', owner: 'Owner', range: 'Range', abuse: 'Abuse contact', reverse: 'Reverse DNS' });
  const details = el('div');
  const credit = el('p', { class: 'hint credit' });
  result.replaceChildren(heading(query), rows.node, details, credit);

  if (placeError) {
    rows.fail(['place', 'network'], placeError);
  } else if (!place.available) {
    rows.set('place', say('The location database is not installed on this server.'));
    rows.set('network', null);
  } else {
    // The city is often just the provider's office, hence "about".
    const where = [place.city, place.region !== place.city && place.region, place.country].filter(Boolean).join(', ');
    rows.set('place', say(where || 'Unknown'), where && aside('approximate'));
    rows.set('network', place.asn ? [`AS${place.asn} `, say(place.asName)] : say('Not announced on the internet'));
    credit.append(outside('https://db-ip.com', 'IP Geolocation by DB-IP'));
  }

  part(id, 'owner', query.q, rows, ['owner', 'range', 'abuse'], (o) => {
    if (!o.found) {
      rows.set('owner', say('The registry has no entry for this address.'));
      rows.set('range', null);
      rows.set('abuse', null);
      return;
    }
    rows.set('owner', say(o.owner || 'Not listed'));
    const cidrs = o.cidrs ?? [];
    rows.set('range', cidrs.length ? lines(cidrs.slice(0, 6)) : `${o.first} – ${o.last}`,
      cidrs.length > 6 && aside(`and ${cidrs.length - 6} more networks`));
    rows.set('abuse', o.abuse ? email(o.abuse) : say('Not listed'));
    details.replaceChildren(more(values([
      ['First address', o.first],
      ['Last address', o.last],
      ['Network name', o.name],
      ['Country in registry', o.country],
      ['Registered', formatDate(o.created)],
      ['Last changed', formatDate(o.changed)],
      ['Registry', o.registry],
      ['Registry entry', o.handle],
    ])));
  });
  part(id, 'reverse', query.q, rows, ['reverse'], ({ names }) => {
    rows.set('reverse', names.length ? lines(names.map((n) => [
      /^[a-z0-9._-]+\.[a-z0-9-]+$/.test(n.name) ? link(n.name) : n.name,
      !n.confirmed && aside('this name does not point back to the address'),
    ]).map((x) => el('span', {}, ...x.filter(Boolean)))) : say('None'));
  });
}

// ---- Domain ----

const list = (records, type) => records.filter((r) => r.type === type);
const links = (records) => lines(records.map((r) => (r.host ? link(r.host) : r.value)));

// An SRV value is "priority weight port host". The lowest priority goes first.
function serviceLine(r) {
  if (!r.host) return say('None: this service is not offered');
  const [priority, weight, port] = r.value.split(' ');
  return el('span', {}, link(r.host), `:${port}`, aside(`priority ${priority}, weight ${weight}`));
}

function recordTable(records) {
  // Some resolvers do not pass on how long a record may be kept.
  const ttl = records.every((r) => r.ttl > 0);
  const node = table([{ name: 'Type' }, { name: 'Value' }, ...(ttl ? [{ name: 'TTL', num: true }] : [])],
    records.map((r) => {
      const [before, after] = r.host ? r.value.split(r.host) : [r.value, ''];
      return [r.type, el('span', {}, before, r.host && link(r.host), after), ...(ttl ? [String(r.ttl)] : [])];
    }));
  node.classList.add('records');
  node.querySelectorAll('tbody tr').forEach((tr, i) => {
    if (i && records[i - 1].type === records[i].type) tr.classList.add('again');
  });
  return node;
}

function lookUpDomain(id, query) {
  // Names such as _sip._tcp.example.com say where a service runs.
  const service = query.q.startsWith('_');
  const rows = rowList({ ...(service ? { srv: 'Service (SRV)' } : { address: 'Addresses', mail: 'Mail servers' }), ns: 'Name servers', registrar: 'Registrar', created: 'Registered', expires: 'Expires' });
  const details = el('div');
  const records = el('div');
  result.replaceChildren(heading(query), rows.node, details, records);

  part(id, 'dns', query.q, rows, service ? ['srv', 'ns'] : ['address', 'mail', 'ns'], (d) => {
    if (!d.exists) {
      rows.set(service ? 'srv' : 'address', say('This name does not exist in DNS.'));
      if (!service) rows.set('mail', null);
      rows.set('ns', null);
      return;
    }
    const unread = (...types) => types.some((t) => d.failed.includes(t));
    const show = (key, found, types, none) => rows.set(key, found.length ? links(found)
      : say(unread(...types) ? 'Could not be read. Try again later.' : none));
    if (service) {
      const srv = list(d.records, 'SRV');
      if (srv.length) rows.set('srv', lines(srv.map(serviceLine)));
      else show('srv', srv, ['SRV'], 'None');
    } else {
      const addresses = [...list(d.records, 'A'), ...list(d.records, 'AAAA')];
      if (addresses.length) {
        // One "i" next to the first address, its note below them all.
        const [button, note] = info('addresses', `Click ${addresses.length > 1 ? 'an' : 'the'} IP address to look up its location, network and owner.`);
        const shown = links(addresses);
        shown[0].append(button);
        rows.set('address', shown, note);
      } else {
        show('address', addresses, ['A', 'AAAA'], 'None');
      }
      const mx = list(d.records, 'MX');
      if (mx.length && !mx.some((r) => r.host)) rows.set('mail', say('None: this domain accepts no mail'));
      else show('mail', mx, ['MX'], 'None');
    }
    show('ns', list(d.records, 'NS'), ['NS'], 'None');
    const elsewhere = d.zone && d.zone !== query.q;
    records.replaceChildren(
      el('h3', {}, 'DNS records'),
      d.records.length ? recordTable(d.records) : el('p', {}, 'This name has no records of its own.'),
      el('p', { class: 'hint' }, [
        elsewhere && `The NS and SOA records belong to ${d.zone}.`,
        d.failed.length > 0 && `Could not be read: ${d.failed.join(', ')}.`,
      ].filter(Boolean).join(' ')));
  });

  part(id, 'registration', query.q, rows, ['registrar', 'created', 'expires'], (r) => {
    const now = Date.now();
    if (!r.found) {
      rows.set('registrar', r.supported ? say(`${r.domain} is not registered, or the registry does not list it.`)
        : [say(`The .${r.tld} registry does not offer this over RDAP. `),
          outside(`https://www.iana.org/domains/root/db/${encodeURIComponent(r.tld)}.html`, say('Find the registry')) ]);
      rows.set('created', null);
      rows.set('expires', null);
      return;
    }
    rows.set('registrar', say(r.registrar || 'Not listed'));
    rows.set('created', date(r.created, ageNote(r.created, now)));
    const expiry = r.expires && expiryNote(r.expires, now);
    rows.set('expires', date(r.expires, expiry?.text, expiry?.warn));
    details.replaceChildren(more(values([
      ['Registered domain', r.domain !== query.q ? link(r.domain) : null],
      ['Last changed', formatDate(r.changed)],
      ['Registrar abuse contact', r.abuse ? email(r.abuse) : null],
      ['Registrar IANA ID', r.ianaId],
      ['DNSSEC', r.signed == null ? null : say(r.signed ? 'Signed' : 'Not signed')],
      ['Status', r.status?.length ? lines(r.status.map((s) => el('span', {}, say(s), aside(explainStatus(s))))) : null],
    ])));
  });
}

// ---- Question ----

function clear() {
  current += 1; // answers still on their way are ignored
  problem.textContent = '';
  input.removeAttribute('aria-invalid');
  result.replaceChildren();
  document.title = title;
}

function run() {
  const text = queryFromHash(location.hash);
  clear();
  input.value = text;
  if (!text) return;
  const query = readQuery(text);
  if (query.error) {
    showProblem(query.error);
    return;
  }
  document.title = `${query.shown} – ${title}`;
  if (query.kind === 'ip') lookUpIP(current, query);
  else lookUpDomain(current, query);
}

function showProblem(text) {
  problem.textContent = text;
  input.setAttribute('aria-invalid', 'true');
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const query = readQuery(input.value);
  if (query.error) {
    // Old results under a new question would be misleading. The old link goes
    // too, but Back still leads to it.
    if (location.hash) history.pushState(null, '', location.pathname);
    clear();
    showProblem(query.error);
    return;
  }
  const hash = hashFor(query.shown);
  if (location.hash === hash) run(); // the same question again
  else location.hash = hash; // runs through hashchange, and Back works
});
window.addEventListener('hashchange', () => { run(); window.scrollTo(0, 0); });
run();
if (!location.hash) input.focus();
