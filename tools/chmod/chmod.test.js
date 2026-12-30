import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as m from './mode.js';

const PAIRS = { 755: 'rwxr-xr-x', 4755: 'rwsr-xr-x', 1777: 'rwxrwxrwt', 4644: 'rwSr--r--', '000': '---------', 2750: 'rwxr-s---', 2640: 'rw-r-S---', 1666: 'rw-rw-rwT', 7777: 'rwsrwsrwt', '007': '------rwx' };

test('octal and symbolic', () => {
  for (const [octal, symbolic] of Object.entries(PAIRS)) {
    assert.equal(m.toSymbolic(m.parseOctal(octal)), symbolic, octal);
    assert.equal(m.toOctal(m.parseSymbolic(symbolic)), octal, symbolic);
  }
});

test('every mode survives a round trip', () => {
  for (let mode = 0; mode <= 0o7777; mode += 1) {
    assert.equal(m.parseSymbolic(m.toSymbolic(mode)), mode);
    assert.equal(m.parseOctal(m.toOctal(mode)), mode);
  }
});

test('ways to write a mode', () => {
  assert.equal(m.parseOctal(' 0755 '), 0o755);
  assert.equal(m.parseOctal('00755'), 0o755);
  assert.equal(m.parseSymbolic('drwxr-xr-x'), 0o755);
  assert.equal(m.parseSymbolic('-rw-r--r--.'), 0o644);
  for (const s of ['', '75', '758', '77777', 'abc', '-755', '1e3']) assert.throws(() => m.parseOctal(s), /Octal/, s);
  for (const s of ['', 'rwx', 'rwxrwxrws', 'rwtr-xr-x', 'xwrr-xr-x', 'rwxr-xr-xx']) assert.throws(() => m.parseSymbolic(s), /Symbolic/, s);
});

test('the commands do the same as the real chmod', { skip: process.platform !== 'linux' }, () => {
  // Works only on an empty file and folder made here.
  const base = mkdtempSync(join(tmpdir(), 'chmod-test-'));
  const file = join(base, 'file');
  const folder = join(base, 'folder');
  writeFileSync(file, '');
  mkdirSync(folder);
  const real = (path) => statSync(path).mode & 0o7777;
  try {
    for (const mode of [0o755, 0o4755, 0o644, 0o4644, 0o2750, 0o1777, 0o7777, 0, 0o6711, 0o640, 0o604]) {
      for (const text of [m.toOctal(mode), m.toLetters(mode)]) {
        chmodSync(file, mode ? 0 : 0o777);
        execFileSync('chmod', [text, file]);
        assert.equal(real(file), mode, text);
      }
    }
    // The hint about folders: digits keep setgid, letters remove it.
    execFileSync('chmod', ['2755', folder]);
    execFileSync('chmod', ['755', folder]);
    assert.equal(real(folder), 0o2755);
    for (const mode of [0o755, 0o2755, 0o4755, 0o1777, 0]) {
      execFileSync('chmod', ['6755', folder]);
      execFileSync('chmod', [m.toLetters(mode, true), folder]);
      assert.equal(real(folder), mode);
    }
  } finally {
    unlinkSync(file);
    rmdirSync(folder);
    rmdirSync(base);
  }
});

test('names are quoted for the shell', () => {
  for (const [name, quoted] of [
    ['/etc/app.conf', '/etc/app.conf'], ['-x', './-x'], ['my file', "'my file'"], ["it's", "'it'\\''s'"],
    ['$HOME', "'$HOME'"], ['a;b', "'a;b'"], ['`a`', "'`a`'"], ['*', "'*'"], ['a"b', "'a\"b'"], ['~', "'~'"], ['ü', "'ü'"], ['a\nb', "'a\nb'"],
  ]) assert.equal(m.quote(name), quoted);
});

test('world-writable modes are called out', () => {
  const levels = (mode, folder) => m.warnings(mode, folder).map((w) => w.level);
  for (const mode of [0o777, 0o666, 0o646, 0o4777]) assert.ok(levels(mode, false).includes('bad'), mode.toString(8));
  assert.match(m.warnings(0o777, false).map((w) => w.text).join(), /World-writable.*777 is almost never/);
  assert.ok(levels(0o777, true).includes('bad'));
  assert.deepEqual(levels(0o1777, true), ['note']);
  assert.deepEqual(levels(0o1777, false), ['bad', 'bad']); // sticky does not help files
  for (const mode of [0o755, 0o644, 0o600, 0o775]) assert.deepEqual(levels(mode, false), [], mode.toString(8));
  assert.deepEqual(levels(0o4755, false), ['note']);
  assert.deepEqual(levels(0o4775, false), ['bad']);
  assert.deepEqual(levels(0o4644, false), []); // setuid without execute does nothing
});

test('explanations', () => {
  const say = (mode, folder) => m.explain(mode, folder).map((x) => x.text);
  assert.deepEqual(say(0o754, false), ['can read it, change it and run it as a program', 'can read it and run it as a program', 'can read it']);
  assert.deepEqual(say(0o740, true), ['can list what is inside, open things in it by name and add, rename and delete things in it', 'can see the names inside, but not open anything', 'has no access']);
  assert.match(say(0o020, true)[1], /nothing without execute/);
  assert.match(m.specials(0o4644, false)[0][1], /no effect.*capital S/);
  assert.match(m.specials(0o2775, true)[0][1], /its group/);
});
