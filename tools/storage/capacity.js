// Capacity maths for RAID and ZFS. No page code, so it can be tested with
// "node --test". Sizes are in bytes.

export const UNITS = { TB: 1e12, GB: 1e9, TiB: 2 ** 40 };
const GIB = 2 ** 30;
const MIB = 2 ** 20;

const fail = (message) => { throw new Error(message); };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---- Input ----

export function parseCount(text, name, min) {
  const s = text.trim();
  if (!/^\d{1,4}$/.test(s) || Number(s) > 1000) fail(`${name}: enter a whole number up to 1000`);
  if (Number(s) < min) fail(`${name}: enter at least ${min}`);
  return Number(s);
}

// Accepts 3.84 and 3,84.
export function parseSize(text, unit) {
  const s = text.trim().replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,4})?$/.test(s) || Number(s) === 0) fail('Disk size: enter a number such as 4 or 3.84');
  return Number(s) * (UNITS[unit] ?? UNITS.TB);
}

function dataDisks(disks, spares) {
  if (spares >= disks) fail('There must be more disks than hot spares');
  return disks - spares;
}

// ---- RAID ----

// usable: how many disks' worth of space is left for data, out of n.
// survives: failures it always survives. best: the most it can survive if the
// failures happen to hit the right disks.
// speed: [read, write, small random writes] as a multiple of one disk. Read and
// write are the best case with large files. Small writes are slower on parity,
// because each one also has to read and rewrite the parity: 4 disk operations
// on RAID 5 and 6 on RAID 6.
export const RAID = {
  0: { name: 'RAID 0', about: 'striping', min: 2, usable: (n) => n, survives: () => 0, speed: (n) => [n, n, n] },
  1: { name: 'RAID 1', about: 'mirror', min: 2, usable: () => 1, survives: (n) => n - 1, speed: (n) => [n, 1, 1] },
  5: { name: 'RAID 5', about: '1 parity', min: 3, usable: (n) => n - 1, survives: () => 1, speed: (n) => [n - 1, n - 1, n / 4] },
  6: { name: 'RAID 6', about: '2 parity', min: 4, usable: (n) => n - 2, survives: () => 2, speed: (n) => [n - 2, n - 2, n / 6] },
  10: { name: 'RAID 10', about: 'mirrored pairs', min: 4, even: true, usable: (n) => n / 2, survives: () => 1, best: (n) => n / 2, speed: (n) => [n, n / 2, n / 2] },
};

export function raid({ level, disks, spares, size }) {
  const type = RAID[level] ?? fail('Unknown RAID level');
  const n = dataDisks(disks, spares);
  const without = spares ? ', not counting hot spares' : '';
  if (n < type.min) fail(`${type.name} needs at least ${type.min} disks${without}`);
  if (type.even && n % 2) fail(`${type.name} needs an even number of disks${without}`);
  const usable = type.usable(n) * size;
  return {
    usable,
    raw: disks * size,
    redundancy: n * size - usable,
    spare: spares * size,
    survives: type.survives(n),
    best: type.best?.(n) ?? type.survives(n),
    speed: type.speed(n),
  };
}

// ---- ZFS ----

export const ZFS = {
  mirror: { name: 'Mirror', about: 'copies', min: 2 },
  raidz1: { name: 'RAIDZ1', about: '1 parity', min: 2, parity: 1 },
  raidz2: { name: 'RAIDZ2', about: '2 parity', min: 3, parity: 2 },
  raidz3: { name: 'RAIDZ3', about: '3 parity', min: 4, parity: 3 },
  stripe: { name: 'Stripe', about: 'no protection', min: 1 },
};

// Share of a RAIDZ group that holds data. ZFS works this out for 128 KiB
// records on 4 KiB sectors: 32 data sectors, parity for every row of them, and
// padding so that the total is a multiple of (parity + 1).
export function raidzShare(width, parity) {
  const data = 32;
  const used = data + parity * Math.ceil(data / (width - parity));
  return data / (Math.ceil(used / (parity + 1)) * (parity + 1));
}

// Space ZFS keeps for itself: 1/32 of the pool, from 128 MiB up to 128 GiB.
export const slopSpace = (space) => Math.max(Math.min(space / 32, 128 * GIB), Math.min(space / 2, 128 * MIB));

// width is the number of disks per group (vdev); null picks the usual one:
// pairs for mirrors, otherwise all disks in one group.
export function zfs({ layout, disks, spares, size, width = null }) {
  const type = ZFS[layout] ?? fail('Unknown ZFS layout');
  const n = dataDisks(disks, spares);
  const w = layout === 'stripe' ? 1 : width ?? (layout === 'mirror' ? 2 : n);
  if (w < type.min) fail(`${type.name} needs at least ${type.min} disks per vdev`);
  if (w > n) fail(`A vdev of ${w} needs more disks than the ${n} available`);
  const groups = Math.floor(n / w);
  const leftOver = n - groups * w;
  const used = groups * w * size;

  const parity = type.parity ?? 0;
  // What is left after copies or parity alone, and after RAIDZ padding too.
  const simple = layout === 'mirror' ? used / w : used * ((w - parity) / w);
  const space = parity ? used * raidzShare(w, parity) : simple;
  const slop = slopSpace(space);
  const each = layout === 'mirror' ? w - 1 : parity;
  return {
    usable: space - slop,
    raw: disks * size,
    redundancy: used - simple,
    padding: simple - space,
    slop,
    spare: spares * size,
    groups,
    width: w,
    leftOver,
    survives: each,
    best: each * groups,
    // Vdevs work side by side. For small random writes, each one is only about
    // as fast as a single disk.
    speed: layout === 'mirror' ? [groups * w, groups, groups] : [groups * (w - parity), groups * (w - parity), groups],
  };
}

// ---- Text ----

const number = (n) => n.toLocaleString('en', { maximumFractionDigits: 2 });

export const decimalSize = (b) => (b >= 1e12 ? `${number(b / 1e12)} TB` : b >= 1e9 || b === 0 ? `${number(b / 1e9)} GB` : `${number(b / 1e6)} MB`);
export const binarySize = (b) => (b >= 2 ** 40 ? `${number(b / 2 ** 40)} TiB` : b >= GIB || b === 0 ? `${number(b / GIB)} GiB` : `${number(b / MIB)} MiB`);
export const bothSizes = (b) => `${decimalSize(b)} (${binarySize(b)})`;
export const percent = (part, whole) => `${((part / whole) * 100).toLocaleString('en', { maximumFractionDigits: 1 })}%`;

export function survivesText({ survives, best }, where) {
  if (survives === 0) return 'None. Losing one disk loses everything';
  const any = `Any ${plural(survives, 'disk')}`;
  return best > survives ? `${any}, or up to ${best} if ${where}` : any;
}

const times = (n) => `${n.toLocaleString('en', { maximumFractionDigits: 1 })}×`;
export function speedText([read, write]) {
  if (read === 1 && write === 1) return 'None';
  if (read === write) return `Up to ${times(read)} read and write`;
  return `Up to ${times(read)} read, ${write === 1 ? 'no write gain' : `${times(write)} write`}`;
}
export const smallWriteText = ([, , small]) => `About ${times(small)} one disk`;
