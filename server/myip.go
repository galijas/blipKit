package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/netip"
	"strings"
)

var sharedSpace = netip.MustParsePrefix("100.64.0.0/10") // used by providers (CGNAT)

// isLocal says whether an address cannot be a visitor's public one.
func isLocal(ip netip.Addr) bool {
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || sharedSpace.Contains(ip)
}

// plainIP answers with only the address, for curl and scripts.
func (b *backend) plainIP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	fmt.Fprintln(w, b.clientIP(r))
}

// myIP answers the What's My IP page. It also names the two extra hosts that
// the page asks to find the visitor's IPv4 and IPv6 addresses separately.
func (b *backend) myIP(cfg Config, hasLookup bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ip := b.clientIP(r)
		sendJSON(w, map[string]any{
			"ip":       ip,
			"local":    isLocal(ip),
			"ipv4Host": cfg.IPv4Host,
			"ipv6Host": cfg.IPv6Host,
			"lookup":   hasLookup, // whether to link to the Lookup tool
		})
	}
}

func sendJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Print(err)
	}
}

// wantsText recognises command line programs, which get plain text instead of
// a web page.
func wantsText(r *http.Request) bool {
	if strings.Contains(r.Header.Get("Accept"), "text/html") {
		return false
	}
	agent := strings.ToLower(r.UserAgent())
	for _, name := range []string{"curl/", "wget/", "httpie/", "powershell/"} {
		if strings.Contains(agent, name) {
			return true
		}
	}
	return false
}

// ipHosts handles the IPv4-only and IPv6-only host names. They only answer
// with the address; the site itself is not served there.
func (b *backend) ipHosts(cfg Config, next http.Handler) http.Handler {
	if cfg.IPv4Host == "" && cfg.IPv6Host == "" {
		return next
	}
	plain := b.limited(b.plainIP)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, _ := strings.Cut(strings.ToLower(r.Host), ":")
		if host == "" || (host != cfg.IPv4Host && host != cfg.IPv6Host) {
			next.ServeHTTP(w, r)
			return
		}
		if r.URL.Path != "/" || (r.Method != "GET" && r.Method != "HEAD") {
			http.NotFound(w, r)
			return
		}
		// Only this site's own pages may read the answer in a browser.
		w.Header().Set("Access-Control-Allow-Origin", "https://"+cfg.Domain)
		plain(w, r)
	})
}
