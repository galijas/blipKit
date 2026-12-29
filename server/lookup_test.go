package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/miekg/dns"
)

func TestReserved(t *testing.T) {
	for _, s := range []string{"10.1.2.3", "172.31.0.1", "192.168.1.1", "100.64.0.1", "127.0.0.1", "169.254.169.254", "0.0.0.0", "224.0.0.1", "255.255.255.255", "203.0.113.5", "::1", "::", "fd00::1", "fe80::1", "ff02::1", "2001:db8::1", "::ffff:10.0.0.1", "64:ff9b::1"} {
		if reserved(netip.MustParseAddr(s)) == "" {
			t.Errorf("%s counts as public", s)
		}
	}
	for _, s := range []string{"8.8.8.8", "172.32.0.1", "100.128.0.1", "2001:4860:4860::8888", "2a00::1"} {
		if what := reserved(netip.MustParseAddr(s)); what != "" {
			t.Errorf("%s counts as reserved: %s", s, what)
		}
	}
}

func TestRegistriesCannotLeadToTheLocalNetwork(t *testing.T) {
	for _, s := range []string{"127.0.0.1:443", "169.254.169.254:443", "[::1]:443", "[::ffff:10.0.0.1]:443", "[fe80::1%eth0]:443"} {
		if publicOnly("tcp", s, nil) == nil {
			t.Errorf("%s was allowed", s)
		}
	}
	if err := publicOnly("tcp", "8.8.8.8:443", nil); err != nil {
		t.Error(err)
	}
	// The same through the real client: this test server is on 127.0.0.1.
	srv := httptest.NewTLSServer(http.NotFoundHandler())
	defer srv.Close()
	if _, err := newRDAP().http.Get(srv.URL); err == nil || !strings.Contains(err.Error(), "local address") {
		t.Errorf("got %v", err)
	}
	r := httptest.NewRequest("GET", "http://example.com/", nil)
	if httpsOnly(r, nil) == nil {
		t.Error("a redirect to http was followed")
	}
}

func TestCheckDomain(t *testing.T) {
	long := strings.Repeat("a", 64)
	for _, d := range []string{"example.com", "www.example.co.uk", "_dmarc.example.com", "xn--mnchen-3ya.de", "a-b.example.com"} {
		if err := checkDomain(d); err != nil {
			t.Errorf("%s: %v", d, err)
		}
	}
	for _, d := range []string{"", "com", "localhost", "printer.local", "x.internal", "router.home.arpa", "1.2.3.4", "a..com", ".com", "-a.com", "a-.com", long + ".com", "a b.com", "a/b.com", "exämple.com", "Example.com", strings.Repeat("abcdefg.", 40) + "com"} {
		if checkDomain(d) == nil {
			t.Errorf("%q was accepted", d)
		}
	}
}

func TestRegisteredDomain(t *testing.T) {
	for in, want := range map[string]string{
		"example.com": "example.com", "www.example.com": "example.com", "a.b.example.co.uk": "example.co.uk",
		"someone.github.io": "github.io", "co.uk": "co.uk", "x.y.unknowntld": "y.unknowntld",
	} {
		if got := registeredDomain(in); got != want {
			t.Errorf("%s: got %s, want %s", in, got, want)
		}
	}
}

func TestRangeToCIDRs(t *testing.T) {
	for _, c := range []struct{ first, last, want string }{
		{"192.0.2.0", "192.0.2.255", "192.0.2.0/24"},
		{"192.0.2.0", "192.0.3.127", "192.0.2.0/24 192.0.3.0/25"},
		{"192.0.2.5", "192.0.2.5", "192.0.2.5/32"},
		{"0.0.0.0", "255.255.255.255", "0.0.0.0/0"},
		{"2001:db8::", "2001:db8:ffff:ffff:ffff:ffff:ffff:ffff", "2001:db8::/32"},
		{"192.0.2.9", "192.0.2.1", ""},
		{"192.0.2.9", "2001:db8::", ""},
	} {
		got := strings.Join(rangeToCIDRs(netip.MustParseAddr(c.first), netip.MustParseAddr(c.last)), " ")
		if got != c.want {
			t.Errorf("%s-%s: got %q, want %q", c.first, c.last, got, c.want)
		}
	}
}

