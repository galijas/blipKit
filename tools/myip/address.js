// Works out what to show from the answers. No page code, so it can be tested.

export const versionOf = (ip) => (ip.includes(':') ? 6 : 4);

// An answer from an address host is only used if it looks like an address of
// the right kind; an error page from a proxy, for example, is not.
export function checkAnswer(text, version) {
  const ip = text.trim();
  const ok = version === 4 ? /^\d{1,3}(\.\d{1,3}){3}$/ : /^[0-9a-f:.]{2,45}$/i;
  return ok.test(ip) && versionOf(ip) === version ? ip : null;
}

// own: the address this page was loaded from. found: { 4, 6 } from the address
// hosts, each an address, null (no answer) or undefined (no such host set up).
// Returns the rows to show, IPv4 first.
export function addressRows(own, found) {
  const rows = [];
  for (const version of [4, 6]) {
    const ip = found[version] ?? (versionOf(own) === version ? own : null);
    if (ip || found[version] === null) rows.push({ version, ip });
  }
  return rows;
}
