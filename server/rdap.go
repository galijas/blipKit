package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"golang.org/x/net/publicsuffix"
)

// RDAP is the successor of WHOIS: registries answer in JSON over HTTPS. IANA
// publishes lists that say which registry is responsible for what.
type rdapClient struct {
	http  *http.Client
	iana  string
	lists *cache
}

var errNotFound = errors.New("not found")

func newRDAP() *rdapClient {
	dialer := &net.Dialer{Timeout: 5 * time.Second, Control: publicOnly}
	return &rdapClient{
		iana:  "https://data.iana.org/rdap/",
		lists: newCache(8, 4),
		http: &http.Client{
			Transport: &http.Transport{
				DialContext:         dialer.DialContext,
				TLSHandshakeTimeout: 5 * time.Second,
				ForceAttemptHTTP2:   true,
				MaxIdleConns:        20,
				IdleConnTimeout:     time.Minute,
			},
			CheckRedirect: httpsOnly,
		},
	}
}

func httpsOnly(r *http.Request, via []*http.Request) error {
	if r.URL.Scheme != "https" {
		return errors.New("redirected to an address without https")
	}
	if len(via) >= 5 {
		return errors.New("too many redirects")
	}
	return nil
}

func (c *rdapClient) fetch(ctx context.Context, address string, into any) error {
	req, err := http.NewRequestWithContext(ctx, "GET", address, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/rdap+json, application/json")
	req.Header.Set("User-Agent", "website-tools")
	res, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return errNotFound
	}
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("%s answered %s", req.URL.Host, res.Status)
	}
	return json.NewDecoder(io.LimitReader(res.Body, 2<<20)).Decode(into)
}

// services returns one of IANA's lists: pairs of [names or ranges], [servers].
func (c *rdapClient) services(ctx context.Context, file string) ([][2][]string, error) {
	v, err := c.lists.get(ctx, file, 24*time.Hour, func(ctx context.Context) (any, error) {
		var list struct {
			Services [][2][]string `json:"services"`
		}
		err := c.fetch(ctx, c.iana+file, &list)
		return list.Services, err
	})
	if err != nil {
		return nil, fmt.Errorf("IANA list: %w", err)
	}
	return v.([][2][]string), nil
}

func httpsServer(servers []string) string {
	for _, s := range servers {
		if strings.HasPrefix(s, "https://") {
			return strings.TrimSuffix(s, "/") + "/"
		}
	}
	return ""
}

func (c *rdapClient) serverForIP(ctx context.Context, ip netip.Addr) (string, error) {
	file := "ipv4.json"
	if ip.Is6() {
		file = "ipv6.json"
	}
	list, err := c.services(ctx, file)
	if err != nil {
		return "", err
	}
	best, server := -1, ""
	for _, s := range list {
		for _, r := range s[0] {
			if p, err := netip.ParsePrefix(r); err == nil && p.Contains(ip) && p.Bits() > best {
				best, server = p.Bits(), httpsServer(s[1])
			}
		}
	}
	return server, nil
}

func (c *rdapClient) serverForTLD(ctx context.Context, tld string) (string, error) {
	list, err := c.services(ctx, "dns.json")
	if err != nil {
		return "", err
	}
	for _, s := range list {
		for _, name := range s[0] {
			if strings.EqualFold(name, tld) {
				return httpsServer(s[1]), nil
			}
		}
	}
	return "", nil
}

// The parts of an RDAP answer that are used here.
type rdapObject struct {
	Handle       string `json:"handle"`
	Name         string `json:"name"`
	Country      string `json:"country"`
	Port43       string `json:"port43"`
	StartAddress string `json:"startAddress"`
	EndAddress   string `json:"endAddress"`
	CIDRs        []struct {
		V4     string `json:"v4prefix"`
		V6     string `json:"v6prefix"`
		Length int    `json:"length"`
	} `json:"cidr0_cidrs"`
	Entities []rdapEntity `json:"entities"`
	Events   []struct {
		Action string `json:"eventAction"`
		Date   string `json:"eventDate"`
	} `json:"events"`
	Remarks []struct {
		Title       string   `json:"title"`
		Description []string `json:"description"`
	} `json:"remarks"`
	Status    []string `json:"status"`
	SecureDNS *struct {
		Signed *bool `json:"delegationSigned"`
	} `json:"secureDNS"`
}

