import test from 'node:test';
import assert from 'node:assert/strict';
import * as ip from '../../web/ip.js';
import { toCsv, toTsv } from './export.js';
import { equalRows, hostRows } from './rows.js';

test('equal split exports every column', () => {
  const { subnets } = ip.splitEqual(ip.parseNetwork('192.0.2.0/24'), 25, 10);
  assert.equal(toTsv(equalRows(subnets)), [
    'Subnet\tFirst host\tLast host\tHosts',
    '192.0.2.0/25\t192.0.2.1\t192.0.2.126\t126',
    '192.0.2.128/25\t192.0.2.129\t192.0.2.254\t126'].join('\n'));
});

test('split by host count exports every column', () => {
  const split = (hosts) => ip.splitByHosts(ip.parseNetwork('192.0.2.0/24'), ip.parseHostList(hosts)).placed;
  assert.equal(toCsv(hostRows(split('Office 28\n2'))), [
    '"Name","Subnet","First host","Last host","Needed","Available"',
    '"Office","192.0.2.0/27","192.0.2.1","192.0.2.30","28","30"',
    '"","192.0.2.32/30","192.0.2.33","192.0.2.34","2","2"'].join('\r\n'));
  assert.equal(toTsv(hostRows(split('28'))).split('\n')[0], 'Subnet\tFirst host\tLast host\tNeeded\tAvailable');
});

test('large numbers are exact and have no separators', () => {
  const { subnets } = ip.splitEqual(ip.parseNetwork('2001:db8::/63'), 64, 1);
  assert.equal(equalRows(subnets)[1].at(-1), 18446744073709551616n);
  assert.deepEqual(equalRows(subnets)[0], ['Subnet', 'First address', 'Last address', 'Addresses']);
});

test('names cannot become spreadsheet formulas', () => {
  for (const name of ['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', ' =1', '"=1"', '＝1']) {
    assert.match(toCsv([[name]]), /^"'/, name);
    assert.match(toTsv([[name]]), /^"?'/, name);
  }
  // Through the real input as well.
  const placed = ip.splitByHosts(ip.parseNetwork('192.0.2.0/24'), ip.parseHostList('=HYPERLINK("http://example.com") 5')).placed;
  assert.match(toCsv(hostRows(placed)), /\r\n"'=HYPERLINK\(""http/);
});

test('ordinary names are left alone, and quotes and tabs cannot break the layout', () => {
  assert.equal(toCsv([['R-1 = main', 'a "b"', 'c;d,e']]), '"R-1 = main","a ""b""","c;d,e"');
  assert.equal(toTsv([['R-1', 'a\tb', '"c']]), 'R-1\ta b\t"""c"');
});
