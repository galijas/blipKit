package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/miekg/dns"
)

// dnsClient asks the server's own resolver, so it needs no outside service.
type dnsClient struct{ servers []string }

func newDNS(resolvConf string) (*dnsClient, error) {
	conf, err := dns.ClientConfigFromFile(resolvConf)
	if err != nil {
		return nil, err
	}
	c := &dnsClient{}
	for _, s := range conf.Servers {
		c.servers = append(c.servers, net.JoinHostPort(s, conf.Port))
	}
	if len(c.servers) == 0 {
		return nil, errors.New("no DNS servers in " + resolvConf)
	}
	return c, nil
}

// ask returns the answer, which may say that the name does not exist.
func (c *dnsClient) ask(ctx context.Context, name string, kind uint16) (*dns.Msg, error) {
	q := new(dns.Msg)
	q.SetQuestion(dns.Fqdn(name), kind)
	q.SetEdns0(1232, false)
	var last error
	for _, server := range c.servers {
		for range 2 { // one more try, since UDP packets can get lost
			r, _, err := (&dns.Client{Timeout: 2 * time.Second, UDPSize: 1232}).ExchangeContext(ctx, q, server)
			var network net.Error
			if (err == nil && r.Truncated) || (err != nil && !errors.As(err, &network)) {
				// Too long for UDP, or cut off on the way: ask again over TCP.
				r, _, err = (&dns.Client{Timeout: 3 * time.Second, Net: "tcp"}).ExchangeContext(ctx, q, server)
				if err != nil {
					last = err
					break
				}
			}
			if err != nil {
				last = err
				continue
			}
			if r.Rcode == dns.RcodeSuccess || r.Rcode == dns.RcodeNameError {
				return r, nil
			}
			last = fmt.Errorf("DNS answered %s", dns.RcodeToString[r.Rcode])
			break
		}
	}
	return nil, last
}

type record struct {
	Type  string `json:"type"`
	Value string `json:"value"`
	TTL   uint32 `json:"ttl"`
	Host  string `json:"host,omitempty"` // the address or name in it, to link to
	order int
}

type dnsInfo struct {
	Exists  bool     `json:"exists"`
	Zone    string   `json:"zone,omitempty"` // where NS and SOA come from
	Records []record `json:"records"`
	Failed  []string `json:"failed"` // types that could not be read
}

func plainName(s string) string { return strings.ToLower(strings.TrimSuffix(s, ".")) }

func toRecord(rr dns.RR) (record, bool) {
	r := record{Type: dns.TypeToString[rr.Header().Rrtype], TTL: rr.Header().Ttl}
	switch v := rr.(type) {
	case *dns.A:
		r.Value = v.A.String()
		r.Host = r.Value
	case *dns.AAAA:
		r.Value = v.AAAA.String()
		r.Host = r.Value
	case *dns.CNAME:
		r.Value = plainName(v.Target)
		r.Host = r.Value
	case *dns.NS:
		r.Value = plainName(v.Ns)
		r.Host = r.Value
	case *dns.MX:
		r.Host, r.order = plainName(v.Mx), int(v.Preference)
		r.Value = fmt.Sprintf("%d %s", v.Preference, r.Host)
		if r.Host == "" {
			r.Value = "0 . (accepts no mail)"
		}
	case *dns.SRV:
		// Lowest priority first, then the highest weight, which gets most use.
		r.Host, r.order = plainName(v.Target), int(v.Priority)<<16+(0xffff-int(v.Weight))
		r.Value = fmt.Sprintf("%d %d %d %s", v.Priority, v.Weight, v.Port, r.Host)
		if r.Host == "" {
			r.Value = fmt.Sprintf("%d %d %d . (service not offered)", v.Priority, v.Weight, v.Port)
		}
	case *dns.TXT:
		r.Value = strings.Join(v.Txt, "") // long texts are stored in pieces
	case *dns.CAA:
		r.Value = fmt.Sprintf("%d %s %q", v.Flag, v.Tag, v.Value)
	case *dns.SOA:
		r.Value = fmt.Sprintf("%s %s, serial %d", plainName(v.Ns), plainName(v.Mbox), v.Serial)
	default:
		return r, false
	}
	return r, true
}

var recordTypes = []uint16{dns.TypeCNAME, dns.TypeA, dns.TypeAAAA, dns.TypeMX, dns.TypeNS, dns.TypeTXT, dns.TypeCAA, dns.TypeSOA}