type rdapEntity struct {
	Handle    string            `json:"handle"`
	Roles     []string          `json:"roles"`
	VCard     []json.RawMessage `json:"vcardArray"`
	Entities  []rdapEntity      `json:"entities"`
	PublicIDs []struct {
		Type string `json:"type"`
		ID   string `json:"identifier"`
	} `json:"publicIds"`
}

// field reads the first text value called name from the entity's contact card,
// which looks like ["vcard", [["fn", {}, "text", "Example"], ...]].
func (e rdapEntity) field(name string) string {
	if len(e.VCard) < 2 {
		return ""
	}
	var lines [][]json.RawMessage
	if json.Unmarshal(e.VCard[1], &lines) != nil {
		return ""
	}
	for _, l := range lines {
		var key, value string
		if len(l) >= 4 && json.Unmarshal(l[0], &key) == nil && strings.EqualFold(key, name) &&
			json.Unmarshal(l[3], &value) == nil && strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

// findRole looks for a contact with this role, nearest level first, that has
// the wanted field.
func findRole(list []rdapEntity, role, field string) string {
	for _, e := range list {
		for _, r := range e.Roles {
			if r == role {
				if v := e.field(field); v != "" {
					return v
				}
			}
		}
	}
	for _, e := range list {
		if v := findRole(e.Entities, role, field); v != "" {
			return v
		}
	}
	return ""
}

func (o rdapObject) event(action string) string {
	for _, e := range o.Events {
		if e.Action == action {
			return e.Date
		}
	}
	return ""
}

type ipOwner struct {
	Found    bool     `json:"found"`
	Owner    string   `json:"owner,omitempty"`
	Name     string   `json:"name,omitempty"`
	Handle   string   `json:"handle,omitempty"`
	Country  string   `json:"country,omitempty"`
	First    string   `json:"first,omitempty"`
	Last     string   `json:"last,omitempty"`
	CIDRs    []string `json:"cidrs,omitempty"`
	Abuse    string   `json:"abuse,omitempty"`
	Created  string   `json:"created,omitempty"`
	Changed  string   `json:"changed,omitempty"`
	Registry string   `json:"registry,omitempty"`
}

func (c *rdapClient) ip(ctx context.Context, ip netip.Addr) (ipOwner, error) {
	server, err := c.serverForIP(ctx, ip)
	if err != nil || server == "" {
		return ipOwner{}, err
	}
	var o rdapObject
	if err := c.fetch(ctx, server+"ip/"+ip.String(), &o); errors.Is(err, errNotFound) {
		return ipOwner{}, nil
	} else if err != nil {
		return ipOwner{}, err
	}
	r := ipOwner{
		Found: true, Name: o.Name, Handle: o.Handle, Country: o.Country,
		First: o.StartAddress, Last: o.EndAddress,
		Abuse:    findRole(o.Entities, "abuse", "email"),
		Created:  o.event("registration"),
		Changed:  o.event("last changed"),
		Registry: registryName(o.Port43, server),
	}
	r.Owner = findRole(o.Entities, "registrant", "fn")
	if r.Owner == "" {
		for _, m := range o.Remarks {
			if strings.EqualFold(m.Title, "description") && len(m.Description) > 0 {
				r.Owner = m.Description[0]
				break
			}
		}
	}
	if r.Owner == "" {
		r.Owner = o.Name
	}
	first, err1 := parseRDAPAddr(o.StartAddress)
	last, err2 := parseRDAPAddr(o.EndAddress)
	if err1 == nil && err2 == nil {
		r.First, r.Last = first.String(), last.String()
		r.CIDRs = rangeToCIDRs(first, last)
	}
	if len(r.CIDRs) == 0 {
		for _, p := range o.CIDRs {
			r.CIDRs = append(r.CIDRs, fmt.Sprintf("%s/%d", p.V4+p.V6, p.Length))
		}
	}
	return r, nil
}

// Some registries write "192.0.2.0/24" or "192.0.2.0 " as an address.
func parseRDAPAddr(s string) (netip.Addr, error) {
	s, _, _ = strings.Cut(strings.TrimSpace(s), "/")
	return netip.ParseAddr(s)
}

// registryName names the regional registry. The server that finally answered
// can differ from the first one, because address blocks move between regions.
func registryName(port43, server string) string {
	text := strings.ToLower(port43)
	if text == "" {
		if u, err := url.Parse(server); err == nil {
			text = u.Host
		}
	}
	for _, r := range [][2]string{{"arin", "ARIN"}, {"ripe", "RIPE NCC"}, {"apnic", "APNIC"}, {"lacnic", "LACNIC"}, {"afrinic", "AFRINIC"}, {"registro.br", "NIC.br"}} {
		// "afrinic" also ends in "rinic", but none of the names contain another.
		if strings.Contains(text, r[0]) {
			return r[1]
		}
	}
	return text
}

// rangeToCIDRs covers first to last with as few networks as possible.
func rangeToCIDRs(first, last netip.Addr) []string {
	var out []string
	if first.BitLen() != last.BitLen() {
		return nil
	}
	for len(out) < 64 && first.IsValid() && !last.Less(first) {
		bits := first.BitLen()
		for bits > 0 {
			p := netip.PrefixFrom(first, bits-1)
			if p.Masked().Addr() != first || last.Less(lastAddr(p)) {
				break
			}
			bits--
		}
		p := netip.PrefixFrom(first, bits)
		out = append(out, p.String())
		first = lastAddr(p).Next()
	}
	return out
}

func lastAddr(p netip.Prefix) netip.Addr {
	b := p.Masked().Addr().AsSlice()
	for i := p.Bits(); i < len(b)*8; i++ {
		b[i/8] |= 0x80 >> (i % 8)
	}
	a, _ := netip.AddrFromSlice(b)
	return a
}

type registration struct {
	Domain    string   `json:"domain"`    // the registered domain, without subdomains
	Supported bool     `json:"supported"` // false if the TLD has no RDAP server
	TLD       string   `json:"tld"`
	Found     bool     `json:"found"`
	Registrar string   `json:"registrar,omitempty"`
	IANAID    string   `json:"ianaId,omitempty"`
	Abuse     string   `json:"abuse,omitempty"`
	Created   string   `json:"created,omitempty"`
	Changed   string   `json:"changed,omitempty"`
	Expires   string   `json:"expires,omitempty"`
	Status    []string `json:"status,omitempty"`
	Signed    *bool    `json:"signed,omitempty"`
}

func (c *rdapClient) domain(ctx context.Context, domain string) (registration, error) {
	r := registration{Domain: domain, TLD: domain[strings.LastIndex(domain, ".")+1:]}
	server, err := c.serverForTLD(ctx, r.TLD)
	if err != nil || server == "" {
		return r, err
	}
	r.Supported = true
	var o rdapObject
	if err := c.fetch(ctx, server+"domain/"+domain, &o); errors.Is(err, errNotFound) {
		return r, nil
	} else if err != nil {
		return r, err
	}
	r.Found = true
	r.Registrar = findRole(o.Entities, "registrar", "fn")
	for _, e := range o.Entities {
		for _, role := range e.Roles {
			if role != "registrar" {
				continue
			}
			if r.Registrar == "" {
				r.Registrar = e.Handle
			}
			if r.Abuse == "" {
				r.Abuse = findRole(e.Entities, "abuse", "email")
			}
			for _, id := range e.PublicIDs {
				if strings.Contains(id.Type, "IANA") {
					r.IANAID = id.ID
				}
			}
		}
	}
	r.Created, r.Changed, r.Expires = o.event("registration"), o.event("last changed"), o.event("expiration")
	r.Status = o.Status
	if o.SecureDNS != nil {
		r.Signed = o.SecureDNS.Signed
	}
	return r, nil
}

// registeredDomain cuts www.example.co.uk down to example.co.uk. Suffixes run
// by companies, such as github.io, are ordinary registered domains here.
func registeredDomain(domain string) string {
	suffix, icann := publicsuffix.PublicSuffix(domain)
	for !icann {
		_, rest, ok := strings.Cut(suffix, ".")
		if !ok {
			break
		}
		suffix, icann = publicsuffix.PublicSuffix(rest)
	}
	if domain == suffix {
		return domain
	}
	left := strings.TrimSuffix(domain, "."+suffix)
	return left[strings.LastIndex(left, ".")+1:] + "." + suffix
}
