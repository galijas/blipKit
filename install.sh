#!/usr/bin/env bash
# Installs blipKit on Ubuntu 24.04 or 26.04, or updates it. Safe to run again.
# Usage: sudo ./install.sh [options]. See --help.
set -Eeuo pipefail

GO_VERSION=1.27.5
# shellcheck disable=SC2034 # used through ${!sum}
GO_SHA256_amd64=174b28eaedab04ef98bf14ee72d24122d14f66fcde618c76028b61d9f88fff91
# shellcheck disable=SC2034
GO_SHA256_arm64=6646f0fca41f88090aef3ebbfc2b93a80b33c329f16f8a140302809eea0ebbdb
CADDY_KEY=65760C51EDEA2017CEA2CA15155B6D79CA56EA34 # fingerprint of Caddy's package key

SOURCE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
APP=/opt/blipkit         # releases/<time>/ and "current", a link to the one in use
DATA=/var/lib/blipkit    # IP databases
CACHE=/var/cache/blipkit # Go, only used to compile
SETTINGS=/etc/blipkit/settings
CADDYFILE=/etc/caddy/Caddyfile
SITE_FILE=/etc/caddy/blipkit.caddy
UNITS=/etc/systemd/system
CADDY_RING=/usr/share/keyrings/caddy-stable-archive-keyring.gpg
CADDY_LIST=/etc/apt/sources.list.d/caddy-stable.list
CADDY_NOTE="# Added by install.sh of blipKit" # --uninstall only removes Caddy if this is there
# Every file outside $APP that an update can change.
FILES=("$SETTINGS" "$SITE_FILE" "$CADDYFILE" "$UNITS/blipkit.service" "$UNITS/blipkit-ip-database.service"
  "$UNITS/blipkit-ip-database.timer" "$UNITS/caddy.service.d/blipkit.conf")

# shellcheck source=deploy/secure.sh
. "$SOURCE/deploy/secure.sh"

usage() {
  cat <<'TEXT'
Usage: sudo ./install.sh [options]

Run it without options to install; it asks what it needs. Run it again after
"git pull" to update; it then keeps your answers and asks nothing.

  --domain NAME        name of the site, such as tools.example.com
  --email ADDRESS      for the certificate, optional ("" removes it). It goes to
                       Let's Encrypt, or to ZeroSSL if that does not answer.
  --both-ips yes|no    also use ipv4.NAME and ipv6.NAME, so that What's My IP
                       can show both addresses
  --harden             secure the server: SSH with keys only, a firewall, and
                       automatic security updates. Asked at the first install.
  --no-harden          do not, and do not ask
  --ssh-key KEY        your public key, or the file it is in, for --harden
  --ssh-port NUMBER    move SSH to this port, for --harden
  --yes                do not ask anything. With --harden this also skips the
                       check that you can still log in, so be sure of the key.
  --test-certificate   use Let's Encrypt's test service. Browsers will warn.
  --local-certificate  use a certificate made on this server, for tests
  --real-certificate   back to a normal certificate after one of these two
  --uninstall          remove blipKit from this server
  --help               show this text
TEXT
}

WARNINGS=0
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
warn() { printf '  Warning: %s\n' "$*" >&2; WARNINGS=$((WARNINGS + 1)); }
die() { printf '\nError: %s\n' "$*" >&2; exit 1; }

