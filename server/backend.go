package main

import (
	"fmt"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"
)

// backend holds what the API needs between requests.
type backend struct {
	trusted []netip.Prefix // proxies whose X-Forwarded-For is believed
	limit   *limiter
	// Lookup asks other servers, so it is counted separately. One lookup takes
	// up to three requests.
	lookupLimit *limiter
	lookups     *lookups
	names       hostNames // from the command line
}

func newBackend(trusted string) (*backend, error) {
	b := &backend{limit: newLimiter(60, time.Minute), lookupLimit: newLimiter(90, time.Minute)}
	for _, s := range strings.Split(trusted, ",") {
		if s = strings.TrimSpace(s); s == "" {
			continue
		}
		p, err := netip.ParsePrefix(s)
		if err != nil {
			return nil, fmt.Errorf("trusted proxies: %w", err)
		}
		b.trusted = append(b.trusted, p.Masked())
	}
	return b, nil
}

func (b *backend) isTrusted(ip netip.Addr) bool {
	for _, p := range b.trusted {
		if p.Contains(ip) {
			return true
		}
	}
	return false
}

// clientIP returns the visitor's address. Anyone can send an X-Forwarded-For
// header, so it only counts when the request comes from a trusted proxy. Each
// proxy adds the address it saw at the end, so the list is read from the end
// until the first address that is not a trusted proxy.
func (b *backend) clientIP(r *http.Request) netip.Addr {
	remote, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil {
		return netip.Addr{}
	}
	ip := remote.Addr().Unmap().WithZone("")
	list := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
	for i := len(list) - 1; i >= 0 && b.isTrusted(ip); i-- {
		next, err := netip.ParseAddr(strings.TrimSpace(list[i]))
		if err != nil {
			break
		}
		ip = next.Unmap().WithZone("")
	}
	return ip
}

// limited refuses visitors who send too many requests.
func (b *backend) limited(next http.HandlerFunc) http.HandlerFunc {
	return b.limitedBy(b.limit, next)
}

func (b *backend) lookupLimited(next http.HandlerFunc) http.HandlerFunc {
	return b.limitedBy(b.lookupLimit, next)
}

func (b *backend) limitedBy(l *limiter, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !l.allow(b.clientIP(r)) {
			w.Header().Set("Retry-After", "60")
			http.Error(w, "Too many requests. Try again in a minute.", http.StatusTooManyRequests)
			return
		}
		next(w, r)
	}
}

// limiter allows each visitor a number of requests per period. An IPv6 visitor
// usually has a whole /64, so that counts as one.
type limiter struct {
	mu     sync.Mutex
	max    int
	period time.Duration
	start  time.Time
	counts map[netip.Prefix]int
	now    func() time.Time // replaced in tests
}

func newLimiter(max int, period time.Duration) *limiter {
	return &limiter{max: max, period: period, counts: map[netip.Prefix]int{}, now: time.Now}
}

func (l *limiter) allow(ip netip.Addr) bool {
	if !ip.IsValid() {
		return false
	}
	bits := 32
	if ip.Is6() {
		bits = 64
	}
	key := netip.PrefixFrom(ip, bits).Masked()
	l.mu.Lock()
	defer l.mu.Unlock()
	// All counts start again together, which also keeps the map small.
	if now := l.now(); now.Sub(l.start) >= l.period {
		l.start = now
		clear(l.counts)
	}
	l.counts[key]++
	return l.counts[key] <= l.max
}
