#!/usr/bin/env bash
# Downloads the free DB-IP Lite databases (https://db-ip.com, CC BY 4.0) that
# Lookup uses for location and network. A new version appears every month.
# Usage: update-ip-database.sh [data folder]. Restart the server afterwards.
set -euo pipefail

dir=${1:-$(cd "$(dirname "$0")/.." && pwd)/data}
mkdir -p "$dir"
# Left behind if the server was switched off during an earlier download.
find "$dir" -maxdepth 1 -name '.update.*' -mmin +120 -exec rm -rf {} +
tmp=$(mktemp -d "$dir/.update.XXXXXX")
trap 'rm -rf "$tmp"' EXIT

this_month=$(date -u +%Y-%m)
last_month=$(date -u -d "$this_month-01 -1 day" +%Y-%m) # used until the new file is out

for kind in city asn; do
  for month in "$this_month" "$last_month"; do
    if curl -fsSL --retry 3 --connect-timeout 15 --max-time 900 -o "$tmp/$kind.gz" \
      "https://download.db-ip.com/free/dbip-$kind-lite-$month.mmdb.gz"; then
      break
    fi
    rm -f "$tmp/$kind.gz"
  done
  [ -s "$tmp/$kind.gz" ] || { echo "Could not download the $kind database" >&2; exit 1; }
  gunzip "$tmp/$kind.gz"
  # Every file of this kind has this marker near its end.
  tail -c 131072 "$tmp/$kind" | grep -aq 'MaxMind.com' || { echo "The $kind database is damaged" >&2; exit 1; }
done
# Replace the old files only when both new ones are complete.
for kind in city asn; do
  chmod 644 "$tmp/$kind"
  mv "$tmp/$kind" "$dir/$kind.mmdb"
done
echo "IP databases updated in $dir"
