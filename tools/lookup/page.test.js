// Runs the page code against a small stand-in for the browser's document.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve: (name, context, next) => next(name.startsWith('/web/') ? new URL(`../..${name}`, import.meta.url).href : name, context),
});

class Node {
  constructor(tag) { this.tag = tag; this.children = []; this.attributes = {}; this.listeners = {}; this.value = ''; this.classList = { add() {} }; }
  get textContent() { return this.children.map((c) => c.textContent ?? String(c)).join(''); }
  set textContent(text) { this.children = text ? [text] : []; }
  append(...nodes) { for (const n of nodes) { if (n instanceof Node) n.parent = this; this.children.push(n); } }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  remove() { this.parent.children = this.parent.children.filter((c) => c !== this); }
  setAttribute(k, v) { this.attributes[k] = v; }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(type, f) { this.listeners[type] = f; }
  querySelectorAll() { return []; }
  focus() {}
}

const ids = Object.fromEntries(['form', 'query', 'result', 'problem'].map((id) => [id, new Node(id)]));
const { form, query, result, problem } = ids;
const page = new Node('window');
page.scrollTo = () => {};
let hash = '';
Object.assign(globalThis, {
  window: page,
  document: { title: 'Lookup', getElementById: (id) => ids[id], createElement: (tag) => new Node(tag) },
  location: { pathname: '/lookup', get hash() { return hash; }, set hash(h) { hash = h; page.listeners.hashchange(); } },
  history: { pushState: (_state, _title, url) => { hash = url.includes('#') ? url.slice(url.indexOf('#')) : ''; } },
});

let answers = {};
let wait = Promise.resolve();
globalThis.fetch = async (url) => {
  const answer = answers[url.split('/').at(-1)];
  await wait;
  return { ok: true, status: 200, json: async () => answer };
};
const settle = () => new Promise((done) => { setTimeout(done, 5); });
const submit = async (text) => { query.value = text; form.listeners.submit({ preventDefault() {} }); await settle(); };

const REGISTRATION = { found: true, supported: true, domain: 'example.com', registrar: 'Example Registrar' };
const dns = (...records) => ({ exists: true, zone: 'example.com', failed: [], records });
const A = { type: 'A', value: '198.51.100.1', ttl: 60, host: '198.51.100.1' };

await import('./lookup.js');

test('an invalid question clears the old results', async () => {
  answers = { dns: dns(A), registration: REGISTRATION };
  await submit('example.com');
  assert.match(result.textContent, /198\.51\.100\.1.*Example Registrar/s);
  assert.equal(hash, '#q=example.com');
  for (const bad of ['999.1.1.1', 'hello', '']) {
    await submit('example.com');
    assert.notEqual(result.children.length, 0);
    await submit(bad);
    assert.equal(result.children.length, 0, bad);
    assert.notEqual(problem.textContent, '', bad);
    assert.equal(query.value, bad, 'the typed text stays');
    assert.equal(hash, '', 'the link no longer names the old question');
    assert.equal(document.title, 'Lookup');
  }
  await submit('example.com');
  assert.equal(problem.textContent, '');
});

test('answers that arrive after an invalid question are ignored', async () => {
  let release;
  wait = new Promise((done) => { release = done; });
  await submit('example.com');
  await submit('999.1.1.1');
  release();
  await settle();
  assert.equal(result.children.length, 0);
  wait = Promise.resolve();
});

test('an invalid question in a link', async () => {
  location.hash = '#q=1.2';
  await settle();
  assert.equal(result.children.length, 0);
  assert.match(problem.textContent, /four numbers/);
});

test('services are shown for names that start with an underscore', async () => {
  const srv = { type: 'SRV', value: '10 60 5061 sip.example.com', ttl: 60, host: 'sip.example.com' };
  answers = { dns: dns(srv), registration: REGISTRATION };
  await submit('_sip._tcp.example.com');
  assert.match(result.textContent, /Service \(SRV\)sip\.example\.com:5061 \(priority 10, weight 60\)/);
  assert.doesNotMatch(result.textContent, /Mail servers|Addresses/);
  answers.dns = dns({ type: 'SRV', value: '0 0 0 . (service not offered)', ttl: 60 });
  await submit('_sip._udp.example.com');
  assert.match(result.textContent, /this service is not offered/);
  answers.dns = { ...dns(), exists: false };
  await submit('_no._tcp.example.com');
  assert.match(result.textContent, /does not exist in DNS/);
  answers.dns = dns(A);
  await submit('example.com');
  assert.doesNotMatch(result.textContent, /Service \(SRV\)/);
});

test('an i button explains that addresses can be looked up', async () => {
  const find = (node, cls) => (node.attributes?.class === cls ? [node] : (node.children ?? []).flatMap((c) => find(c, cls)));
  answers.dns = dns(A, { ...A, value: '198.51.100.2', host: '198.51.100.2' });
  await submit('example.com');
  const buttons = find(result, 'info');
  assert.equal(buttons.length, 1);
  assert.doesNotMatch(result.textContent, /Click an IP address/);
  buttons[0].listeners.click();
  assert.match(result.textContent, /Click an IP address to look up its location/);
  answers.dns = dns();
  await submit('example.org');
  assert.equal(find(result, 'info').length, 0);
});