// fakeRegistry plays both IANA and a registry.
func fakeRegistry(t *testing.T, answers map[string]string) *rdapClient {
	t.Helper()
	var srv *httptest.Server
	srv = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/iana/ipv4.json":
			fmt.Fprintf(w, `{"services":[[["198.0.0.0/8"],["https://wrong.example/"]],[["198.40.0.0/16"],["http://plain.example/","%s/r"]]]}`, srv.URL)
		case "/iana/dns.json":
			fmt.Fprintf(w, `{"services":[[["com","net"],["%s/r/"]]]}`, srv.URL)
		default:
			a, ok := answers[strings.TrimPrefix(r.URL.Path, "/r/")]
			if !ok {
				http.NotFound(w, r)
				return
			}
			if a == "broken" {
				http.Error(w, "no", 500)
				return
			}
			fmt.Fprint(w, a)
		}
	}))
	t.Cleanup(srv.Close)
	c := newRDAP()
	c.iana, c.http = srv.URL+"/iana/", srv.Client()
	return c
}

func TestIPOwner(t *testing.T) {
	c := fakeRegistry(t, map[string]string{
		"ip/198.40.1.1": `{"handle":"NET-1","name":"EXAMPLE-NET","startAddress":"198.40.0.0","endAddress":"198.40.255.255","port43":"whois.arin.net",
			"events":[{"eventAction":"registration","eventDate":"2001-02-03T00:00:00Z"}],
			"entities":[{"roles":["registrant"],"vcardArray":["vcard",[["version",{},"text","4.0"],["fn",{},"text","Example Org"]]],
				"entities":[{"roles":["abuse"],"vcardArray":["vcard",[["fn",{},"text","Abuse"],["email",{},"text","abuse@example.com"]]]}]}]}`,
		"ip/198.40.1.2": `{"name":"BARE","startAddress":"198.40.0.0/16","endAddress":"x","remarks":[{"title":"description","description":["From the remarks"]}],"entities":[{"roles":["abuse"],"vcardArray":["vcard","odd"]}]}`,
		"ip/198.40.1.3": "broken",
	})
	ask := func(ip string) (ipOwner, error) { return c.ip(context.Background(), netip.MustParseAddr(ip)) }
	got, err := ask("198.40.1.1")
	want := ipOwner{Found: true, Owner: "Example Org", Name: "EXAMPLE-NET", Handle: "NET-1", First: "198.40.0.0", Last: "198.40.255.255", CIDRs: []string{"198.40.0.0/16"}, Abuse: "abuse@example.com", Created: "2001-02-03T00:00:00Z", Registry: "ARIN"}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v, %v", got, err)
	}
	if got, err := ask("198.40.1.2"); err != nil || got.Owner != "From the remarks" || got.Abuse != "" {
		t.Errorf("got %+v, %v", got, err)
	}
	if _, err := ask("198.40.1.3"); err == nil {
		t.Error("a broken registry gave no error")
	}
	if got, err := ask("198.40.1.4"); err != nil || got.Found {
		t.Errorf("unknown address: got %+v, %v", got, err)
	}
}