is_host() { [[ ${#1} -le 240 && $1 =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$ ]]; }
is_email() { [[ $1 =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]+$ ]]; }

# The answer goes to $REPLY.
ask() { read -r -p "  $1 " REPLY </dev/tty || die "No answer. Use the options in --help to install without questions."; }
ask_yes() { # QUESTION, DEFAULT
  while true; do
    ask "$1"
    case ${REPLY:-$2} in
      [Yy] | [Yy]es) return 0 ;;
      [Nn] | [Nn]o) return 1 ;;
    esac
    note "Please answer yes or no."
  done
}

read_options() {
  OPT_DOMAIN='' OPT_EMAIL='' OPT_EMAIL_SET='' OPT_BOTH='' OPT_CERT='' YES='' OPT_HARDEN='' OPT_KEY='' OPT_PORT='' UNINSTALL=''
  while [ $# -gt 0 ]; do
    case $1 in
      --domain | --email | --both-ips | --ssh-key | --ssh-port) [ $# -ge 2 ] || die "$1 needs a value." ;;
    esac
    case $1 in
      --domain) OPT_DOMAIN=${2,,}; shift ;;
      --email) OPT_EMAIL=$2 OPT_EMAIL_SET=1; shift ;;
      --both-ips) OPT_BOTH=$2; shift ;;
      --yes) YES=1 ;;
      --harden) OPT_HARDEN=yes ;;
      --no-harden) OPT_HARDEN=no ;;
      --ssh-key) OPT_KEY=$2; shift ;;
      --ssh-port) OPT_PORT=$2; shift ;;
      --uninstall) UNINSTALL=1 ;;
      --test-certificate) OPT_CERT="test" ;;
      --local-certificate) OPT_CERT=local ;;
      --real-certificate) OPT_CERT=real ;;
      --help | -h) usage; exit 0 ;;
      *) usage >&2; die "Unknown option $1" ;;
    esac
    shift
  done
  [ -z "$OPT_DOMAIN" ] || is_host "$OPT_DOMAIN" || die "\"$OPT_DOMAIN\" is not a domain name such as tools.example.com."
  [ -z "$OPT_EMAIL" ] || is_email "$OPT_EMAIL" || die "\"$OPT_EMAIL\" is not an email address."
  [[ $OPT_BOTH =~ ^(yes|no|)$ ]] || die "--both-ips must be yes or no."
  [[ -z $OPT_KEY$OPT_PORT || $OPT_HARDEN = yes ]] || die "--ssh-key and --ssh-port belong to --harden."
}

check_system() {
  [ "$(id -u)" = 0 ] || die "Run this with sudo: sudo ./install.sh"
  # shellcheck source=/dev/null
  . /etc/os-release
  [[ ${ID:-} = ubuntu && ${VERSION_ID:-} =~ ^(24|26)\.04$ ]] || die "This needs Ubuntu 24.04 or 26.04. This is ${PRETTY_NAME:-something else}."
  [ -d /run/systemd/system ] || die "This needs systemd."
  ARCH=$(dpkg --print-architecture)
  [[ $ARCH =~ ^(amd64|arm64)$ ]] || die "blipKit runs on amd64 and arm64, not on $ARCH."
  [[ -f $SOURCE/server/go.mod && -f $SOURCE/site.config.json ]] || die "Run install.sh from the folder that git clone made."
  # Two runs at the same time would get in each other's way.
  exec 9>/run/blipkit-install.lock
  flock -n 9 || die "install.sh is already running."
  check_ports
}

# Names the program that listens on a port, or nothing.
listener() { ss -Hltnp "sport = :$1" | sed -nE 's/.*users:\(\("([^"]+)".*/\1/p' | sort -u | head -n 1; }

check_ports() {
  local port name
  for port in 80 443; do
    name=$(listener "$port")
    [[ -z $name || $name = caddy ]] || die "$name already uses port $port. blipKit needs ports 80 and 443 for Caddy. Remove $name first, or use another server."
  done
  name=$(listener 8080)
  [[ -z $name || $name = blipkit ]] || die "$name already uses port 8080, which blipKit needs inside the server."
}

