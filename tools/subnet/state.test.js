import test from 'node:test';
import assert from 'node:assert/strict';
import { stateUrl, readHash } from './state.js';

const state = { q: '192.0.2.0/24\n2001:db8::/48', mode: 'hosts', prefix: 27, hosts: 'R&D #1 = 50%\nCafé 12', p31: true };
const empty = { q: '', mode: 'equal', prefix: null, hosts: '', p31: false };

test('everything typed stays after the #, which is never sent to the server', () => {
  for (const tab of ['calculate', 'split', 'ranges']) {
    const url = new URL(stateUrl(tab, state), 'https://example.com');
    assert.equal(url.pathname + url.search, `/subnet/${tab}`);
    assert.match(url.hash, /192\.0\.2\.0\/24/);
  }
});

test('a shared link gives back the same input', () => {
  assert.deepEqual(readHash(new URL(stateUrl('split', state), 'https://example.com').hash), state);
  assert.deepEqual(readHash(''), empty);
});

test('no # without input, and none for input too long for a link', () => {
  assert.equal(stateUrl('split', empty), '/subnet/split');
  assert.equal(stateUrl('ranges', { ...empty, q: '192.0.2.1\n'.repeat(2000) }), '/subnet/ranges');
});
