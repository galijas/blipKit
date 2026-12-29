package main

import (
	"errors"
	"io/fs"
	"log"
	"net/netip"
	"path/filepath"

	"github.com/oschwald/maxminddb-golang/v2"
)

// geoDB reads the DB-IP Lite files that scripts/update-ip-database.sh puts in
// the data folder. Either may be missing.
type geoDB struct{ city, asn *maxminddb.Reader }

type geoInfo struct {
	Reserved  string `json:"reserved,omitempty"` // set for addresses that are not public
	Available bool   `json:"available"`          // false if no database is installed
	City      string `json:"city,omitempty"`
	Region    string `json:"region,omitempty"`
	Country   string `json:"country,omitempty"`
	ASN       uint   `json:"asn,omitempty"`
	ASName    string `json:"asName,omitempty"`
}

func openGeo(dir string) geoDB {
	open := func(name string) *maxminddb.Reader {
		db, err := maxminddb.Open(filepath.Join(dir, name))
		if errors.Is(err, fs.ErrNotExist) {
			log.Printf("no %s in %s: run scripts/update-ip-database.sh to show locations", name, dir)
			return nil
		}
		if err != nil {
			log.Printf("%s: %v", name, err)
			return nil
		}
		return db
	}
	return geoDB{city: open("city.mmdb"), asn: open("asn.mmdb")}
}

func (g geoDB) find(ip netip.Addr) geoInfo {
	info := geoInfo{Available: g.city != nil || g.asn != nil}
	type names struct {
		Names map[string]string `maxminddb:"names"`
	}
	if g.city != nil {
		var r struct {
			City         names   `maxminddb:"city"`
			Subdivisions []names `maxminddb:"subdivisions"`
			Country      names   `maxminddb:"country"`
		}
		if err := g.city.Lookup(ip).Decode(&r); err != nil {
			log.Print("city database: ", err)
		}
		info.City, info.Country = r.City.Names["en"], r.Country.Names["en"]
		if len(r.Subdivisions) > 0 {
			info.Region = r.Subdivisions[0].Names["en"]
		}
	}
	if g.asn != nil {
		var r struct {
			Number uint   `maxminddb:"autonomous_system_number"`
			Name   string `maxminddb:"autonomous_system_organization"`
		}
		if err := g.asn.Lookup(ip).Decode(&r); err != nil {
			log.Print("ASN database: ", err)
		}
		info.ASN, info.ASName = r.Number, r.Name
	}
	return info
}
