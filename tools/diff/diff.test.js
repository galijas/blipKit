import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as d from './compare.js';

const NONE = {};
// Repeatable "random" numbers, so that a failure can be reproduced.
function dice(seed) {
  let x = seed;
  return (n) => { x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff; return (x >> 8) % n; };
}
const list = (roll, length, kinds) => Array.from({ length: roll(length + 1) }, () => roll(kinds));

// Length of the longest common part, worked out the slow and simple way.
function longestCommon(a, b) {
  const t = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) t[i][j] = a[i] === b[j] ? 1 + t[i + 1][j + 1] : Math.max(t[i + 1][j], t[i][j + 1]);
  return t[0][0];
}

test('finds the shortest list of changes', () => {
  const roll = dice(7);
  for (let n = 0; n < 4000; n += 1) {
    const kinds = 1 + roll(6);
    const a = list(roll, 14, kinds);
    const b = list(roll, 14, kinds);
    const { goneA, goneB } = d.changes(a, b);
    const keptA = a.filter((_, i) => !goneA[i]);
    assert.deepEqual(keptA, b.filter((_, i) => !goneB[i]), `${a} / ${b}`);
    assert.equal(keptA.length, longestCommon(a, b), `${a} / ${b}`);
  }
});

const sketch = (a, b, options = NONE) => d.compare(a, b, options).rows.map((r) => ({ same: '=', blank: '~', del: '-', add: '+', change: '*' })[r.kind]).join('');

test('lines and options', () => {
  assert.equal(sketch('a\nb\nc\n', 'a\nx\nc\n'), '=-+=');
  assert.equal(sketch('port 22\n', 'port 2222\n'), '*');
  assert.equal(sketch('', 'a\n'), '+');
  assert.equal(sketch('', ''), '');
  assert.equal(sketch('a  b\n', 'a b\n'), '*');
  assert.equal(sketch('a  b\n\tc\n', 'a b \nc\n', { whitespace: true }), '==');
  assert.equal(sketch('Listen\n', 'listen\n', { case: true }), '=');
  assert.equal(sketch('a\n\n\nb\nc\n', 'a\nb\nc\n\n'), '=--==+');
  assert.equal(sketch('a\n\n\nb\n', 'a\nb\n\n', { blank: true }), '=~~=~');
  // A changed line stands next to its new version, not next to the first one.
  assert.equal(sketch('user www\n', '# new comment here\nuser nginx\n'), '+*');
});

test('changed words', () => {
  const parts = (x, y, options = NONE) => d.wordRanges(x, y, options).map((r, i) => r.map(([f, t]) => [x, y][i].slice(f, t)));
  assert.deepEqual(parts('listen 80 default;', 'listen 443 default ssl;'), [['80'], ['443', ' ssl']]);
  assert.deepEqual(parts('größe = 1', 'größe = 2'), [['1'], ['2']]);
  assert.deepEqual(parts('a  b', 'a b', { whitespace: true }), [[], []]);
  assert.deepEqual(parts('User ROOT x', 'user root y', { case: true }), [['x'], ['y']]);
  assert.deepEqual(d.wordRanges('a '.repeat(2000), 'b', NONE), [[[0, 4000]], [[0, 1]]]);
});

test('unified view and hidden lines', () => {
  const { rows } = d.compare('a 1\nb 1\n', 'a 2\nb 2\n', NONE);
  assert.deepEqual(d.unified(rows).map((r) => r.kind), ['del', 'del', 'add', 'add']);
  const long = Array.from({ length: 30 }, (_, i) => `line ${i}`);
  const other = [...long];
  other[15] = 'something else';
  const r = d.compare(long.join('\n'), other.join('\n'), NONE).rows;
  assert.deepEqual(d.fold(r, true), [[0, 12, true], [12, 20, false], [20, 31, true]]);
  assert.deepEqual(d.fold(r, true, (x) => x.a === 5), [[0, 5, true], [5, 6, false], [6, 12, true], [12, 20, false], [20, 31, true]]);
  assert.deepEqual(d.fold(r, false), [[0, 31, false]]);
  assert.deepEqual(d.fold(d.compare('a\n', 'a\n', NONE).rows, true), [[0, 1, false]]);
});