func TestRegistration(t *testing.T) {
	c := fakeRegistry(t, map[string]string{
		"domain/example.com": `{"status":["active"],"secureDNS":{"delegationSigned":true},
			"events":[{"eventAction":"expiration","eventDate":"2030-01-02T00:00:00Z"}],
			"entities":[{"roles":["registrant"],"vcardArray":["vcard",[["fn",{},"text","A Person"]]]},
				{"handle":"99","roles":["registrar"],"publicIds":[{"type":"IANA Registrar ID","identifier":"99"}],"vcardArray":["vcard",[["fn",{},"text","Example Registrar"]]],
				"entities":[{"roles":["abuse"],"vcardArray":["vcard",[["email",{},"text","abuse@example.net"]]]}]}]}`,
	})
	r, err := c.domain(context.Background(), "example.com")
	if err != nil || !r.Found || r.Registrar != "Example Registrar" || r.IANAID != "99" || r.Abuse != "abuse@example.net" || r.Expires == "" || r.Signed == nil || !*r.Signed {
		t.Errorf("got %+v, %v", r, err)
	}
	if s := fmt.Sprintf("%+v", r); strings.Contains(s, "A Person") {
		t.Error("the owner's name is passed on")
	}
	if r, err := c.domain(context.Background(), "free.com"); err != nil || r.Found || !r.Supported {
		t.Errorf("free domain: %+v, %v", r, err)
	}
	if r, err := c.domain(context.Background(), "example.de"); err != nil || r.Supported || r.TLD != "de" {
		t.Errorf("TLD without RDAP: %+v, %v", r, err)
	}
}

// fakeDNS answers from a list of records in zone file format.
func fakeDNS(t *testing.T, zone ...string) *dnsClient {
	t.Helper()
	var all []dns.RR
	names := map[string]bool{}
	for _, line := range zone {
		rr, err := dns.NewRR(line)
		if err != nil {
			t.Fatal(err)
		}
		all = append(all, rr)
		names[rr.Header().Name] = true
	}
	handler := dns.HandlerFunc(func(w dns.ResponseWriter, q *dns.Msg) {
		m := new(dns.Msg)
		m.SetReply(q)
		name, kind := q.Question[0].Name, q.Question[0].Qtype
		if strings.HasPrefix(name, "broken.") && kind == dns.TypeTXT {
			m.Rcode = dns.RcodeServerFailure
			w.WriteMsg(m)
			return
		}
		if !names[name] {
			m.Rcode = dns.RcodeNameError
		}
		for range 3 { // follow aliases
			for _, rr := range all {
				if rr.Header().Name == name && rr.Header().Rrtype == kind {
					m.Answer = append(m.Answer, rr)
				} else if c, ok := rr.(*dns.CNAME); ok && rr.Header().Name == name {
					m.Answer = append(m.Answer, rr)
					name = c.Target
				}
			}
			if n := len(m.Answer); n > 0 && m.Answer[n-1].Header().Rrtype == kind {
				break
			}
		}
		if _, udp := w.RemoteAddr().(*net.UDPAddr); udp {
			m.Truncate(512)
		}
		w.WriteMsg(m)
	})
	pc, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ln, err := net.Listen("tcp", pc.LocalAddr().String())
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range []*dns.Server{{PacketConn: pc, Handler: handler}, {Listener: ln, Handler: handler}} {
		ready := make(chan struct{})
		s.NotifyStartedFunc = func() { close(ready) }
		go s.ActivateAndServe()
		<-ready
		t.Cleanup(func() { s.Shutdown() })
	}
	return &dnsClient{servers: []string{pc.LocalAddr().String()}}
}

