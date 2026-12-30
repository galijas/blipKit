import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { alphabets, characters, countCharacters, GROUPS, LOOK_ALIKES, phrase, PHRASE, PRESETS, randomBelow, rate, readNumber, strength } from './generate.js';
import { clean, load, save } from './settings.js';
import { WORDS } from './words.js';

// Hands out these numbers instead of random ones.
const fixed = (...numbers) => (array) => { assert.ok(numbers.length, 'asked for too many numbers'); array[0] = numbers.shift(); };

test('no modulo bias: numbers from the incomplete last round are drawn again', () => {
  // 2^32 = 10 * 429496729 + 6, so the last 6 values must be refused.
  assert.equal(randomBelow(10, fixed(4294967289)), 9);
  assert.equal(randomBelow(10, fixed(4294967290, 4294967295, 7)), 7);
  assert.equal(randomBelow(2, fixed(4294967295)), 1); // fits exactly: nothing refused
  assert.equal(randomBelow(1, fixed(123)), 0);
});

test('all values are about equally likely', () => {
  const n = 62;
  const draws = 124000;
  const seen = new Array(n).fill(0);
  for (let i = 0; i < draws; i += 1) seen[randomBelow(n)] += 1;
  const expected = draws / n;
  const chi2 = seen.reduce((sum, s) => sum + (s - expected) ** 2 / expected, 0);
  assert.ok(chi2 < 140, `chi-squared ${chi2}`); // by chance less than once in a million runs
});

test('presets', () => {
  const make = (name) => Array.from({ length: 300 }, () => characters(PRESETS[name]));
  for (const p of make('sip')) assert.match(p, /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)[a-zA-Z\d]{20}$/);
  for (const p of make('wifi')) {
    assert.match(p, /^[a-zA-Z\d]{16}$/);
    assert.ok(![...LOOK_ALIKES].some((c) => p.includes(c)), p);
  }
  for (const p of make('server')) {
    assert.equal(p.length, 24);
    for (const g of Object.values(GROUPS)) assert.ok([...g].some((c) => p.includes(c)), p);
  }
  for (const p of [...Object.values(PRESETS), PHRASE]) assert.ok(strength(p, WORDS.length) >= 75);
});

test('a password without every chosen kind is thrown away whole', () => {
  const options = { length: 2, groups: ['lower', 'digits'], clear: false };
  // aa is refused, then a0.
  assert.equal(characters(options, fixed(0, 0, 0, 26)), 'a0');
});

test('strength of random characters', () => {
  // Counted by trying every combination of a small case.
  const options = { mode: 'characters', length: 3, groups: ['digits', 'symbols'], clear: true };
  const [digits, symbols] = alphabets(options);
  const all = [...digits, ...symbols];
  let valid = 0;
  for (const a of all) for (const b of all) for (const c of all) {
    const p = [a, b, c];
    if (p.some((x) => digits.includes(x)) && p.some((x) => symbols.includes(x))) valid += 1;
  }
  assert.equal(countCharacters(options), BigInt(valid));
  assert.ok(Math.abs(strength(options) - Math.log2(valid)) < 1e-9);
  assert.ok(Math.abs(strength({ mode: 'characters', length: 10, groups: ['digits'], clear: false }) - 10 * Math.log2(10)) < 1e-9);
  assert.ok(Math.abs(strength({ mode: 'characters', length: 128, groups: ['lower'], clear: false }) - 128 * Math.log2(26)) < 1e-6);
});

test('word list and passphrases', () => {
  assert.equal(WORDS.length, 7776);
  assert.equal(new Set(WORDS).size, 7776);
  // With hyphens in between, no word can be mistaken for two others.
  for (const w of WORDS.filter((x) => x.includes('-'))) assert.ok(!w.split('-').every((part) => WORDS.includes(part)), w);
  const options = { mode: 'phrase', words: 3, separator: '-', capitals: false, digit: false };
  assert.equal(phrase(options, WORDS, fixed(0, 7775, 1)), 'abacus-zoom-abdomen');
  assert.equal(phrase({ ...options, separator: ' ', capitals: true, digit: true }, WORDS, fixed(0, 7775, 1, 1, 7)), 'Abacus Zoom7 Abdomen');
  assert.ok(Math.abs(strength(options, 7776) - 38.77) < 0.01);
  assert.ok(Math.abs(strength({ ...options, digit: true }, 7776) - (38.774 + Math.log2(30))) < 0.01);
  // The page says that six words fit into a Wi-Fi password (63 characters).
  assert.ok(6 * Math.max(...WORDS.map((w) => w.length)) + 5 + 1 <= 63);
  assert.ok(rate(38).weak && !rate(60).weak && rate(80).text === 'strong');
});

test('numbers in the form', () => {
  assert.equal(readNumber('20', 'length'), 20);
  for (const s of ['', '5', '129', '-8', '1e2', '12.5', 'x']) assert.equal(readNumber(s, 'length'), null, s);
  assert.equal(readNumber('1000', 'count'), 1000);
  assert.equal(readNumber('0', 'count'), null);
});

test('settings are remembered, and nothing else', () => {
  const store = {};
  globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  const settings = { preset: '', mode: 'phrase', separator: ' ', length: 30, words: 7, count: 5, lower: true, upper: false, digits: true, symbols: false, clear: true, capitals: true, digit: false };
  assert.deepEqual(load(), {});
  save({ ...settings, password: 'secret', list: ['secret'] });
  assert.deepEqual(load(), settings);
  assert.ok(!JSON.stringify(store).includes('secret'));
  // A password cannot get in through an allowed name either, and damaged data is ignored.
  assert.deepEqual(clean({ preset: 'secret', mode: 'secret', separator: 'secret', length: 'secret', words: 99, count: null, lower: 'secret' }), {});
  store['password-settings'] = '{broken';
  assert.deepEqual(load(), {});
  globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  save(settings);
  assert.deepEqual(load(), {});
});

test('the code has no way to leak or weaken passwords', () => {
  for (const file of ['generate.js', 'password.js']) {
    const code = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    for (const bad of ['Math.random', 'localStorage', 'sessionStorage', 'indexedDB', 'cookie', 'location', 'history', 'fetch', 'XMLHttpRequest', 'sendBeacon', 'console']) {
      assert.ok(!code.includes(bad), `${file} uses ${bad}`);
    }
  }
});
