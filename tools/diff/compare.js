// Compares two texts. No page code, so it can be tested and run in a worker.

export const MAX_CHARS = 1_000_000;
export const MAX_LINES = 20_000;
const CONTEXT = 3; // unchanged lines shown around a change
const MAX_TOKENS = 2000; // longer lines are marked as a whole

// The text as lines, and whether the last one ends with a line break.
export function splitLines(text) {
  if (text === '') return { lines: [], ended: true };
  const ended = text.endsWith('\n');
  return { lines: (ended ? text.slice(0, -1) : text).split('\n'), ended };
}

export function tooLarge(text) {
  if (text.length > MAX_CHARS) return `has ${text.length.toLocaleString('en')} characters`;
  let lines = 1;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lines += 1;
  if (text.endsWith('\n')) lines -= 1;
  return lines > MAX_LINES ? `has ${lines.toLocaleString('en')} lines` : null;
}

// ---- Finding the shortest list of changes ----

// Myers' algorithm in its linear-space form: look for the middle of the
// shortest path from both ends at once, then do the same for both halves.
// a and b hold numbers. Returns which items of each are changed. After the
// deadline, what is left counts as changed: still correct, but not shortest.
export function changes(a, b, late = () => false) {
  const goneA = new Uint8Array(a.length);
  const goneB = new Uint8Array(b.length);
  // Items that the other side does not have at all are changed for sure.
  // Leaving them out makes very different texts fast to compare.
  const inA = new Set(a);
  const inB = new Set(b);
  const keepA = [];
  const keepB = [];
  a.forEach((x, i) => { if (inB.has(x)) keepA.push(i); else goneA[i] = 1; });
  b.forEach((x, i) => { if (inA.has(x)) keepB.push(i); else goneB[i] = 1; });
  const e = Int32Array.from(keepA, (i) => a[i]);
  const f = Int32Array.from(keepB, (i) => b[i]);
  const markA = (from, to) => { for (let i = from; i < to; i += 1) goneA[keepA[i]] = 1; };
  const markB = (from, to) => { for (let i = from; i < to; i += 1) goneB[keepB[i]] = 1; };

  let cut = false;
  const boxes = [[0, e.length, 0, f.length]];
  while (boxes.length) {
    let [a0, a1, b0, b1] = boxes.pop();
    while (a0 < a1 && b0 < b1 && e[a0] === f[b0]) { a0 += 1; b0 += 1; }
    while (a0 < a1 && b0 < b1 && e[a1 - 1] === f[b1 - 1]) { a1 -= 1; b1 -= 1; }
    if (a0 === a1 || b0 === b1) { markA(a0, a1); markB(b0, b1); continue; }
    const mid = middle(e, a0, a1, f, b0, b1, late);
    if (!mid) { cut = true; markA(a0, a1); markB(b0, b1); continue; }
    const [x, y, u, v] = mid;
    boxes.push([a0 + u, a1, b0 + v, b1], [a0, a0 + x, b0, b0 + y]);
  }
  return { goneA, goneB, cut };
}

// The run of equal items in the middle of the shortest path, as start and end
// inside the box, or null when time is up.
function middle(e, a0, a1, f, b0, b1, late) {
  const N = a1 - a0;
  const M = b1 - b0;
  const L = N + M;
  const Z = 2 * Math.min(N, M) + 2;
  const at = (k) => ((k % Z) + Z) % Z;
  const w = N - M;
  const forward = new Int32Array(Z);
  const backward = new Int32Array(Z);
  for (let h = 0; h <= Math.ceil(L / 2); h += 1) {
    if (h % 64 === 63 && late()) return null;
    for (const o of [1, 0]) { // 1: from the start, 0: from the end
      const c = o ? forward : backward;
      const d = o ? backward : forward;
      for (let k = -(h - 2 * Math.max(0, h - M)); k <= h - 2 * Math.max(0, h - N); k += 2) {
        const before = c[at(k - 1)];
        const after = c[at(k + 1)];
        let x = k === -h || (k !== h && before < after) ? after : before + 1;
        let y = x - k;
        const s = x;
        const t = y;
        if (o) while (x < N && y < M && e[a0 + x] === f[b0 + y]) { x += 1; y += 1; }
        else while (x < N && y < M && e[a1 - 1 - x] === f[b1 - 1 - y]) { x += 1; y += 1; }
        c[at(k)] = x;
        const z = w - k;
        if (L % 2 === o && z >= -(h - o) && z <= h - o && x + d[at(z)] >= N) {
          return o ? [s, t, x, y] : [N - x, M - y, N - s, M - t];
        }
      }
    }
  }
  return null;
}

// Gives equal keys equal numbers.
function numbers(...lists) {
  const ids = new Map();
  return lists.map((list) => list.map((key) => {
    if (!ids.has(key)) ids.set(key, ids.size);
    return ids.get(key);
  }));
}

// ---- Lines ----

// What has to be equal for two lines to count as equal.
export function keyOf(line, options) {
  let key = options.whitespace ? line.replace(/\s+/g, '') : line;
  if (options.case) key = key.toLowerCase();
  return key;
}