func TestDNSRecords(t *testing.T) {
	long := strings.Repeat("x", 250)
	c := fakeDNS(t,
		"example.com. 300 IN A 198.51.100.1",
		"example.com. 300 IN AAAA 2001:db8::1",
		"example.com. 300 IN MX 20 b.example.com.",
		"example.com. 300 IN MX 10 z.example.com.",
		"example.com. 300 IN NS ns1.example.net.",
		`example.com. 300 IN TXT "`+long+`" "`+long+`" "`+long+`"`,
		`example.com. 300 IN CAA 0 issue "ca.example"`,
		"example.com. 300 IN SOA ns1.example.net. admin.example.com. 7 1 1 1 1",
		"www.example.com. 300 IN CNAME cdn.example.org.",
		"cdn.example.org. 300 IN A 198.51.100.9",
		`cdn.example.org. 300 IN TXT "not ours"`,
		"broken.example.com. 300 IN A 198.51.100.2",
		"nomail.example.com. 300 IN MX 0 .",
		"_sip._tcp.example.com. 300 IN SRV 20 0 5060 c.example.com.",
		"_sip._tcp.example.com. 300 IN SRV 10 5 5060 b.example.com.",
		"_sip._tcp.example.com. 300 IN SRV 10 60 5061 a.example.com.",
		"_none._tcp.example.com. 300 IN SRV 0 0 0 .",
		"_alias._tcp.example.com. 300 IN CNAME _sip._tcp.example.com.",
		"plain.example.com. 300 IN SRV 1 1 1 a.example.com.",
	)
	text := func(name string) string {
		d, err := c.domain(context.Background(), name)
		if err != nil {
			t.Fatal(err)
		}
		out := []string{fmt.Sprint(d.Exists, " ", d.Zone, " ", d.Failed)}
		for _, r := range d.Records {
			out = append(out, r.Type+" "+r.Value)
		}
		return strings.Join(out, "\n")
	}
	const zone = "\nNS ns1.example.net\n"
	const soa = "SOA ns1.example.net admin.example.com, serial 7"
	for name, want := range map[string]string{
		// The long text only fits in an answer over TCP.
		"example.com": "true example.com []\nA 198.51.100.1\nAAAA 2001:db8::1\nMX 10 z.example.com\nMX 20 b.example.com" + zone +
			"TXT " + strings.Repeat(long, 3) + "\nCAA 0 issue \"ca.example\"\n" + soa,
		"www.example.com":         "true example.com []\nCNAME cdn.example.org\nA 198.51.100.9" + zone + soa,
		"broken.example.com":      "true example.com [TXT]\nA 198.51.100.2" + zone + soa,
		"nomail.example.com":      "true example.com []\nMX 0 . (accepts no mail)" + zone + soa,
		"_sip._tcp.example.com":   "true example.com []\nSRV 10 60 5061 a.example.com\nSRV 10 5 5060 b.example.com\nSRV 20 0 5060 c.example.com" + zone + soa,
		"_none._tcp.example.com":  "true example.com []\nSRV 0 0 0 . (service not offered)" + zone + soa,
		"_alias._tcp.example.com": "true example.com []\nSRV 10 60 5061 a.example.com\nSRV 10 5 5060 b.example.com\nSRV 20 0 5060 c.example.com\nCNAME _sip._tcp.example.com" + zone + soa,
		// Only names that start with an underscore are asked for services.
		"plain.example.com": "true example.com []" + zone + soa,
		"nothing.example":   "false  []",
	} {
		if got := text(name); got != want {
			t.Errorf("%s:\n%s\nwant:\n%s", name, got, want)
		}
	}
}

func TestReverseNames(t *testing.T) {
	c := fakeDNS(t,
		"1.100.51.198.in-addr.arpa. 60 IN PTR real.example.com.",
		"1.100.51.198.in-addr.arpa. 60 IN PTR fake.example.com.",
		"1.100.51.198.in-addr.arpa. 60 IN PTR router.lan.",
		"real.example.com. 60 IN A 198.51.100.1",
		"fake.example.com. 60 IN A 198.51.100.7",
		"router.lan. 60 IN A 198.51.100.1")
	got, err := c.reverse(context.Background(), netip.MustParseAddr("198.51.100.1"))
	want := []reverseName{{"real.example.com", true}, {"fake.example.com", false}, {"router.lan", false}}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v, %v", got, err)
	}
	if got, err := c.reverse(context.Background(), netip.MustParseAddr("198.51.100.2")); err != nil || len(got) != 0 {
		t.Errorf("no name: got %+v, %v", got, err)
	}
}