# The answers of an earlier run, then the options, then questions.
read_settings() {
  DOMAIN='' EMAIL='' IPV4_HOST='' CERTIFICATE=real FIRST=1
  if [ -f "$SETTINGS" ]; then
    FIRST=''
    # shellcheck source=/dev/null
    . "$SETTINGS"
  fi
  local both=no
  [ -z "$IPV4_HOST" ] || both=yes
  if [[ -n $FIRST && -z $YES ]]; then
    say "blipKit setup"
    while [ -z "$OPT_DOMAIN" ]; do
      ask "Domain of the site, such as tools.example.com:"
      REPLY=${REPLY,,}
      if is_host "$REPLY"; then OPT_DOMAIN=$REPLY; else note "That is not a domain name. Leave out https:// and slashes."; fi
    done
    while [ -z "$OPT_EMAIL_SET" ]; do
      note "An email address for the certificate is optional. It goes to Let's Encrypt, or to"
      note "ZeroSSL if Let's Encrypt does not answer."
      ask "Email (Enter to skip):"
      if [ -z "$REPLY" ] || is_email "$REPLY"; then OPT_EMAIL=$REPLY OPT_EMAIL_SET=1; else note "That is not an email address."; fi
    done
    if [ -z "$OPT_BOTH" ]; then
      note "What's My IP can show a visitor's IPv4 and IPv6 address side by side. That needs"
      note "two more DNS names: ipv4.$OPT_DOMAIN and ipv6.$OPT_DOMAIN."
      if ask_yes "Use them? [y/N]" no; then OPT_BOTH=yes; else OPT_BOTH=no; fi
    fi
  fi
  DOMAIN=${OPT_DOMAIN:-$DOMAIN}
  [ -n "$DOMAIN" ] || die "Give the domain with --domain."
  [ -z "$OPT_EMAIL_SET" ] || EMAIL=$OPT_EMAIL
  CERTIFICATE=${OPT_CERT:-$CERTIFICATE}
  IPV4_HOST='' IPV6_HOST=''
  if [ "${OPT_BOTH:-$both}" = yes ]; then IPV4_HOST=ipv4.$DOMAIN IPV6_HOST=ipv6.$DOMAIN; fi
}

# Fails if the name has no such record. Only warns if it leads somewhere else:
# some providers give the server a private address and translate it.
check_dns() { # NAME, KIND (ahostsv4 or ahostsv6), RECORD
  local found own
  found=$(getent "$2" "$1" | awk '$1 !~ /^(127\.|::1$|::ffff:)/ {print $1}' | sort -u | paste -sd' ') || true
  [ -n "$found" ] || return 1
  own=$(ip -o addr show scope global | awk '{sub(/\/.*/, "", $4); print $4}')
  grep -qxFf <(echo "$own") <<<"${found// /$'\n'}" ||
    warn "The $3 record of $1 is $found, which is not an address of this server. That is fine if your provider translates addresses."
}

check_names() {
  [ "$CERTIFICATE" != local ] || return 0
  local ok=''
  if check_dns "$DOMAIN" ahostsv4 A; then ok=1; fi
  if check_dns "$DOMAIN" ahostsv6 AAAA; then ok=1; fi
  [ -n "$ok" ] || warn "$DOMAIN has no DNS record yet. Without it there is no certificate. Caddy keeps trying, so you can add it later."
  if [ -n "$IPV4_HOST" ]; then
    check_dns "$IPV4_HOST" ahostsv4 A || warn "$IPV4_HOST needs an A record with this server's IPv4 address, and no AAAA record."
    check_dns "$IPV6_HOST" ahostsv6 AAAA || warn "$IPV6_HOST needs an AAAA record with this server's IPv6 address, and no A record."
  fi
}

confirm() {
  [[ -n $FIRST || $OPT_HARDEN = yes ]] || return 0
  say "This will"
  [ -n "$FIRST" ] || note "- update blipKit"
  [ -z "$FIRST" ] || describe_install
  describe_security
  [ -n "$YES" ] || ask_yes "Continue? [Y/n]" yes || { note "Nothing was changed."; exit 0; }
}

describe_install() {
  note "- install blipKit in $APP and start it with the server, as its own user \"blipkit\""
  if command -v caddy >/dev/null; then
    note "- add https://$DOMAIN to the Caddy that is already here"
  else
    note "- install Caddy from its own package source, for https://$DOMAIN"
  fi
  note "- compile the program with Go $GO_VERSION, kept in $CACHE"
  note "- download the IP location databases (about 140 MB) and update them every month"
  check_names
}

