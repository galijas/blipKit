package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"mime"
	"net/http"
	"net/netip"
	"regexp"
	"strings"
	"time"
)

// lookups answers the Lookup page. Every part has its own address, so a slow
// registry does not hold up the rest.
type lookups struct {
	geo     geoDB
	rdap    *rdapClient
	dns     *dnsClient
	answers *cache
}

func newLookups(dataDir, resolvConf string) (*lookups, error) {
	d, err := newDNS(resolvConf)
	if err != nil {
		return nil, err
	}
	return &lookups{geo: openGeo(dataDir), rdap: newRDAP(), dns: d, answers: newCache(5000, 30)}, nil
}

var (
	domainLabel = regexp.MustCompile(`^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$`)
	letter      = regexp.MustCompile(`[a-z]`)
)

func checkDomain(d string) error {
	labels := strings.Split(d, ".")
	if len(d) > 253 || len(labels) < 2 || !letter.MatchString(labels[len(labels)-1]) {
		return errors.New("Enter a domain such as example.com.")
	}
	for _, l := range labels {
		if !domainLabel.MatchString(l) {
			return errors.New("Enter a domain such as example.com.")
		}
	}
	if isLocalName(d) {
		return errors.New("This name is reserved for local networks or examples, so it has no public records.")
	}
	return nil
}

func (l *lookups) register(mux *http.ServeMux, b *backend) {
	onIP := func(path string, ttl time.Duration, find func(context.Context, netip.Addr) (any, error)) {
		mux.HandleFunc("POST /api/lookup/"+path, b.lookupLimited(func(w http.ResponseWriter, r *http.Request) {
			ip, err := netip.ParseAddr(question(w, r))
			if err != nil || ip.Zone() != "" {
				sendError(w, http.StatusBadRequest, "This is not a valid IP address.")
				return
			}
			ip = ip.Unmap()
			if what := reserved(ip); what != "" {
				sendJSON(w, geoInfo{Reserved: what})
				return
			}
			l.answer(w, r, path+" "+ip.String(), ttl, func(ctx context.Context) (any, error) { return find(ctx, ip) })
		}))
	}
	onDomain := func(path string, ttl time.Duration, key func(string) string, find func(context.Context, string) (any, error)) {
		mux.HandleFunc("POST /api/lookup/"+path, b.lookupLimited(func(w http.ResponseWriter, r *http.Request) {
			d := strings.TrimSuffix(strings.ToLower(question(w, r)), ".")
			if err := checkDomain(d); err != nil {
				sendError(w, http.StatusBadRequest, err.Error())
				return
			}
			d = key(d)
			l.answer(w, r, path+" "+d, ttl, func(ctx context.Context) (any, error) { return find(ctx, d) })
		}))
	}
	onIP("location", time.Hour, func(_ context.Context, ip netip.Addr) (any, error) { return l.geo.find(ip), nil })
	onIP("owner", 12*time.Hour, func(ctx context.Context, ip netip.Addr) (any, error) { return l.rdap.ip(ctx, ip) })
	onIP("reverse", 5*time.Minute, func(ctx context.Context, ip netip.Addr) (any, error) {
		names, err := l.dns.reverse(ctx, ip)
		return map[string]any{"names": names}, err
	})
	same := func(d string) string { return d }
	onDomain("dns", time.Minute, same, func(ctx context.Context, d string) (any, error) { return l.dns.domain(ctx, d) })
	onDomain("registration", 6*time.Hour, registeredDomain, func(ctx context.Context, d string) (any, error) { return l.rdap.domain(ctx, d) })
}

// question reads {"q": "..."}. It is sent in the body so that it does not end
// up in access logs. Asking for JSON also stops other sites from using this
// API through their visitors, because browsers check with us first.
func question(w http.ResponseWriter, r *http.Request) string {
	if t, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); t != "application/json" {
		return ""
	}
	var in struct{ Q string }
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&in) != nil {
		return ""
	}
	return in.Q
}

func (l *lookups) answer(w http.ResponseWriter, r *http.Request, key string, ttl time.Duration, find func(context.Context) (any, error)) {
	v, err := l.answers.get(r.Context(), key, ttl, find)
	if err == nil {
		sendJSON(w, v)
		return
	}
	if r.Context().Err() != nil {
		return // the visitor left
	}
	// The log says which kind of lookup failed, not what was looked up.
	kind, _, _ := strings.Cut(key, " ")
	if errors.Is(err, context.DeadlineExceeded) {
		log.Printf("lookup %s: timed out", kind)
		sendError(w, http.StatusGatewayTimeout, "No answer in time. Try again later.")
		return
	}
	log.Printf("lookup %s failed", kind)
	sendError(w, http.StatusBadGateway, "Could not get an answer. Try again later.")
}

func sendError(w http.ResponseWriter, status int, text string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]string{"error": text})
}
