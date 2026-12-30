// The maths and formats of the transfer calculator. No page code, so it can be
// tested. Inside, sizes are bytes, speeds are bits per second, times seconds.

export const SIZES = { MB: 1e6, GB: 1e9, TB: 1e12, MiB: 2 ** 20, GiB: 2 ** 30, TiB: 2 ** 40 };
export const SPEEDS = { Mbps: 1e6, Gbps: 1e9, 'MB/s': 8e6 };
export const LINKS = [['100 Mbps', 1e8], ['1 Gbps', 1e9], ['2.5 Gbps', 2.5e9], ['10 Gbps', 1e10], ['25 Gbps', 2.5e10]];

const fail = (message) => { throw new Error(message); };

// efficiency is the share of the speed that is left for data, from 0 to 1.
export const timeFor = (bytes, bps, efficiency = 1) => (bytes * 8) / (bps * efficiency);
export const sizeFor = (seconds, bps, efficiency = 1) => (seconds * bps * efficiency) / 8;
export const speedFor = (bytes, seconds, efficiency = 1) => (bytes * 8) / (seconds * efficiency);

// Accepts 1.5 and 1,5.
export function parseAmount(text, name) {
  const s = text.trim().replace(',', '.');
  if (!/^(\d{1,9}(\.\d*)?|\.\d+)$/.test(s) || Number(s) === 0) fail(`${name}: enter a number such as 4 or 1.5.`);
  return Number(s);
}

export function parsePercent(text) {
  const s = text.trim().replace(/\s*%$/, '').replace(',', '.');
  const n = /^\d{1,3}(\.\d+)?$/.test(s) ? Number(s) : 0;
  if (n < 1 || n > 100) fail('Efficiency: enter a percentage from 1 to 100.');
  return n / 100;
}

const TIME_UNITS = [
  [/^(d|days?)$/, 86400], [/^(h|hrs?|hours?)$/, 3600], [/^(m|mins?|minutes?)$/, 60], [/^(s|secs?|seconds?)$/, 1],
];

// Accepts 2 h 30 min, 1.5h, 90 min and 1:30:00 (hours, minutes, seconds).
export function parseTime(text) {
  const s = text.trim().toLowerCase();
  const clock = /^(\d{1,5}):([0-5]\d):([0-5]\d)$/.exec(s);
  let seconds = 0;
  if (clock) {
    seconds = Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
  } else {
    if (/^[\d.,]+$/.test(s)) fail('Time: add a unit, such as 8 h or 45 min.');
    const parts = [...s.matchAll(/(\d+(?:[.,]\d+)?)\s*([a-z]+)[\s,]*/g)];
    if (!parts.length || parts.map((p) => p[0]).join('') !== s) fail('Time: enter it like 2 h 30 min, 45 min or 1:30:00.');
    for (const [, number, unit] of parts) {
      const found = TIME_UNITS.find(([names]) => names.test(unit));
      if (!found) fail(`Time: "${unit}" is not a unit. Use d, h, min or s.`);
      seconds += Number(number.replace(',', '.')) * found[1];
    }
  }
  if (!(seconds > 0 && seconds < 1e12)) fail('Time: enter it like 2 h 30 min, 45 min or 1:30:00.');
  return seconds;
}

export function formatTime(seconds) {
  if (seconds < 0.001) return 'under 1 ms';
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  if (seconds < 59.95) return `${Number(seconds.toFixed(1))} s`;
  if (seconds > 3.2e9) return 'over 100 years';
  let left = Math.round(seconds);
  const out = [];
  for (const [unit, size] of [['d', 86400], ['h', 3600], ['min', 60], ['s', 1]]) {
    const n = Math.floor(left / size);
    left -= n * size;
    if (n) out.push(`${n} ${unit}`);
  }
  return out.join(' ');
}

// At most four digits that matter, but whole numbers are never rounded.
export const shortNumber = (n) => (n >= 1000 ? Math.round(n).toLocaleString('en') : String(Number(n.toPrecision(4))));

const pick = (value, units) => units.find(([, size]) => value >= size * 0.99995) ?? units.at(-1);
const withUnit = (value, units) => { const [name, size] = pick(value, units); return `${shortNumber(value / size)} ${name}`; };
export const decimalSize = (b) => withUnit(b, [['PB', 1e15], ['TB', 1e12], ['GB', 1e9], ['MB', 1e6], ['kB', 1e3], ['bytes', 1]]);
export const binarySize = (b) => withUnit(b, [['PiB', 2 ** 50], ['TiB', 2 ** 40], ['GiB', 2 ** 30], ['MiB', 2 ** 20], ['KiB', 2 ** 10], ['bytes', 1]]);
export const bitSpeed = (bps) => withUnit(bps, [['Tbps', 1e12], ['Gbps', 1e9], ['Mbps', 1e6], ['kbps', 1e3], ['bps', 1]]);
export const byteSpeed = (bps) => withUnit(bps / 8, [['TB/s', 1e12], ['GB/s', 1e9], ['MB/s', 1e6], ['kB/s', 1e3], ['bytes/s', 1]]);

// Which two fields the visitor filled in, oldest first. The third one is
// calculated. Filling in a third field gives up the oldest.
export function touch(order, field, filled) {
  const next = order.filter((f) => f !== field);
  if (filled) next.push(field);
  return next.slice(-2);
}

// ---- Link ----

export const DEFAULTS = { size: '', sizeUnit: 'GB', speed: '', speedUnit: 'Gbps', time: '', efficiency: '90' };

export function toHash(state, order) {
  const p = new URLSearchParams();
  if (order.includes('size')) p.set('size', `${state.size.trim()} ${state.sizeUnit}`);
  if (order.includes('speed')) p.set('speed', `${state.speed.trim()} ${state.speedUnit}`);
  if (order.includes('time')) p.set('time', state.time.trim());
  if (state.efficiency.trim() !== DEFAULTS.efficiency) p.set('efficiency', state.efficiency.trim());
  const hash = p.toString().replaceAll('%2F', '/').replaceAll('%3A', ':');
  return hash ? `#${hash}` : '';
}

export function fromHash(hash) {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const state = { ...DEFAULTS };
  const order = [];
  for (const [field, units] of [['size', SIZES], ['speed', SPEEDS]]) {
    const [number, unit] = (p.get(field) ?? '').slice(0, 30).split(' ');
    if (number && Object.hasOwn(units, unit)) {
      state[field] = number;
      state[`${field}Unit`] = unit;
      order.push(field);
    }
  }
  if (p.get('time') && order.length < 2) { state.time = p.get('time').slice(0, 40); order.push('time'); }
  if (p.get('efficiency')) state.efficiency = p.get('efficiency').slice(0, 10);
  return { state, order };
}