func (c *dnsClient) domain(ctx context.Context, name string) (dnsInfo, error) {
	recordTypes := recordTypes
	if strings.HasPrefix(name, "_") { // a service, such as _sip._tcp.example.com
		recordTypes = append([]uint16{dns.TypeSRV}, recordTypes...)
	}
	answers := make([]*dns.Msg, len(recordTypes))
	errs := make([]error, len(recordTypes))
	var wg sync.WaitGroup
	for i, kind := range recordTypes {
		wg.Go(func() { answers[i], errs[i] = c.ask(ctx, name, kind) })
	}
	wg.Wait()

	info := dnsInfo{Records: []record{}, Failed: []string{}}
	answered := false
	var firstErr error
	alias := false
	byType := map[uint16][]record{}
	for i, kind := range recordTypes {
		if errs[i] != nil {
			info.Failed = append(info.Failed, dns.TypeToString[kind])
			if firstErr == nil {
				firstErr = errs[i]
			}
			continue
		}
		answered = true
		info.Exists = info.Exists || answers[i].Rcode == dns.RcodeSuccess
		for _, rr := range answers[i].Answer {
			owner := plainName(rr.Header().Name)
			alias = alias || (rr.Header().Rrtype == dns.TypeCNAME && owner == name)
			// An alias also returns what it points to. Addresses are worth
			// showing, and so are services, but the target's mail and text
			// records are not its own.
			follow := kind == dns.TypeA || kind == dns.TypeAAAA || kind == dns.TypeSRV
			if rr.Header().Rrtype != kind || (owner != name && !follow) {
				continue
			}
			if r, ok := toRecord(rr); ok {
				byType[kind] = append(byType[kind], r)
			}
		}
	}
	if !answered {
		return info, firstErr
	}
	if len(byType[dns.TypeNS]) > 0 {
		info.Zone = name
	} else if info.Exists {
		// www.example.com has no name servers of its own: show its zone's.
		info.Zone = c.zone(ctx, name)
		for _, kind := range []uint16{dns.TypeNS, dns.TypeSOA} {
			if info.Zone == "" {
				break
			}
			if m, err := c.ask(ctx, info.Zone, kind); err == nil {
				for _, rr := range m.Answer {
					if r, ok := toRecord(rr); ok && rr.Header().Rrtype == kind {
						byType[kind] = append(byType[kind], r)
					}
				}
			}
		}
	}
	for _, kind := range recordTypes {
		list := byType[kind]
		sort.SliceStable(list, func(a, b int) bool {
			if list[a].order != list[b].order {
				return list[a].order < list[b].order
			}
			return list[a].Value < list[b].Value
		})
		info.Records = append(info.Records, list...)
	}
	return info, nil
}

// zone finds the domain above name that has its own SOA record. It stops at
// the registered domain.
func (c *dnsClient) zone(ctx context.Context, name string) string {
	top := registeredDomain(name)
	for name != top {
		_, name, _ = strings.Cut(name, ".")
		if m, err := c.ask(ctx, name, dns.TypeSOA); err == nil {
			for _, rr := range m.Answer {
				if rr.Header().Rrtype == dns.TypeSOA && plainName(rr.Header().Name) == name {
					return name
				}
			}
		}
	}
	return ""
}

type reverseName struct {
	Name string `json:"name"`
	// Whether the name leads back to the address. Anyone can claim any name
	// for their own address, so an unconfirmed one proves nothing.
	Confirmed bool `json:"confirmed"`
}

func (c *dnsClient) reverse(ctx context.Context, ip netip.Addr) ([]reverseName, error) {
	arpa, err := dns.ReverseAddr(ip.String())
	if err != nil {
		return nil, err
	}
	m, err := c.ask(ctx, arpa, dns.TypePTR)
	if err != nil {
		return nil, err
	}
	names := []reverseName{}
	for _, rr := range m.Answer {
		if p, ok := rr.(*dns.PTR); ok && len(names) < 5 {
			names = append(names, reverseName{Name: plainName(p.Ptr)})
		}
	}
	kind := dns.TypeA
	if ip.Is6() {
		kind = dns.TypeAAAA
	}
	var wg sync.WaitGroup
	for i := range names {
		if checkDomain(names[i].Name) != nil {
			continue
		}
		wg.Go(func() {
			back, err := c.ask(ctx, names[i].Name, kind)
			if err != nil {
				return
			}
			for _, rr := range back.Answer {
				if r, ok := toRecord(rr); ok && r.Value == ip.String() {
					names[i].Confirmed = true
				}
			}
		})
	}
	wg.Wait()
	return names, nil
}