install_packages() {
  export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1
  # A new server is often still busy with its first updates, so wait for those.
  local apt=(apt-get -y -qq -o DPkg::Lock::Timeout=600 -o Dpkg::Use-Pty=0) ring=$CADDY_RING
  if ! command -v curl >/dev/null || ! command -v gpg >/dev/null; then
    say "Installing curl and gpg"
    "${apt[@]}" update
    "${apt[@]}" install --no-install-recommends curl gpg ca-certificates >/dev/null
  fi
  if command -v caddy >/dev/null; then return; fi
  say "Installing Caddy"
  curl -fsSL --retry 3 https://dl.cloudsmith.io/public/caddy/stable/gpg.key -o "$TMP/caddy.key"
  gpg --homedir "$TMP" --batch --show-keys --with-colons "$TMP/caddy.key" >"$TMP/caddy.fpr" 2>/dev/null
  grep -q "^fpr:.*:$CADDY_KEY:" "$TMP/caddy.fpr" || die "Caddy's package key is not the expected one."
  gpg --homedir "$TMP" --batch --yes --dearmor -o "$ring" "$TMP/caddy.key" 2>/dev/null
  chmod 644 "$ring"
  printf '%s\n' "$CADDY_NOTE" "deb [signed-by=$ring] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main" >"$CADDY_LIST"
  "${apt[@]}" update
  "${apt[@]}" install caddy >/dev/null
  note "Caddy $(caddy version | cut -d' ' -f1)"
}

build() {
  say "Compiling blipKit"
  local go=$CACHE/go-$GO_VERSION sum=GO_SHA256_$ARCH
  install -d -m 700 "$CACHE"
  if [ ! -x "$go/bin/go" ]; then
    note "Downloading Go $GO_VERSION"
    curl -fsSL --retry 3 -o "$TMP/go.tar.gz" "https://go.dev/dl/go$GO_VERSION.linux-$ARCH.tar.gz"
    echo "${!sum}  $TMP/go.tar.gz" | sha256sum --check --quiet || die "The download of Go is damaged."
    rm -rf "$CACHE"/go-*
    tar -xzf "$TMP/go.tar.gz" -C "$TMP" --no-same-owner
    mv "$TMP/go" "$go"
  fi
  (cd "$SOURCE/server" && env -u GOFLAGS HOME="$CACHE" GOCACHE="$CACHE/build" GOPATH="$CACHE/path" GOTOOLCHAIN=local CGO_ENABLED=0 \
    "$go/bin/go" build -trimpath -buildvcs=false -ldflags='-s -w' -o "$TMP/blipkit" .)
}

save_old() {
  OLD=$(readlink "$APP/current" 2>/dev/null) || true
  mkdir "$TMP/old"
  local f
  for f in "${FILES[@]}"; do [ ! -f "$f" ] || cp -p --parents "$f" "$TMP/old/"; done
  CHANGING=1
}

# Everything the site needs goes to a new folder, so going back is one link.
copy_files() {
  id blipkit >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin blipkit
  install -d -m 755 "$APP" "$APP/releases" /etc/blipkit
  install -d -m 755 -o blipkit -g blipkit "$DATA"
  RELEASE=$APP/releases/$(date -u +%Y%m%d-%H%M%S)
  mkdir "$RELEASE"
  cp -r "$SOURCE"/{web,tools,content,scripts,site.config.json} "$RELEASE/"
  install -m 755 "$TMP/blipkit" "$RELEASE/blipkit"
  chown -R root:root "$RELEASE"
  chmod -R u=rwX,go=rX "$RELEASE"
}

write_settings() {
  cat >"$TMP/settings" <<TEXT
# Written by install.sh. To change something, run it again with an option,
# for example: sudo ./install.sh --domain tools.example.com
DOMAIN=$DOMAIN
EMAIL=$EMAIL
IPV4_HOST=$IPV4_HOST
IPV6_HOST=$IPV6_HOST
CERTIFICATE=$CERTIFICATE
TEXT
  install -m 644 "$TMP/settings" "$SETTINGS"
}

write_caddy() {
  local names=$DOMAIN tls='' line="import $SITE_FILE" packaged
  [ -z "$IPV4_HOST" ] || names="$DOMAIN, $IPV4_HOST, $IPV6_HOST"
  case $CERTIFICATE in
    local) tls='tls internal' ;;
    test) tls="tls $EMAIL {
		ca https://acme-staging-v02.api.letsencrypt.org/directory
	}" ;;
    *) [ -z "$EMAIL" ] || tls="tls $EMAIL" ;;
  esac
  cat >"$SITE_FILE" <<TEXT
