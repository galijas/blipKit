// Rows for copying the Split results, with a header row first. Unlike on the
// page, ranges take two columns and numbers are plain, so programs can use them.
import { formatAddress, formatNetwork, hostRange } from '../../web/ip.js';

const addresses = (net) => {
  const h = hostRange(net);
  return [formatNetwork(net), formatAddress(net.v, h.first), formatAddress(net.v, h.last)];
};
const heads = (net) => (net.v === 4 ? ['Subnet', 'First host', 'Last host'] : ['Subnet', 'First address', 'Last address']);

export const equalRows = (subnets) => [
  [...heads(subnets[0]), subnets[0].v === 4 ? 'Hosts' : 'Addresses'],
  ...subnets.map((s) => [...addresses(s), hostRange(s).count]),
];

export function hostRows(placed) {
  const named = placed.some((p) => p.name);
  return [
    [...(named ? ['Name'] : []), ...heads(placed[0].net), 'Needed', 'Available'],
    ...placed.map((p) => [...(named ? [p.name] : []), ...addresses(p.net), p.hosts, hostRange(p.net).count]),
  ];
}
