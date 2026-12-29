// The input lives after the # in the URL, which is never sent to the server.
import { RAID, UNITS, ZFS } from './capacity.js';

export const DEFAULTS = { disks: '', size: '', unit: 'TB', spares: '', level: '5', layout: 'raidz2', width: '' };

export function stateUrl(tab, state) {
  const p = new URLSearchParams();
  for (const key of Object.keys(DEFAULTS)) {
    const value = state[key].trim();
    if (value && value !== DEFAULTS[key]) p.set(key, value);
  }
  const hash = p.toString();
  return `/storage/${tab}${hash ? '#' + hash : ''}`;
}

export function readHash(hash) {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const s = {};
  for (const key of Object.keys(DEFAULTS)) s[key] = (p.get(key) ?? DEFAULTS[key]).slice(0, 20);
  if (!Object.hasOwn(UNITS, s.unit)) s.unit = DEFAULTS.unit;
  if (!Object.hasOwn(RAID, s.level)) s.level = DEFAULTS.level;
  if (!Object.hasOwn(ZFS, s.layout)) s.layout = DEFAULTS.layout;
  return s;
}