# Written by blipKit's install.sh, which replaces it at every update. There is
# no access log on purpose: the About page says that visits are not stored.
$names {
	$tls
	encode zstd gzip
	reverse_proxy 127.0.0.1:8080 {
		# Wait while blipKit restarts instead of showing an error.
		lb_try_duration 10s
	}
}
TEXT
  chmod 644 "$SITE_FILE"
  if ! grep -qxF "$line" "$CADDYFILE" 2>/dev/null; then
    # An untouched example from the package only shows a welcome page, so it goes.
    # shellcheck disable=SC2016
    packaged=$(dpkg-query -W -f='${Conffiles}\n' caddy 2>/dev/null | awk -v f="$CADDYFILE" '$1 == f {print $2}') || true
    if [ -f "$CADDYFILE" ] && [ "$(md5sum <"$CADDYFILE" | cut -d' ' -f1)" != "$packaged" ]; then
      printf '\n%s\n' "$line" >>"$CADDYFILE"
    else
      printf '%s\n' "$line" >"$CADDYFILE"
    fi
  fi
  caddy validate --config "$CADDYFILE" --adapter caddyfile >"$TMP/caddy.log" 2>&1 ||
    { tail -n 3 "$TMP/caddy.log" >&2; die "Caddy does not accept the new settings."; }
  install -D -m 644 "$SOURCE/deploy/caddy-restart.conf" "$UNITS/caddy.service.d/blipkit.conf"
}

point_to() { ln -sfn "$1" "$APP/current.new" && mv -T "$APP/current.new" "$APP/current"; }

# The program must answer, and still be the same process a moment later.
healthy() {
  local pid
  for _ in $(seq 60); do
    pid=$(systemctl show -p MainPID --value blipkit)
    if [ "$pid" != 0 ] && curl -fsS -o /dev/null --max-time 5 http://127.0.0.1:8080/ 2>/dev/null; then
      sleep 2
      if [ "$pid" = "$(systemctl show -p MainPID --value blipkit)" ]; then return 0; fi
    fi
    sleep 0.5
  done
  return 1
}

start() {
  say "Starting"
  local f
  for f in blipkit.service blipkit-ip-database.service blipkit-ip-database.timer; do
    install -m 644 "$SOURCE/deploy/$f" "$UNITS/$f"
  done
  point_to "$RELEASE"
  systemctl daemon-reload
  systemctl enable -q blipkit blipkit-ip-database.timer caddy # start with the server
  systemctl restart blipkit
  healthy || { journalctl -u blipkit -t blipkit -n 2 --no-pager -o cat >&2; die "The new version does not start."; }
  systemctl start blipkit-ip-database.timer
  systemctl reload-or-restart caddy
  CHANGING='' # from here on the new version stays
  note "blipKit is running."
}

# Runs at every exit. If the change was not finished, it is undone.
finish() {
  local code=$? f
  trap - EXIT ERR INT TERM
  set +e
  if [ -n "${CHANGING:-}" ]; then
    [ "$code" != 0 ] || code=1
    say "Something went wrong. Putting everything back"
    for f in "${FILES[@]}"; do
      if [ -f "$TMP/old$f" ]; then cp -p "$TMP/old$f" "$f"; else rm -f "$f"; fi
    done
    if [ -n "$OLD" ]; then
      point_to "$OLD"
      systemctl daemon-reload
      systemctl restart blipkit
      if healthy; then note "The previous version is running again."; else note "The previous version does not start either. See: journalctl -u blipkit"; fi
    else
      systemctl disable --now blipkit blipkit-ip-database.timer 2>/dev/null
      rm -f "$APP/current"
      systemctl daemon-reload
      note "blipKit is not installed. Caddy stays, if it was added."
    fi
    systemctl reload-or-restart caddy
    [ -z "${RELEASE:-}" ] || rm -rf "$RELEASE"
  fi
  if [ -n "${UNCONFIRMED:-}" ]; then
    say "Putting SSH and the firewall back"
    undo_now
  fi
  rm -rf "$TMP"
  exit "$code"
}

