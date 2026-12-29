import test from 'node:test';
import assert from 'node:assert/strict';
import { isAddress } from './address.js';
import { ageNote, expiryNote, explainStatus, formatDate, hashFor, isEmail, queryFromHash, readQuery } from './query.js';

test('complete addresses only', () => {
  for (const s of ['192.0.2.1', '0.0.0.0', '::', '::1', '2001:db8::1', '1:2:3:4:5:6:7:8', '::ffff:192.0.2.1', '2001:DB8::A']) assert.ok(isAddress(s), s);
  for (const s of ['192.0.2', '192.0.2.256', '192.0.2.01', '1.2.3.4.5', ':', ':::', '1::2::3', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '12345::', '::1.2.3', 'a.b.c.d', '']) assert.ok(!isAddress(s), s);
});

test('what people type or paste', () => {
  const is = (text, kind, q) => { const r = readQuery(text); assert.deepEqual([r.kind, r.q], [kind, q], text); };
  is(' 192.0.2.1 ', 'ip', '192.0.2.1');
  is('192.0.2.1:8080', 'ip', '192.0.2.1');
  is('192.0.2.0/24', 'ip', '192.0.2.0');
  is('2001:DB8::1', 'ip', '2001:db8::1');
  is('2001:db8::/32', 'ip', '2001:db8::');
  is('[2001:db8::1]:443', 'ip', '2001:db8::1');
  is('http://[2001:db8::1]:443/x', 'ip', '2001:db8::1');
  is('Example.COM', 'domain', 'example.com');
  is('example.com.', 'domain', 'example.com');
  is('https://www.example.com:8443/a/b?c=d@e#f', 'domain', 'www.example.com');
  is('user@example.com', 'domain', 'example.com');
  is('mailto:user@example.com', 'domain', 'example.com');
  is('_dmarc.example.com', 'domain', '_dmarc.example.com');
  is('münchen.de', 'domain', 'xn--mnchen-3ya.de');
  assert.equal(readQuery('münchen.de').shown, 'münchen.de');
});

test('mistakes are explained, not guessed at', () => {
  // A browser would read 1.2 as 1.0.0.2, and 0x7f.1 as 127.0.0.1.
  for (const s of ['', '  ', 'hello', '1.2', '999.1.1.1', '192.0.2.1.5', '0x7f.1', '1:2:3', 'a b.com', 'exa<mple.com', '..', 'example.123']) {
    assert.ok(readQuery(s).error, s);
  }
});

test('links keep the question after the #', () => {
  for (const s of ['example.com', '2001:db8::1', 'münchen.de']) assert.equal(queryFromHash(hashFor(s)), s);
  assert.equal(hashFor('2001:db8::1'), '#q=2001:db8::1');
  assert.equal(queryFromHash('#q=%'), '');
  assert.equal(queryFromHash(''), '');
});

test('dates and notes', () => {
  const now = Date.parse('2026-12-30T12:00:00Z');
  assert.equal(formatDate('2027-08-13T04:00:00Z'), '13/08/2027');
  assert.equal(formatDate('soon'), null);
  assert.equal(formatDate(undefined), null);
  assert.equal(expiryNote('2027-08-13T04:00:00Z', now), null);
  assert.deepEqual(expiryNote('2027-02-10T12:00:00Z', now), { text: 'in 42 days', warn: false });
  assert.deepEqual(expiryNote('2026-12-31T13:00:00Z', now), { text: 'in 1 day', warn: true });
  assert.deepEqual(expiryNote('2026-12-01T00:00:00Z', now), { text: 'already passed', warn: true });
  assert.equal(expiryNote('x', now), null);
  assert.equal(ageNote('1995-08-14T04:00:00Z', now), '31 years ago');
  assert.equal(ageNote('2026-12-28T04:00:00Z', now), '2 days ago');
  assert.equal(ageNote(undefined, now), null);
});

test('only plain email addresses become links', () => {
  assert.ok(isEmail('abuse@example.com'));
  for (const s of ['abuse', 'a@b?subject=x', 'a b@c', undefined]) assert.ok(!isEmail(s));
  assert.ok(explainStatus('Client Transfer Prohibited'));
  assert.equal(explainStatus('something new'), null);
});
