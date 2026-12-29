#!/usr/bin/env python3
"""Rebuilds tools/timezones/places.js from GeoNames data (CC BY 4.0).

Usage: make-places.py cities15000.txt admin1CodesASCII.txt > places.js
Both files come from https://download.geonames.org/export/dump/
Kept: larger cities, all capitals, and the biggest place in every time zone
and in every US, Canadian and Australian state or province.
"""
import csv
import json
import sys

STATES = {"US", "CA", "AU"}
csv.field_size_limit(10**7)

with open(sys.argv[2], encoding="utf-8") as f:
    admin = {r[0]: r[1] for r in csv.reader(f, delimiter="\t", quoting=csv.QUOTE_NONE)}

rows = []
with open(sys.argv[1], encoding="utf-8") as f:
    for r in csv.reader(f, delimiter="\t", quoting=csv.QUOTE_NONE):
        # PPLX is a part of a city; PPLH, PPLQ and PPLW no longer exist.
        if r[7] in ("PPLX", "PPLH", "PPLQ", "PPLW"):
            continue
        rows.append(dict(name=r[1], plain=r[2], kind=r[7], cc=r[8], state=r[10], pop=int(r[14]), zone=r[17]))
rows.sort(key=lambda r: -r["pop"])

seen, out = set(), []
for r in rows:
    marks = {("zone", r["zone"])}
    if r["cc"] in STATES:
        marks.add(("state", r["cc"], r["state"]))
    big = r["pop"] >= (120_000 if r["cc"] in STATES else 250_000)
    if big or r["kind"] == "PPLC" or marks - seen:
        out.append(r)
    seen |= marks

zones = sorted({r["zone"] for r in out})
print("// Made by dev/make-places.py from GeoNames (https://www.geonames.org), CC BY 4.0.")
print("// Do not edit by hand.")
print("export const ZONES = " + json.dumps(zones, separators=(",", ":")) + ";")
print("// name, country code, index in ZONES, state or province; biggest first")
print("export const PLACES = [")
for r in out:
    row = [r["name"], r["cc"], zones.index(r["zone"])]
    if r["cc"] in STATES:
        row.append(admin.get(f"{r['cc']}.{r['state']}", ""))
    print(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + ",")
print("];")