clean_up() { # keep this version and the one before it
  local d
  for d in "$APP"/releases/*/; do
    d=${d%/}
    [[ $d = "$RELEASE" || $d = "$OLD" ]] || rm -rf "$d"
  done
}

get_databases() {
  [ ! -s "$DATA/city.mmdb" ] || return 0
  say "Downloading the IP location databases"
  timeout 1200 systemctl start blipkit-ip-database.service 2>/dev/null ||
    warn "The download failed. The site works without them, and the server tries again in an hour."
  healthy || warn "blipKit did not come back. See: journalctl -u blipkit"
}

check_https() {
  say "Checking https://$DOMAIN"
  local options=()
  case $CERTIFICATE in
    test) options=(-k) ;;
    local) options=(--cacert /var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt) ;;
  esac
  for _ in $(seq 30); do
    if curl -fsS -o /dev/null --max-time 5 --resolve "$DOMAIN:443:127.0.0.1" "${options[@]}" "https://$DOMAIN/" 2>/dev/null; then
      note "It works."
      return
    fi
    sleep 2
  done
  warn "There is no certificate yet. Check that the DNS record of $DOMAIN leads to this server and that ports 80 and 443 are open at your provider. Caddy keeps trying. See: journalctl -u caddy"
}

uninstall() {
  [[ -e $SETTINGS || -e $APP ]] || die "blipKit is not installed here."
  local caddy=''
  # Caddy goes too, if blipKit brought it and it serves nothing else.
  if grep -qxF "$CADDY_NOTE" "$CADDY_LIST" 2>/dev/null && ! grep -vxF "import $SITE_FILE" "$CADDYFILE" | grep -q '[^[:space:]]'; then caddy=1; fi
  say "This removes blipKit, its settings and its IP databases${caddy:+, and Caddy}."
  note "SSH, firewall and update settings stay as they are."
  [ -n "$YES" ] || ask_yes "Continue? [y/N]" no || { note "Nothing was changed."; exit 0; }
  systemctl disable --now blipkit.service blipkit-ip-database.timer 2>/dev/null || true
  systemctl stop blipkit-ip-database.service 2>/dev/null || true
  rm -f "$UNITS"/blipkit.service "$UNITS"/blipkit-ip-database.* "$UNITS/caddy.service.d/blipkit.conf" "$SITE_FILE"
  rmdir "$UNITS/caddy.service.d" 2>/dev/null || true
  systemctl daemon-reload
  if [ -n "$caddy" ]; then
    DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 apt-get -y -qq -o DPkg::Lock::Timeout=600 purge caddy >/dev/null
    rm -rf /var/lib/caddy /etc/caddy "$CADDY_LIST" "$CADDY_RING"
  elif [ -f "$CADDYFILE" ]; then
    sed -i "\\|^import $SITE_FILE\$|d" "$CADDYFILE"
    systemctl reload-or-restart caddy || warn "Caddy did not accept its settings. See: journalctl -u caddy"
  fi
  rm -rf "$APP" /etc/blipkit "$DATA" "$CACHE"
  if id blipkit >/dev/null 2>&1; then userdel blipkit; fi
  say "blipKit is removed."
}

main() {
  read_options "$@"
  if [ -n "$UNINSTALL" ]; then
    [ "$(id -u)" = 0 ] || die "Run this with sudo: sudo ./install.sh --uninstall"
    uninstall
    return
  fi
  check_system
  read_settings
  ask_security
  confirm
  umask 022
  TMP=$(mktemp -d /var/tmp/blipkit.XXXXXX)
  trap finish EXIT
  trap 'exit 130' INT TERM
  trap 'echo "Error in line $LINENO: $BASH_COMMAND" >&2' ERR
  install_packages
  add_swap
  build
  save_old
  copy_files
  write_settings
  write_caddy
  start
  clean_up
  get_databases
  check_https
  secure
  say "Done: https://$DOMAIN"
  [ "$WARNINGS" = 0 ] || note "See the warnings above."
  note "It starts by itself with the server. To update: git pull && sudo ./install.sh"
}

main "$@"