func TestCache(t *testing.T) {
	var clock atomic.Int64
	c := newCache(2, 2)
	c.now = func() time.Time { return time.Unix(1000+clock.Load(), 0) }
	var calls atomic.Int32
	ask := func(key string, err error) (any, error) {
		return c.get(context.Background(), key, time.Minute, func(context.Context) (any, error) { return calls.Add(1), err })
	}
	ask("a", nil)
	if v, _ := ask("a", nil); v != int32(1) {
		t.Error("asked twice")
	}
	clock.Store(61)
	if v, _ := ask("a", nil); v != int32(2) {
		t.Error("an old answer was used")
	}
	ask("b", errors.New("down"))
	if _, err := ask("b", nil); err == nil {
		t.Error("asked again right after a failure")
	}
	clock.Store(61 + 21)
	if _, err := ask("b", nil); err != nil {
		t.Error("a failure was kept too long")
	}
	for i := range 10 {
		ask(fmt.Sprint(i), nil)
	}
	if len(c.entries) > 2 {
		t.Errorf("the cache grew to %d", len(c.entries))
	}

	// Several visitors, one request; one of them leaves early.
	c = newCache(10, 2)
	calls.Store(0)
	release := make(chan struct{})
	slow := func(context.Context) (any, error) { calls.Add(1); <-release; return "ok", nil }
	left, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := c.get(left, "x", time.Minute, slow); err == nil {
		t.Error("did not stop waiting")
	}
	done := make(chan any, 3)
	for range 3 {
		go func() { v, _ := c.get(context.Background(), "x", time.Minute, slow); done <- v }()
	}
	close(release)
	for range 3 {
		if <-done != "ok" {
			t.Error("wrong answer")
		}
	}
	if calls.Load() != 1 {
		t.Errorf("%d requests", calls.Load())
	}
}

func TestLookupAPI(t *testing.T) {
	b := testBackend(t)
	b.lookups.dns = fakeDNS(t, "example.com. 300 IN A 198.51.100.1")
	b.lookups.rdap = fakeRegistry(t, map[string]string{"ip/198.40.1.1": "broken"})
	site, err := newSite("..", b)
	if err != nil {
		t.Fatal(err)
	}
	post := func(path, body, kind string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "/api/lookup/"+path, strings.NewReader(body))
		r.RemoteAddr = "198.40.9.9:1"
		r.Header.Set("Content-Type", kind)
		w := httptest.NewRecorder()
		site.ServeHTTP(w, r)
		return w
	}
	const js = "application/json"
	for _, c := range []struct {
		path, body, kind string
		status           int
		contains         string
	}{
		{"dns", `{"q":"Example.com."}`, js, 200, "198.51.100.1"},
		{"dns", `{"q":"example.com"}`, "text/plain", 400, "Enter a domain"},
		{"dns", `{"q":"printer.local"}`, js, 400, "reserved for local"},
		{"dns", `{"q":"` + strings.Repeat("a", 2000) + `"}`, js, 400, "Enter a domain"},
		{"owner", `{"q":"198.40.1.1"}`, js, 502, "Could not get an answer"},
		{"owner", `{"q":"10.0.0.1"}`, js, 200, "private address"},
		{"reverse", `{"q":"192.168.1.1"}`, js, 200, "private address"},
		{"owner", `{"q":"fe80::1%eth0"}`, js, 400, "not a valid"},
		{"owner", `{"q":"example.com"}`, js, 400, "not a valid"},
		{"location", `{"q":"198.40.1.1"}`, js, 200, `"available":false`},
		{"registration", `{"q":"www.example.net"}`, js, 200, `"domain":"example.net"`},
	} {
		w := post(c.path, c.body, c.kind)
		if w.Code != c.status || !strings.Contains(w.Body.String(), c.contains) {
			t.Errorf("%s %.40s: got %d %s", c.path, c.body, w.Code, w.Body)
		}
	}
	if w := ask(site, "/api/lookup/dns?q=example.com", "198.40.9.9:1", "", ""); w.Code != 404 && w.Code != 405 {
		t.Errorf("GET: got %d", w.Code)
	}
	var last int
	for range b.lookupLimit.max {
		last = post("dns", `{"q":"x"}`, js).Code
	}
	if last != 429 {
		t.Errorf("no limit: got %d", last)
	}
}
