// Command blipkit serves the site: its pages and its small API.
package main

import (
	"flag"
	"log"
	"net/http"
	"path/filepath"
	"time"
)

func main() {
	root := flag.String("root", ".", "folder that contains site.config.json, web/, tools/ and content/")
	listen := flag.String("listen", "127.0.0.1:8080", "address to listen on")
	dev := flag.Bool("dev", false, "reload config and pages on every request")
	trusted := flag.String("trusted-proxies", "127.0.0.0/8,::1/128", "networks of reverse proxies whose X-Forwarded-For header is believed")
	data := flag.String("data", "", "folder with the IP location databases (default: data/ in the root folder)")
	resolv := flag.String("resolv-conf", "/etc/resolv.conf", "file that names the DNS servers to ask")
	var names hostNames
	flag.StringVar(&names.domain, "domain", "", "name of the site; replaces domain, ipv4Host and ipv6Host in site.config.json")
	flag.StringVar(&names.ipv4Host, "ipv4-host", "", "name with only an IPv4 address, used with -domain")
	flag.StringVar(&names.ipv6Host, "ipv6-host", "", "name with only an IPv6 address, used with -domain")
	flag.Parse()
	if *data == "" {
		*data = filepath.Join(*root, "data")
	}

	api, err := newBackend(*trusted)
	if err != nil {
		log.Fatal(err)
	}
	api.names = names
	if api.lookups, err = newLookups(*data, *resolv); err != nil {
		log.Fatal(err)
	}
	site, err := newSite(*root, api)
	if err != nil {
		log.Fatal(err)
	}
	if *dev {
		site = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			fresh, err := newSite(*root, api)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			fresh.ServeHTTP(w, r)
		})
	}
	srv := &http.Server{
		Addr:              *listen,
		Handler:           site,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}
	log.Printf("listening on http://%s", *listen)
	log.Fatal(srv.ListenAndServe())
}
