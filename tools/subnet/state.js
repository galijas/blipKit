// The input and options live after the # in the URL. Browsers never send that
// part to the server, so results can be shared without appearing in its logs.

const MAX = 8000; // longer links break in many programs

export function stateUrl(tab, s) {
  const p = new URLSearchParams();
  if (s.q.trim()) p.set('q', s.q.trim());
  if (s.mode === 'hosts') p.set('mode', 'hosts');
  if (s.prefix) p.set('prefix', s.prefix);
  if (s.hosts.trim()) p.set('hosts', s.hosts.trim());
  if (s.p31) p.set('p31', '1');
  // Keep / and : readable.
  const hash = p.toString().replaceAll('%2F', '/').replaceAll('%3A', ':');
  return `/subnet/${tab}${hash && hash.length <= MAX ? '#' + hash : ''}`;
}

export function readHash(hash) {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  return {
    q: p.get('q') ?? '',
    mode: p.get('mode') === 'hosts' ? 'hosts' : 'equal',
    prefix: Number(p.get('prefix')) || null,
    hosts: p.get('hosts') ?? '',
    p31: p.get('p31') === '1',
  };
}
