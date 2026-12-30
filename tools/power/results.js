// Turns the numbers into words. The page and "Copy as text" both use this, so
// they always say the same. No page code.
import * as m from './maths.js';

const num = (n, digits = 1) => n.toLocaleString('en', { maximumFractionDigits: digits });
export const watts = (n) => `${num(n)} W`;
const percent = (share) => `${num(share * 100, 0)}%`;
const plural = (n, one, many = `${one}s`) => `${num(n, 0)} ${n === 1 ? one : many}`;
const verdict = (r) => (r.over ? ', too much' : r.near ? ', above 80%' : '');

export function duration(minutes) {
  if (minutes < 1) return 'under 1 minute';
  const all = Math.round(minutes);
  if (all < 60) return `about ${plural(all, 'minute')}`;
  const five = Math.round(minutes / 5) * 5; // closer would look too exact
  if (five >= 6000) return 'over 100 hours';
  return `about ${Math.floor(five / 60)} h${five % 60 ? ` ${five % 60} min` : ''}`;
}

export const POE_NOTE = 'Some switches reserve power by class, others count what the devices really use. So the real result can differ.';
export const RUNTIME_NOTE = 'Rough estimate only. Batteries give less at high load, when cold and with age. Use the runtime chart of the manufacturer before you rely on it.';

const skipped = (n) => n > 0 && `${plural(n, 'row is', 'rows are')} not complete yet and not counted.`;

// Returns { main, small, rows, warnings, notes, details } or null without input.
export function poeResult(state) {
  const r = m.poe(state);
  if (!r.rows.length) return null;
  const warnings = [
    r.overBudget && `Over budget by ${watts(-r.free)}. The switch will not power every device.`,
    r.nearBudget && 'Above 80% of the budget. There is little room for more devices or for peaks.',
    r.noPorts && `Not enough PoE ports: ${plural(r.count, 'device')} for ${plural(r.ports, 'port')}.`,
    ...r.overLimit.map((d) => `${d.name} needs ${watts(d.each)}, but a port gives at most ${watts(r.most)}.`),
  ].filter(Boolean);
  return {
    r, warnings,
    main: `${watts(r.used)} used`,
    small: r.budget === null ? '' : r.free < 0 ? `${watts(-r.free)} too much` : `${watts(r.free)} free`,
    rows: [
      ['PoE budget', r.budget === null ? null : `${watts(r.budget)}, ${percent(r.share)} used`],
      ['Ports', r.ports === null ? plural(r.count, 'device') : `${num(r.count, 0)} of ${num(r.ports, 0)} used, ${num(Math.max(0, r.portsLeft), 0)} left`],
    ],
    details: r.rows.map((d) => [d.name, `${num(d.qty, 0)} × ${watts(d.each)}${d.kind === 'w' ? '' : ` (class ${d.kind})`} = ${watts(d.watts)}`]),
    notes: [skipped(r.incomplete), r.budget === null && 'Enter the PoE budget of the switch to see what is left.', POE_NOTE].filter(Boolean),
  };
}

export function powerResult(state) {
  const load = m.power(state);
  if (!load.rows.length) return null;
  const u = m.ups(state, load);
  const f = m.feeds(state, load);
  const money = load.cost === null ? null : `${load.cost.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${state.currency.trim()}`.trim();
  const rated = (x, load_, unit) => x && `${percent(x.share)} of ${num(x.rated)} ${unit}${verdict(x)}`;
  const warnings = [
    u?.va?.over && `The load of ${num(load.va, 0)} VA is more than the UPS is rated for (${num(u.va.rated)} VA).`,
    u?.watts?.over && `The load of ${watts(load.watts)} is more than the UPS is rated for (${watts(u.watts.rated)}).`,
    u && !u.over && (u.va?.near || u.watts?.near) && 'The UPS is loaded above 80%. There is little room for peaks or more devices.',
    ...(f?.list ?? []).filter((x) => !x.enough).map((x) => `Feed ${x.name} (${num(x.amps)} A) cannot carry the full load of ${num(load.amps, 2)} A alone. If the other feed fails, this one is overloaded.`),
  ].filter(Boolean);
  return {
    load, warnings,
    main: watts(load.watts),
    small: `${num(load.va, 0)} VA, ${num(load.amps, 2)} A`,
    rows: [
      ['Heat in the rack', `${num(load.heat, 0)} BTU/h${load.poe ? `, without ${watts(load.poe)} of PoE` : ''}`],
      ['Energy per month', `${num(load.kwh)} kWh`],
      ['Cost per month', money],
      ['UPS load', [rated(u?.watts, load, 'W'), rated(u?.va, load, 'VA')].filter(Boolean).join(' and ') || null],
      ['Runtime (rough estimate)', u?.minutes ? duration(u.minutes) : null],
      ['Two feeds', f?.ok ? 'Each one can carry the full load alone' : null],
    ],
    details: [
      ...load.rows.map((l) => [l.name, `${num(l.qty, 0)} × ${l.poe ? `(${watts(l.own)} + ${watts(l.poe)} PoE)` : watts(l.own)} = ${watts(l.watts)}`]),
      ['Apparent power', `${watts(load.watts)} ÷ ${num(load.factor, 2)} = ${num(load.va, 0)} VA`],
      ['Current', `${num(load.va, 0)} VA ÷ ${num(load.volts)} V = ${num(load.amps, 2)} A`],
      ['Heat', `${watts(load.watts - load.poe)} × 3.412 = ${num(load.heat, 0)} BTU/h`],
      ['Energy', `${watts(load.watts)} × ${m.HOURS} h = ${num(load.kwh)} kWh`],
      ['Runtime', u?.minutes ? `${num(u.capacity)} Wh × ${percent(u.efficiency)} × ${percent(u.usable)} ÷ ${watts(load.watts)}` : null],
    ],
    notes: [
      skipped(load.incomplete),
      u?.partial && 'Enter the voltage, Ah and number of batteries to get a runtime.',
      u?.minutes && RUNTIME_NOTE,
      u?.over && u.capacity !== null && 'There is no runtime for an overloaded UPS: it switches off.',
      f && !f.complete && 'Enter the limit of both feeds to check redundant power.',
      load.poe > 0 && 'PoE power leaves the rack through the cables, so it is not counted as heat. The switch loses roughly another 10% of it as heat, which is not included.',
    ].filter(Boolean),
  };
}

export function asText(title, result) {
  const list = (rows) => rows.filter(([, value]) => value != null).map(([label, value]) => `${label}: ${value}`);
  return [
    title, [result.main, result.small].filter(Boolean).join(', '), ...list(result.rows),
    ...(result.warnings.length ? ['', 'Warnings', ...result.warnings.map((w) => `- ${w}`)] : []),
    '', 'Details', ...list(result.details),
    ...(result.notes.length ? ['', ...result.notes] : []),
  ].join('\n') + '\n';
}
