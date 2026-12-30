// The maths of the Power Planner. No page code, so it can be tested.
// Rows hold the texts of the form: { name, qty, ... }.

// Watts the switch sets aside for a device of each PoE class.
export const CLASSES = [15.4, 4, 7, 15.4, 30, 45, 60, 75, 90];
export const PORT_LIMITS = { 15.4: '802.3af (15.4 W)', 30: '802.3at (30 W)', 60: '802.3bt (60 W)', 90: '802.3bt (90 W)' };
export const HOURS = 730; // in an average month
export const BTU = 3.412142; // BTU/h for one watt
const NEAR = 0.8; // above this, there is little left for peaks and growth

const fail = (message) => { throw new Error(message); };

// Accepts 1.5 and 1,5.
export function parseNumber(text, name, { min = 0, max = 1e6, above = false } = {}) {
  const s = text.trim().replace(',', '.');
  const n = /^(\d+(\.\d*)?|\.\d+)$/.test(s) ? Number(s) : NaN;
  if (!(above ? n > min : n >= min) || n > max) {
    fail(`${name}: enter a number ${above ? `above ${min}, up to` : `from ${min} to`} ${max.toLocaleString('en')}.`);
  }
  return n;
}
export function parseCount(text, name, max = 9999) {
  const s = text.trim();
  if (!/^\d+$/.test(s) || Number(s) < 1 || Number(s) > max) fail(`${name}: enter a whole number from 1 to ${max.toLocaleString('en')}.`);
  return Number(s);
}
const positive = (text, name) => parseNumber(text, name, { above: true });
const filled = (text) => text.trim() !== '';

const rowName = (kind, row, i) => `${kind} ${i + 1}${filled(row.name) ? ` (${row.name.trim()})` : ''}`;

// ---- PoE budget ----

// Budget and ports may be left empty; then what depends on them is null.
export function poe({ budget, ports, limit, devices }) {
  const total = filled(budget) ? positive(budget, 'PoE budget') : null;
  const portCount = filled(ports) ? parseCount(ports, 'PoE ports') : null;
  const most = Number(limit);
  const rows = [];
  let incomplete = 0;
  devices.forEach((d, i) => {
    if (![d.name, d.qty, d.watts].some(filled)) return; // an empty row
    if (!filled(d.qty) || (d.kind === 'w' && !filled(d.watts))) { incomplete += 1; return; }
    const label = rowName('Device', d, i);
    const qty = parseCount(d.qty, `${label}, quantity`);
    const each = d.kind === 'w' ? positive(d.watts, `${label}, watts`) : CLASSES[Number(d.kind)];
    rows.push({ name: d.name.trim() || `Device ${i + 1}`, kind: d.kind, qty, each, watts: qty * each });
  });
  // Rounded, because sums such as 15.4 + 15.4 + ... are not exact.
  const used = round(rows.reduce((n, r) => n + r.watts, 0));
  const count = rows.reduce((n, r) => n + r.qty, 0);
  const share = total === null ? null : used / total;
  return {
    rows, incomplete, used, count, most, budget: total, ports: portCount, share,
    free: total === null ? null : round(total - used),
    portsLeft: portCount === null ? null : portCount - count,
    overBudget: share !== null && share > 1,
    nearBudget: share !== null && share > NEAR && share <= 1,
    noPorts: portCount !== null && count > portCount,
    overLimit: rows.filter((r) => r.each > most),
  };
}
const round = (n) => Math.round(n * 1e4) / 1e4;

// ---- Power & UPS ----

export function power({ loads, volts, factor, price }) {
  const v = parseNumber(volts, 'Voltage', { min: 1, max: 1000 });
  const pf = parseNumber(factor, 'Power factor', { min: 0.1, max: 1 });
  const perKwh = filled(price) ? parseNumber(price, 'Electricity price') : null;
  const rows = [];
  let incomplete = 0;
  loads.forEach((l, i) => {
    const hasPoe = l.poe !== null; // a switch that came from the PoE tab
    if (![l.name, l.qty, l.watts, l.poe ?? ''].some(filled)) return;
    if (!filled(l.qty) || !filled(l.watts)) { incomplete += 1; return; }
    const label = rowName('Load', l, i);
    const qty = parseCount(l.qty, `${label}, quantity`);
    const own = parseNumber(l.watts, `${label}, watts`);
    const poeWatts = hasPoe && filled(l.poe) ? parseNumber(l.poe, `${label}, PoE watts`) : 0;
    rows.push({ name: l.name.trim() || `Load ${i + 1}`, qty, own, poe: poeWatts, watts: qty * (own + poeWatts) });
  });
  const watts = round(rows.reduce((n, r) => n + r.watts, 0));
  const poeTotal = round(rows.reduce((n, r) => n + r.qty * r.poe, 0));
  const va = watts / pf;
  const kwh = (watts * HOURS) / 1000;
  return {
    rows, incomplete, watts, poe: poeTotal, va, volts: v, factor: pf, amps: va / v, kwh,
    // PoE turns into heat where the phones and cameras are, not in the rack.
    heat: (watts - poeTotal) * BTU, price: perKwh, cost: perKwh === null ? null : kwh * perKwh,
  };
}

const rating = (text, name, load) => {
  if (!filled(text)) return null;
  const rated = positive(text, name);
  return { rated, share: load / rated, over: load > rated, near: load > rated * NEAR && load <= rated };
};

// load is the result of power(). Returns null when nothing is filled in.
export function ups({ upsVa, upsWatts, battery, wh, batteryVolts, batteryAh, batteryCount, efficiency, usable }, load) {
  const byWh = battery === 'wh';
  const parts = [batteryVolts, batteryAh, batteryCount];
  const va = rating(upsVa, 'UPS rating in VA', load.va);
  const watts = rating(upsWatts, 'UPS rating in W', load.watts);
  let capacity = null;
  if (byWh && filled(wh)) capacity = positive(wh, 'Battery capacity');
  if (!byWh && parts.every(filled)) {
    capacity = positive(batteryVolts, 'Battery voltage') * positive(batteryAh, 'Battery Ah') * parseCount(batteryCount, 'Number of batteries');
  }
  const partial = !byWh && parts.some(filled) && !parts.every(filled);
  if (!va && !watts && capacity === null && !partial) return null;
  const eff = parseNumber(efficiency, 'UPS efficiency', { min: 1, max: 100 }) / 100;
  const share = parseNumber(usable, 'Usable capacity', { min: 1, max: 100 }) / 100;
  const over = Boolean(va?.over || watts?.over);
  return {
    va, watts, capacity, efficiency: eff, usable: share, over, partial,
    // An overloaded UPS switches off, so it has no runtime.
    minutes: capacity === null || over || !load.watts ? null : runtime(capacity, eff, share, load.watts),
  };
}
export const runtime = (wh, efficiency, usable, watts) => (wh * efficiency * usable * 60) / watts;

// With two feeds, each one has to carry everything when the other fails.
export function feeds({ feedA, feedB }, load) {
  if (!filled(feedA) && !filled(feedB)) return null;
  const list = [['A', feedA], ['B', feedB]].filter(([, text]) => filled(text)).map(([name, text]) => {
    const amps = positive(text, `Feed ${name}`);
    return { name, amps, enough: load.amps <= amps };
  });
  return { list, complete: list.length === 2, ok: list.length === 2 && list.every((f) => f.enough) };
}
