// Understands what was typed, and formats answers. No page code, so it can be
// tested.
import { isAddress } from './address.js';

const NOT_BOTH = 'Enter an IP address or a domain, such as example.com.';

// Accepts what people paste: an address, a domain, a link or an email address.
// Returns { kind: 'ip' | 'domain', q, shown } or { error }. q is what the
// server is asked; shown keeps letters such as ü that DNS writes differently.
export function readQuery(text) {
  let s = text.trim().replace(/^[<"'(]+|[>"'),;]+$/g, '');
  if (!s) return { error: 'Enter an IP address or a domain.' };
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/[/?#].*$/, (rest) => (/^\/\d+$/.test(rest) ? rest : ''));
  if (/^[0-9a-f:.]+\/\d+$/i.test(s)) s = s.replace(/\/\d+$/, ''); // a network: look up its address
  s = s.replace(/^(mailto:)?[^@]*@/i, '').replace(/^\[(.*)\](:\d+)?$/, '$1');
  if (isAddress(s)) return { kind: 'ip', q: s.toLowerCase(), shown: s.toLowerCase() };
  s = s.replace(/:\d+$/, '').replace(/\.$/, '').toLowerCase();
  if (isAddress(s)) return { kind: 'ip', q: s, shown: s };
  if (/^[\d.]+$/.test(s)) return { error: 'An IPv4 address has four numbers from 0 to 255, such as 192.0.2.1.' };
  if (s.includes(':')) return { error: 'This is not a valid IPv6 address.' };
  if (!s.includes('.')) return { error: NOT_BOTH };
  let q;
  try {
    q = new URL(`http://${s}`).hostname; // turns münchen.de into xn--mnchen-3ya.de
  } catch {
    return { error: NOT_BOTH };
  }
  if (!/^[a-z0-9._-]+$/.test(q) || !/[a-z][^.]*$/.test(q) || isAddress(q)) return { error: NOT_BOTH };
  return { kind: 'domain', q, shown: s };
}

export const queryFromHash = (hash) => {
  const m = /^#q=(.*)$/.exec(hash);
  if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch { return ''; }
};
export const hashFor = (shown) => `#q=${encodeURIComponent(shown).replace(/%3A/g, ':')}`;

// Registries write dates as 2027-08-13T04:00:00Z. Shown as 13/08/2027.
export function formatDate(iso) {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(iso ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

const DAY = 86400000;
export const daysUntil = (iso, now) => Math.floor((Date.parse(iso) - now) / DAY);

export function expiryNote(iso, now) {
  const days = daysUntil(iso, now);
  if (Number.isNaN(days)) return null;
  if (days < 0) return { text: 'already passed', warn: true };
  if (days === 0) return { text: 'within a day', warn: true };
  if (days <= 60) return { text: `in ${days} day${days === 1 ? '' : 's'}`, warn: days <= 30 };
  return null;
}

export function ageNote(iso, now) {
  const days = Math.floor((now - Date.parse(iso)) / DAY);
  if (!(days >= 0)) return null;
  const years = Math.floor(days / 365.25);
  if (years >= 1) return `${years} year${years === 1 ? '' : 's'} ago`;
  return days < 1 ? 'today' : `${days} day${days === 1 ? '' : 's'} ago`;
}

export const isEmail = (s) => /^[^\s@<>"?&]+@[^\s@<>"?&]+$/.test(s ?? '');

// 'client transfer prohibited' and similar codes, in plain words.
const STATUS = {
  'client transfer prohibited': 'locked against transfer to another registrar',
  'server transfer prohibited': 'locked against transfer by the registry',
  'client delete prohibited': 'locked against deletion',
  'server delete prohibited': 'locked against deletion by the registry',
  'client update prohibited': 'locked against changes',
  'server update prohibited': 'locked against changes by the registry',
  'client hold': 'switched off by the registrar: it does not work',
  'server hold': 'switched off by the registry: it does not work',
  'redemption period': 'expired, and can still be restored by its owner',
  'pending delete': 'expired, and about to be released',
  'auto renew period': 'renewed automatically a short time ago',
  'add period': 'registered a short time ago',
  inactive: 'has no name servers',
};
export const explainStatus = (s) => STATUS[s.toLowerCase()] ?? null;
