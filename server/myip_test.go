package main

import (
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
	"time"
)

func TestClientIP(t *testing.T) {
	b := testBackend(t)
	for _, c := range []struct{ name, remote, forwarded, want string }{
		{"direct", "203.0.113.5:1234", "", "203.0.113.5"},
		{"direct IPv6", "[2001:db8::5]:1234", "", "2001:db8::5"},
		{"faked header", "203.0.113.5:1234", "198.51.100.1", "203.0.113.5"},
		{"proxy", "127.0.0.1:1234", "203.0.113.5", "203.0.113.5"},
		{"proxy over IPv6", "[::1]:1234", "2001:db8::5", "2001:db8::5"},
		{"faked header through the proxy", "127.0.0.1:1234", "198.51.100.1, 203.0.113.5", "203.0.113.5"},
		{"faked local address through the proxy", "127.0.0.1:1234", "127.0.0.1, 203.0.113.5", "203.0.113.5"},
		{"two proxies", "127.0.0.1:1234", "203.0.113.5, 127.0.0.2", "203.0.113.5"},
		{"nonsense from the proxy", "127.0.0.1:1234", "203.0.113.5, <b>", "127.0.0.1"},
		{"local use", "127.0.0.1:1234", "", "127.0.0.1"},
		{"IPv4 inside IPv6", "[::ffff:203.0.113.5]:1234", "", "203.0.113.5"},
		{"zone removed", "[fe80::1%eth0]:1234", "", "fe80::1"},
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = c.remote
		if c.forwarded != "" {
			r.Header.Set("X-Forwarded-For", c.forwarded)
		}
		if got := b.clientIP(r).String(); got != c.want {
			t.Errorf("%s: got %s, want %s", c.name, got, c.want)
		}
	}
}

func TestClientIPWithSeveralHeaders(t *testing.T) {
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "127.0.0.1:1"
	r.Header.Add("X-Forwarded-For", "198.51.100.1")
	r.Header.Add("X-Forwarded-For", "203.0.113.5")
	if got := testBackend(t).clientIP(r).String(); got != "203.0.113.5" {
		t.Errorf("got %s", got)
	}
}

func TestLimiter(t *testing.T) {
	now := time.Unix(1000, 0)
	l := newLimiter(2, time.Minute)
	l.now = func() time.Time { return now }
	ok := func(ip string) bool { return l.allow(netip.MustParseAddr(ip)) }
	if !ok("203.0.113.5") || !ok("203.0.113.5") || ok("203.0.113.5") {
		t.Error("the third request should be refused")
	}
	if !ok("203.0.113.6") {
		t.Error("another visitor was refused")
	}
	if !ok("2001:db8::1") || !ok("2001:db8::2") || ok("2001:db8::3") {
		t.Error("one IPv6 /64 should count as one visitor")
	}
	now = now.Add(time.Minute)
	if !ok("203.0.113.5") {
		t.Error("still refused after a minute")
	}
	if l.allow(netip.Addr{}) {
		t.Error("an unknown address was let through")
	}
}

const hostsConfig = `{"name":"x","domain":"example.com","ipv4Host":"ipv4.example.com","ipv6Host":"ipv6.example.com",
	"colours":{"accentLight":"#000000","accentDark":"#ffffff"},"tools":["demo"]}`

func ask(h http.Handler, url, remote, agent, accept string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("GET", url, nil)
	r.RemoteAddr = remote
	r.Header.Set("User-Agent", agent)
	r.Header.Set("Accept", accept)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestAddressHosts(t *testing.T) {
	site, err := newSite(makeRoot(t, hostsConfig), testBackend(t))
	if err != nil {
		t.Fatal(err)
	}
	w := ask(site, "http://ipv4.example.com/", "203.0.113.5:1", "Mozilla/5.0", "*/*")
	if w.Code != 200 || w.Body.String() != "203.0.113.5\n" {
		t.Errorf("got %d %q", w.Code, w.Body)
	}
	if o := w.Header().Get("Access-Control-Allow-Origin"); o != "https://example.com" {
		t.Errorf("allowed origin is %q", o)
	}
	if c := ask(site, "http://ipv6.example.com:443/demo", "[2001:db8::5]:1", "", "").Code; c != 404 {
		t.Errorf("a page on the address host: got %d", c)
	}
	main := ask(site, "http://example.com/demo", "203.0.113.5:1", "", "")
	if main.Code != 200 || main.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Error("the main site changed")
	}
	if p := main.Header().Get("Content-Security-Policy"); !strings.Contains(p, "connect-src 'self' https://ipv4.example.com https://ipv6.example.com;") {
		t.Errorf("policy: %s", p)
	}
}

func TestMyIPPage(t *testing.T) {
	b := testBackend(t)
	site, err := newSite("..", b)
	if err != nil {
		t.Fatal(err)
	}
	const from = "203.0.113.5:1"
	for _, agent := range []string{"curl/8.5.0", "Wget/1.21", "Mozilla/5.0 (Windows NT; en-US) WindowsPowerShell/5.1"} {
		if w := ask(site, "/myip", from, agent, "*/*"); w.Body.String() != "203.0.113.5\n" || !strings.HasPrefix(w.Header().Get("Content-Type"), "text/plain") {
			t.Errorf("%s: got %q", agent, w.Body)
		}
	}
	if w := ask(site, "/myip", from, "Mozilla/5.0", "text/html"); !strings.Contains(w.Body.String(), "<h1>") {
		t.Error("a browser did not get the page")
	}
	w := ask(site, "/api/myip", from, "", "")
	if want := `{"ip":"203.0.113.5","ipv4Host":"","ipv6Host":"","local":false,"lookup":true}`; strings.TrimSpace(w.Body.String()) != want {
		t.Errorf("got %s", w.Body)
	}
	if w.Header().Get("Cache-Control") != "no-store" {
		t.Error("an address may be cached")
	}
	for range b.limit.max {
		w = ask(site, "/api/myip", from, "", "")
	}
	if w.Code != 429 {
		t.Errorf("no limit: got %d", w.Code)
	}
}