// Applies a patch with the real "patch" command.
function applyPatch(text, patch) {
  const dir = mkdtempSync(join(tmpdir(), 'diff-test-'));
  const [file, out] = ['old', 'new'].map((f) => join(dir, f));
  writeFileSync(file, text);
  try {
    const r = spawnSync('patch', ['--fuzz=0', '--no-backup-if-mismatch', '-s', '-r', '-', '-o', out, file], { input: patch, encoding: 'utf8' });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}\n${patch}`);
    assert.doesNotMatch(r.stdout + r.stderr, /offset|fuzz/i);
    return readFileSync(out, 'utf8');
  } finally {
    for (const f of [file, out]) try { unlinkSync(f); } catch { /* not made */ }
    rmdirSync(dir);
  }
}
const hasPatch = spawnSync('patch', ['--version']).status === 0;

test('the patch turns the first text into the second', { skip: !hasPatch }, () => {
  const roll = dice(11);
  const words = ['listen 80', 'listen 443 ssl', '', '  root /srv', 'user www', '- dash', '+ plus', '@@ -1 +1 @@', '\\ odd', 'ü'];
  const text = (n) => { const l = Array.from({ length: roll(n) }, () => words[roll(words.length)]); return l.join('\n') + (l.length && roll(2) ? '\n' : ''); };
  for (let n = 0; n < 150; n += 1) {
    const a = text(40);
    // Mostly the same text with a few edits, as in real use.
    const lines = a.split('\n').flatMap((l) => (roll(8) ? [l] : roll(2) ? [] : [words[roll(words.length)], l]));
    const b = roll(5) ? lines.join('\n') : text(40);
    const { patch } = d.compare(a, b, NONE);
    if (a === b) assert.equal(patch, '');
    else assert.equal(applyPatch(a, patch), b, JSON.stringify([a, b]));
  }
});

test('with ignored differences, the patch still applies to the first text', { skip: !hasPatch }, () => {
  const a = 'User  WWW\n\nlisten 80\nroot /srv\n';
  const b = 'user www\nlisten 443\n\n\nroot  /srv\n';
  assert.equal(applyPatch(a, d.compare(a, b, { whitespace: true, case: true, blank: true }).patch), 'User  WWW\n\nlisten 443\nroot /srv\n');
  assert.equal(applyPatch('a', d.compare('a', 'A\nb', { case: true, whitespace: true }).patch), 'a\nb');
  const roll = dice(23);
  const words = ['a b', 'A  B', '', ' ', 'c', 'C', 'd e f'];
  for (let n = 0; n < 150; n += 1) {
    const text = () => { const l = Array.from({ length: roll(12) }, () => words[roll(words.length)]); return l.join('\n') + (l.length && roll(2) ? '\n' : ''); };
    const [x, y] = [text(), text()];
    const options = { whitespace: Boolean(roll(2)), case: Boolean(roll(2)), blank: Boolean(roll(2)) };
    const { patch } = d.compare(x, y, options);
    const result = patch ? applyPatch(x, patch) : x;
    const again = d.compare(result, y, options);
    assert.deepEqual([again.removed, again.added], [0, 0], JSON.stringify([x, y, options, result]));
  }
});

test('large and difficult texts stay fast', () => {
  const roll = dice(3);
  const big = Array.from({ length: d.MAX_LINES - 1 }, (_, i) => `option_${i} = ${roll(1000)}`);
  const edited = big.map((l) => (roll(20) ? l : `${l} # edited`));
  const other = big.map((_, i) => `completely ${i} different`);
  const time = (a, b, late) => { const t = performance.now(); const r = d.compare(a.join('\n'), b.join('\n'), NONE, late); return [performance.now() - t, r]; };
  assert.ok(time(big, edited)[0] < 4000);
  assert.ok(time(big, other)[0] < 4000);
  // The worst case: few different lines, all shuffled. The deadline ends it.
  const shuffled = () => Array.from({ length: d.MAX_LINES - 1 }, () => `x${roll(40)}`);
  const end = performance.now() + 500;
  const [ms, r] = time(shuffled(), shuffled(), () => performance.now() > end);
  assert.ok(ms < 3000, `${ms} ms`);
  assert.ok(r.cut);
  assert.equal(r.rows.filter((x) => x.a !== null).length, d.MAX_LINES - 1); // nothing is lost
});

test('size limits', () => {
  assert.equal(d.tooLarge('a\n'.repeat(d.MAX_LINES)), null);
  assert.match(d.tooLarge('a\n'.repeat(d.MAX_LINES + 1)), /20,001 lines/);
  assert.match(d.tooLarge('a'.repeat(d.MAX_CHARS + 1)), /1,000,001 characters/);
});

test('texts are never stored, sent or put in the link', () => {
  for (const file of ['compare.js', 'hidden.js', 'rows.js', 'worker.js', 'diff.js']) {
    const code = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    for (const bad of ['sessionStorage', 'indexedDB', 'cookie', 'location', 'history', 'fetch', 'XMLHttpRequest', 'sendBeacon', 'console', 'innerHTML', 'insertAdjacentHTML']) {
      assert.ok(!code.includes(bad), `${file} uses ${bad}`);
    }
    assert.equal(code.split('localStorage.setItem').length - 1, file === 'diff.js' ? 1 : 0);
  }
});
