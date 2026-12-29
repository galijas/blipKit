// Whether a text is a complete IPv4 or IPv6 address. The server checks again.
const isIPv4 = (s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s)
  && s.split('.').every((n) => Number(n) <= 255 && String(Number(n)) === n);

export function isAddress(text) {
  if (isIPv4(text)) return true;
  if (!/^[0-9a-f:.]+$/i.test(text) || !text.includes(':')) return false;
  let s = text;
  const last = s.slice(s.lastIndexOf(':') + 1);
  if (last.includes('.')) { // ::ffff:192.0.2.1
    if (!isIPv4(last)) return false;
    s = `${s.slice(0, -last.length)}0:0`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return false;
  const groups = halves.flatMap((h) => (h === '' ? [] : h.split(':')));
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return false;
  return halves.length === 2 ? groups.length <= 7 : groups.length === 8;
}