const isBlank = (line) => line.trim() === '';

// Steps through both texts. Each step has a line number (from 0) in a, in b or
// in both: 'same', 'del', 'add', or 'blank' for a blank line that is ignored.
function lineSteps(A, B, options, late) {
  const wanted = (lines) => lines.map((_, i) => i).filter((i) => !options.blank || !isBlank(lines[i]));
  const ia = wanted(A);
  const ib = wanted(B);
  const [na, nb] = numbers(ia.map((i) => keyOf(A[i], options)), ib.map((i) => keyOf(B[i], options)));
  const { goneA, goneB, cut } = changes(na, nb, late);

  const steps = [];
  let a = 0;
  let b = 0;
  const blanks = (toA, toB) => {
    while (a < toA || b < toB) steps.push({ kind: 'blank', a: a < toA ? a++ : null, b: b < toB ? b++ : null });
  };
  let i = 0;
  let j = 0;
  while (i < ia.length || j < ib.length) {
    if (i < ia.length && goneA[i]) { blanks(ia[i], b); steps.push({ kind: 'del', a, b: null }); a += 1; i += 1; }
    else if (j < ib.length && goneB[j]) { blanks(a, ib[j]); steps.push({ kind: 'add', a: null, b }); b += 1; j += 1; }
    else { blanks(ia[i], ib[j]); steps.push({ kind: 'same', a, b }); a += 1; b += 1; i += 1; j += 1; }
  }
  blanks(A.length, B.length);
  return { steps, cut };
}

// ---- Words ----

const tokens = (line) => line.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];

// Which parts of two lines differ, as [from, to] positions in each.
export function wordRanges(x, y, options, late) {
  const tx = tokens(x);
  const ty = tokens(y);
  if (tx.length > MAX_TOKENS || ty.length > MAX_TOKENS) return [[[0, x.length]], [[0, y.length]]];
  const key = (t) => (isBlank(t) ? (options.whitespace ? ' ' : t) : keyOf(t, options));
  const [nx, ny] = numbers(tx.map(key), ty.map(key));
  const { goneA, goneB } = changes(nx, ny, late);
  const ranges = (list, gone) => {
    const out = [];
    let at = 0;
    list.forEach((t, i) => {
      if (gone[i] && !(options.whitespace && isBlank(t))) {
        if (out.length && out.at(-1)[1] === at) out.at(-1)[1] += t.length;
        else out.push([at, at + t.length]);
      }
      at += t.length;
    });
    return out;
  };
  return [ranges(tx, goneA), ranges(ty, goneB)];
}

// How much two lines have in common, from 0 to 1.
function likeness(x, y) {
  const left = new Map();
  for (const t of x) left.set(t, (left.get(t) ?? 0) + 1);
  let common = 0;
  let total = 0;
  for (const t of x) total += t.length;
  for (const t of y) {
    total += t.length;
    if (left.get(t) > 0) { left.set(t, left.get(t) - 1); common += t.length; }
  }
  return total ? (2 * common) / total : 0;
}

// Finds which removed line became which added line, keeping their order, so
// that they stand next to each other. Returns pairs of positions.
function pairUp(dels, adds, options) {
  const n = dels.length;
  const m = adds.length;
  if (n * m > 2500) return dels.slice(0, m).map((_, i) => [i, i]);
  const words = (line) => tokens(keyOf(line, { case: options.case })).filter((t) => !isBlank(t));
  const x = dels.map(words);
  const y = adds.map(words);
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const like = x.map((l) => y.map((r) => { const s = likeness(l, r); return s >= 0.4 ? s : 0; }));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], like[i][j] ? like[i][j] + best[i + 1][j + 1] : 0);
    }
  }
  const pairs = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    if (like[i][j] && best[i][j] === like[i][j] + best[i + 1][j + 1]) { pairs.push([i, j]); i += 1; j += 1; }
    else if (best[i][j] === best[i + 1][j]) i += 1;
    else j += 1;
  }
  return pairs;
}

// ---- Result ----

// Returns rows for the page: { kind, a, b, ra, rb } with line numbers from 0
// (or null) and the changed parts of each line. 'change' has both lines.
export function compare(textA, textB, options, late = () => false) {
  const A = splitLines(textA);
  const B = splitLines(textB);
  const { steps, cut } = lineSteps(A.lines, B.lines, options, late);
  const rows = [];
  let removed = 0;
  let added = 0;
  for (let i = 0; i < steps.length;) {
    if (steps[i].kind === 'same' || steps[i].kind === 'blank') { rows.push(steps[i]); i += 1; continue; }
    const block = [];
    while (i < steps.length && (steps[i].kind === 'del' || steps[i].kind === 'add')) { block.push(steps[i]); i += 1; }
    const dels = block.filter((s) => s.kind === 'del');
    const adds = block.filter((s) => s.kind === 'add');
    removed += dels.length;
    added += adds.length;
    let d = 0;
    let p = 0;
    for (const [x, y] of late() ? [] : pairUp(dels.map((s) => A.lines[s.a]), adds.map((s) => B.lines[s.b]), options)) {
      while (d < x) rows.push(dels[d++]);
      while (p < y) rows.push(adds[p++]);
      const [ra, rb] = wordRanges(A.lines[dels[x].a], B.lines[adds[y].b], options, late);
      rows.push({ kind: 'change', a: dels[x].a, b: adds[y].b, ra, rb });
      d += 1;
      p += 1;
    }
    while (d < dels.length) rows.push(dels[d++]);
    while (p < adds.length) rows.push(adds[p++]);
  }
  return { rows, removed, added, cut, patch: makePatch(A, B, steps, options), endDiffers: A.lines.length > 0 && B.lines.length > 0 && A.ended !== B.ended };
}

