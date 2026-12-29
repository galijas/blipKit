package main

import (
	"errors"
	"net/netip"
	"strings"
	"syscall"
)

// Ranges that are not public addresses, most specific first.
var reservedRanges = []struct {
	prefix netip.Prefix
	what   string
}{
	{netip.MustParsePrefix("0.0.0.0/8"), "an address that means \"this network\""},
	{netip.MustParsePrefix("10.0.0.0/8"), "a private address, used inside home and office networks"},
	{netip.MustParsePrefix("172.16.0.0/12"), "a private address, used inside home and office networks"},
	{netip.MustParsePrefix("192.168.0.0/16"), "a private address, used inside home and office networks"},
	{netip.MustParsePrefix("100.64.0.0/10"), "a shared address, used inside internet providers' networks (CGNAT)"},
	{netip.MustParsePrefix("127.0.0.0/8"), "a loopback address: it always means the computer itself"},
	{netip.MustParsePrefix("169.254.0.0/16"), "a link-local address, used when a device gets no address from the network"},
	{netip.MustParsePrefix("192.0.0.0/24"), "reserved for special protocols"},
	{netip.MustParsePrefix("192.0.2.0/24"), "reserved for documentation and examples"},
	{netip.MustParsePrefix("198.51.100.0/24"), "reserved for documentation and examples"},
	{netip.MustParsePrefix("203.0.113.0/24"), "reserved for documentation and examples"},
	{netip.MustParsePrefix("198.18.0.0/15"), "reserved for speed tests between networks"},
	{netip.MustParsePrefix("224.0.0.0/4"), "a multicast address, for sending to a group of devices"},
	{netip.MustParsePrefix("255.255.255.255/32"), "the broadcast address of the local network"},
	{netip.MustParsePrefix("240.0.0.0/4"), "reserved for future use"},
	{netip.MustParsePrefix("::/128"), "an address that means \"no address\""},
	{netip.MustParsePrefix("::1/128"), "a loopback address: it always means the computer itself"},
	{netip.MustParsePrefix("fc00::/7"), "a private address (unique local), used inside home and office networks"},
	{netip.MustParsePrefix("fe80::/10"), "a link-local address, used only between devices on the same network"},
	{netip.MustParsePrefix("ff00::/8"), "a multicast address, for sending to a group of devices"},
	{netip.MustParsePrefix("2001:db8::/32"), "reserved for documentation and examples"},
	{netip.MustParsePrefix("3fff::/20"), "reserved for documentation and examples"},
}

var publicIPv6 = netip.MustParsePrefix("2000::/3")

// reserved describes an address that is not public, or returns "".
func reserved(ip netip.Addr) string {
	ip = ip.Unmap().WithZone("")
	for _, r := range reservedRanges {
		if r.prefix.Contains(ip) {
			return r.what
		}
	}
	if ip.Is6() && !publicIPv6.Contains(ip) {
		return "outside the range used on the internet"
	}
	return ""
}

// publicOnly is called with the final address of every outgoing connection to
// a registry, after DNS. It keeps those requests away from the local network.
func publicOnly(_, address string, _ syscall.RawConn) error {
	ap, err := netip.ParseAddrPort(address)
	if err != nil {
		return err
	}
	if reserved(ap.Addr()) != "" {
		return errors.New("refusing to connect to a local address")
	}
	return nil
}

// Names that only have a meaning inside a network. Asking for them could show
// what the server's own network looks like.
var localNames = []string{"localhost", "local", "internal", "intranet", "lan", "home", "corp", "home.arpa", "test", "invalid", "example", "onion", "alt"}

func isLocalName(domain string) bool {
	for _, n := range localNames {
		if domain == n || strings.HasSuffix(domain, "."+n) {
			return true
		}
	}
	return false
}
