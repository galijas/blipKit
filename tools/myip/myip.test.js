import test from 'node:test';
import assert from 'node:assert/strict';
import { addressRows, checkAnswer } from './address.js';

const V4 = '203.0.113.5';
const V6 = '2001:db8::5';

test('answers must be an address of the right kind', () => {
  assert.equal(checkAnswer(V4 + '\n', 4), V4);
  assert.equal(checkAnswer(V6 + '\n', 6), V6);
  for (const [text, version] of [[V4, 6], [V6, 4], ['<html>', 4], ['<html>', 6], ['', 4], ['', 6], ['error: x', 6]]) {
    assert.equal(checkAnswer(text, version), null, text);
  }
});

test('which addresses are shown', () => {
  // Both hosts set up.
  assert.deepEqual(addressRows(V6, { 4: V4, 6: V6 }), [{ version: 4, ip: V4 }, { version: 6, ip: V6 }]);
  assert.deepEqual(addressRows(V4, { 4: V4, 6: null }), [{ version: 4, ip: V4 }, { version: 6, ip: null }]);
  // A host that fails does not hide the address already known.
  assert.deepEqual(addressRows(V4, { 4: null, 6: V6 }), [{ version: 4, ip: V4 }, { version: 6, ip: V6 }]);
  // No hosts: only the address of this connection.
  assert.deepEqual(addressRows(V6, {}), [{ version: 6, ip: V6 }]);
});