// In the unified view, removed lines come before the added ones of a block.
export function unified(rows) {
  const out = [];
  let adds = [];
  const flush = () => { out.push(...adds); adds = []; };
  for (const r of rows) {
    if (r.kind === 'change') {
      out.push({ kind: 'del', a: r.a, b: null, ra: r.ra });
      adds.push({ kind: 'add', a: null, b: r.b, rb: r.rb });
    } else if (r.kind === 'del') out.push(r);
    else if (r.kind === 'add') adds.push(r);
    else { flush(); out.push(r); }
  }
  flush();
  return out;
}

// Splits rows into stretches to show and stretches to hide: [from, to, hidden].
// keep tells which unchanged rows are shown anyway.
export function fold(rows, hide, keep = () => false) {
  if (!hide) return rows.length ? [[0, rows.length, false]] : [];
  const show = new Uint8Array(rows.length);
  rows.forEach((r, i) => {
    if (r.kind === 'same' || r.kind === 'blank') { if (keep(r)) show[i] = 1; return; }
    for (let k = Math.max(0, i - CONTEXT); k <= Math.min(rows.length - 1, i + CONTEXT); k += 1) show[k] = 1;
  });
  const out = [];
  for (let i = 0; i < rows.length;) {
    let j = i;
    while (j < rows.length && show[j] === show[i]) j += 1;
    out.push([i, j, !show[i] && j - i > 1]); // hiding a single line saves nothing
    i = j;
  }
  return out;
}

// ---- Patch ----

// A patch for the first text in the format of "diff -u". Lines that only
// differ in something ignored keep the version of the first text, so the patch
// always applies to it.
function makePatch(A, B, steps, options) {
  const lines = []; // [sign, text, ends with a line break]
  const endA = A.lines.length - 1;
  const endB = B.lines.length - 1;
  for (const s of steps) {
    if (s.kind === 'del') lines.push(['-', A.lines[s.a], s.a < endA || A.ended]);
    else if (s.kind === 'add') lines.push(['+', B.lines[s.b], s.b < endB || B.ended]);
    else if (s.a !== null) {
      const ea = s.a < endA || A.ended;
      const eb = s.b === null || s.b < endB || B.ended;
      // The same text, but only one of them ends with a line break.
      if (s.kind === 'same' && ea !== eb && !options.whitespace) lines.push(['-', A.lines[s.a], ea], ['+', B.lines[s.b], eb]);
      else lines.push([' ', A.lines[s.a], ea]);
    }
  }
  // Only the very last line may lack a line break. If ignored lines are kept or
  // others are added behind it, it gets one.
  const last = lines.findLastIndex((l) => l[0] !== '-');
  for (let i = last - 1; i >= 0; i -= 1) {
    const [sign, text, ended] = lines[i];
    if (ended || sign === '-') continue;
    if (sign === '+') lines[i][2] = true;
    else lines.splice(i, 1, ['-', text, false], ['+', text, true]);
  }

  let out = '';
  let lineA = 0;
  let lineB = 0;
  let i = 0;
  const step = (l) => { if (l[0] !== '+') lineA += 1; if (l[0] !== '-') lineB += 1; };
  while (i < lines.length) {
    if (lines[i][0] === ' ') { step(lines[i]); i += 1; continue; }
    const from = Math.max(0, i - CONTEXT);
    let to = i;
    for (let quiet = 0, j = i; j < lines.length && quiet <= 2 * CONTEXT; j += 1) {
      if (lines[j][0] === ' ') quiet += 1; else { quiet = 0; to = j + 1; }
    }
    to = Math.min(lines.length, to + CONTEXT);
    const startA = lineA - (i - from);
    const startB = lineB - (i - from);
    const hunk = lines.slice(from, to);
    const countA = hunk.filter((l) => l[0] !== '+').length;
    const countB = hunk.filter((l) => l[0] !== '-').length;
    // An empty side names the line before it.
    out += `@@ -${startA + (countA ? 1 : 0)},${countA} +${startB + (countB ? 1 : 0)},${countB} @@\n`;
    for (const [sign, text, ended] of hunk) out += `${sign}${text}\n${ended ? '' : '\\ No newline at end of file\n'}`;
    for (; i < to; i += 1) step(lines[i]);
  }
  return out && `--- original\n+++ changed\n${out}`;
}
