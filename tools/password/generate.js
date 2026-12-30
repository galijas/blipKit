// Makes passwords and works out their strength. No page code, so it can be
// tested. Everything random comes from crypto.getRandomValues().

export const GROUPS = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  // No quotes, spaces, $, #, %, &, /, :, @ or backslashes: those have a meaning
  // in shells, config files or web addresses.
  symbols: '!*+-.=?^_~',
};
export const LOOK_ALIKES = '0Oo1lI';

// Presets for random characters, and what a passphrase starts with.
export const PRESETS = {
  sip: { mode: 'characters', length: 20, groups: ['lower', 'upper', 'digits'], clear: false },
  wifi: { mode: 'characters', length: 16, groups: ['lower', 'upper', 'digits'], clear: true },
  server: { mode: 'characters', length: 24, groups: ['lower', 'upper', 'digits', 'symbols'], clear: false },
};
export const PHRASE = { mode: 'phrase', words: 6, separator: '-', capitals: false, digit: false };

const secureRandom = (array) => crypto.getRandomValues(array);

// A whole number from 0 to n - 1, all equally likely. Taking the remainder of
// a random number would favour small results, so numbers from the incomplete
// last round are thrown away and drawn again.
export function randomBelow(n, random = secureRandom) {
  const limit = 2 ** 32 - (2 ** 32 % n);
  const draw = new Uint32Array(1);
  do random(draw); while (draw[0] >= limit);
  return draw[0] % n;
}

export function alphabets({ groups, clear }) {
  return groups.map((g) => [...GROUPS[g]].filter((c) => !clear || !LOOK_ALIKES.includes(c)));
}

// Every chosen kind of character appears at least once, because many systems
// insist on it. Passwords without one are thrown away whole: putting the
// missing character in afterwards would make some passwords more likely.
export function characters(options, random) {
  const sets = alphabets(options);
  const all = sets.flat();
  for (;;) {
    const out = Array.from({ length: options.length }, () => all[randomBelow(all.length, random)]);
    if (sets.every((set) => out.some((c) => set.includes(c)))) return out.join('');
  }
}

export function phrase({ words, separator, capitals, digit }, list, random) {
  const out = Array.from({ length: words }, () => list[randomBelow(list.length, random)]);
  if (capitals) out.forEach((w, i) => { out[i] = w[0].toUpperCase() + w.slice(1); });
  if (digit) out[randomBelow(words, random)] += randomBelow(10, random);
  return out.join(separator);
}

function log2(big) {
  const bits = big.toString(2).length;
  const shift = Math.max(0, bits - 53);
  return Math.log2(Number(big >> BigInt(shift))) + shift;
}

// How many different passwords these options can give. Those that miss a kind
// of character are subtracted (inclusion-exclusion).
export function countCharacters(options) {
  const sizes = alphabets(options).map((s) => s.length);
  const total = sizes.reduce((a, b) => a + b, 0);
  let count = 0n;
  for (let mask = 0; mask < 2 ** sizes.length; mask += 1) {
    const missing = sizes.filter((_, i) => mask & (1 << i));
    const left = BigInt(total - missing.reduce((a, b) => a + b, 0)) ** BigInt(options.length);
    count += missing.length % 2 ? -left : left;
  }
  return count;
}

// Strength in bits: each bit doubles the number of guesses needed.
export function strength(options, listSize) {
  if (options.mode === 'characters') return log2(countCharacters(options));
  return options.words * Math.log2(listSize) + (options.digit ? Math.log2(10 * options.words) : 0);
}

export function rate(bits) {
  if (bits < 50) return { text: 'weak', weak: true };
  if (bits < 75) return { text: 'fine for logins that block repeated tries' };
  return { text: 'strong' };
}

export const LIMITS = { length: [6, 128], words: [3, 20], count: [1, 1000] };
export function readNumber(text, name) {
  const [min, max] = LIMITS[name];
  const n = /^\d{1,6}$/.test(text.trim()) ? Number(text) : NaN;
  return n >= min && n <= max ? n : null;
}
