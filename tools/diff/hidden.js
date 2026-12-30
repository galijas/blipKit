// Finds characters that cannot be seen or that change the direction of the
// text. With them, two different lines can look exactly the same, or a line can
// look like something it is not ("Trojan Source").

// Control and format characters (which include all direction characters), line
// separators, broken halves of characters, everything Unicode says may be
// ignored when shown, spaces other than the normal one, and the empty Braille
// pattern. Tab is an ordinary character in config files.
const HIDDEN = String.raw`(?![ \t\n])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Zs}\p{Default_Ignorable_Code_Point}\u2800]`;

const NAMES = {
  0x0d: 'carriage return (Windows line ending)', 0xa0: 'no-break space', 0xad: 'soft hyphen', 0x061c: 'Arabic letter mark',
  0x200b: 'zero-width space', 0x200c: 'zero-width non-joiner', 0x200d: 'zero-width joiner', 0x200e: 'left-to-right mark', 0x200f: 'right-to-left mark',
  0x202a: 'left-to-right embedding', 0x202b: 'right-to-left embedding', 0x202c: 'end of direction change', 0x202d: 'left-to-right override', 0x202e: 'right-to-left override',
  0x202f: 'narrow no-break space', 0x2060: 'word joiner', 0x2066: 'left-to-right isolate', 0x2067: 'right-to-left isolate', 0x2068: 'first strong isolate', 0x2069: 'end of isolate',
  0xfe0f: 'emoji style', 0xfeff: 'byte order mark',
};
const MOST = 100; // marks per line, so that a line full of them stays fast

export const countHidden = (text) => {
  let n = 0;
  for (const _ of text.matchAll(new RegExp(HIDDEN, 'gu'))) n += 1;
  return n;
};

// Cuts a line into pieces: { text, changed } for normal text, and { code, name,
// times, changed } for hidden characters. ranges are the changed parts.
export function pieces(line, ranges = []) {
  const out = [];
  let marks = 0;
  const add = (part, changed) => {
    let at = 0;
    const normal = (to) => { if (to > at) out.push({ text: part.slice(at, to), changed }); };
    // The same character many times in a row becomes one mark.
    for (const m of part.matchAll(new RegExp(`(${HIDDEN})\\1*`, 'gu'))) {
      normal(m.index);
      at = m.index + m[0].length;
      marks += 1;
      const code = m[1].codePointAt(0);
      const times = m[0].length / m[1].length;
      // Beyond the limit they are still visible, only without their number.
      if (marks > MOST) out.push({ text: '\ufffd', changed });
      else out.push({ code: `U+${code.toString(16).toUpperCase().padStart(4, '0')}`, name: NAMES[code] ?? 'invisible character', times, changed });
    }
    normal(part.length);
  };
  let at = 0;
  for (const [from, to] of ranges) {
    add(line.slice(at, from), false);
    add(line.slice(from, to), true);
    at = to;
  }
  add(line.slice(at), false);
  // Joins neighbours, so that the page needs fewer elements.
  const joined = [];
  for (const p of out) {
    const last = joined.at(-1);
    if (last && last.changed === p.changed && last.text !== undefined && p.text !== undefined) last.text += p.text;
    else joined.push(p);
  }
  return joined;
}
