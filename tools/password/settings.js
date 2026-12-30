// Remembers the settings of the form in this browser, never a password. Only
// the values listed here can be saved, and each has a fixed set of choices.
import { GROUPS, LIMITS, PRESETS } from './generate.js';

const KEY = 'password-settings';
const CHOICES = { preset: ['', ...Object.keys(PRESETS)], mode: ['characters', 'phrase'], separator: ['-', '.', '_', ' '] };
const NUMBERS = Object.keys(LIMITS);
const SWITCHES = [...Object.keys(GROUPS), 'clear', 'capitals', 'digit'];

// Keeps what is valid and drops the rest.
export function clean(settings) {
  const out = {};
  for (const [name, choices] of Object.entries(CHOICES)) if (choices.includes(settings?.[name])) out[name] = settings[name];
  for (const name of NUMBERS) {
    const n = settings?.[name];
    if (Number.isInteger(n) && n >= LIMITS[name][0] && n <= LIMITS[name][1]) out[name] = n;
  }
  for (const name of SWITCHES) if (typeof settings?.[name] === 'boolean') out[name] = settings[name];
  return out;
}

export function load() {
  try { return clean(JSON.parse(localStorage.getItem(KEY))); } catch { return {}; }
}

export function save(settings) {
  try { localStorage.setItem(KEY, JSON.stringify(clean(settings))); } catch { /* storage is blocked or full */ }
}
