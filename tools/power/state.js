// The input of both tabs lives after the # in the URL, which is never sent to
// the server.
import { CLASSES, PORT_LIMITS } from './maths.js';

export const MAX_ROWS = 50;
export const FIELDS = {
  budget: '', ports: '', limit: '30', switchName: 'PoE switch', switchWatts: '',
  volts: '230', factor: '0.95', price: '', currency: '',
  upsVa: '', upsWatts: '', battery: 'wh', wh: '', batteryVolts: '', batteryAh: '', batteryCount: '', efficiency: '90', usable: '60', feedA: '', feedB: '',
};
export const newDevice = (name = '', qty = '', kind = '3', watts = '') => ({ name, qty, kind, watts });
export const newLoad = (name = '', qty = '', watts = '', poe = null) => ({ name, qty, watts, poe });
export const EXAMPLES = { phone: ['Desk phone', '1', '2'], ap: ['Access point', '1', '4'], camera: ['Camera', '1', '3'] };

export const blank = () => ({ ...FIELDS, devices: [newDevice()], loads: [newLoad()] });
export const isEmpty = (row) => ![row.name, row.qty, row.watts, row.poe ?? ''].some((s) => s.trim());

// A row is written as numbers first and the name last, since only a name may
// contain a comma. A decimal comma becomes a point.
const plain = (s) => s.trim().replaceAll(',', '.');
const writeRow = (numbers, name) => [...numbers.map(plain), name.trim()].join(',');
function readRow(text, n) {
  const parts = text.split(',');
  return [...Array.from({ length: n }, (_, i) => (parts[i] ?? '').slice(0, 20)), parts.slice(n).join(',').slice(0, 40)];
}

export function stateUrl(tab, state) {
  const p = new URLSearchParams();
  for (const [key, standard] of Object.entries(FIELDS)) {
    const value = state[key].trim();
    if (value !== standard) p.set(key, value);
  }
  for (const d of state.devices) if (!isEmpty(d)) p.append('d', writeRow([d.qty, d.kind, d.kind === 'w' ? d.watts : ''], d.name));
  // "-" marks a load without PoE, to tell it from a switch with an empty field.
  for (const l of state.loads) if (!isEmpty(l)) p.append('l', writeRow([l.qty, l.watts, l.poe ?? '-'], l.name));
  const hash = p.toString();
  return `/power/${tab}${hash ? `#${hash}` : ''}`;
}

export function readHash(hash) {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const s = blank();
  for (const key of Object.keys(FIELDS)) s[key] = (p.get(key) ?? FIELDS[key]).slice(0, key === 'switchName' ? 40 : 20);
  if (!Object.hasOwn(PORT_LIMITS, s.limit)) s.limit = FIELDS.limit;
  if (!['wh', 'ah'].includes(s.battery)) s.battery = FIELDS.battery;
  const devices = p.getAll('d').slice(0, MAX_ROWS).map((text) => {
    const [qty, kind, watts, name] = readRow(text, 3);
    return newDevice(name, qty, kind === 'w' || (/^\d$/.test(kind) && CLASSES[kind]) ? kind : '3', watts);
  });
  const loads = p.getAll('l').slice(0, MAX_ROWS).map((text) => {
    const [qty, watts, poe, name] = readRow(text, 3);
    return newLoad(name, qty, watts, poe === '-' ? null : poe);
  });
  if (devices.length) s.devices = devices;
  if (loads.length) s.loads = loads;
  return s;
}

// Puts a new row in place of a lone empty one.
export function addRow(rows, row) {
  if (rows.length === 1 && isEmpty(rows[0])) return [row];
  return rows.length < MAX_ROWS ? [...rows, row] : rows;
}

// Adds the switch to the loads, or updates it if one with this name is there.
export function addSwitch(loads, name, own, poe) {
  const row = newLoad(name, '1', own, String(poe));
  const at = loads.findIndex((l) => l.poe !== null && l.name.trim() === name);
  if (at === -1) return addRow(loads, row);
  return loads.map((l, i) => (i === at ? { ...row, qty: l.qty.trim() || '1' } : l));
}
