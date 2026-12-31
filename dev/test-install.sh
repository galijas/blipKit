#!/usr/bin/env bash
# Tests install.sh from start to end: install, update, failing update, SSH and
# firewall, undo, uninstall. It changes the whole system, so only use it on a
# throwaway machine: GitHub runs it for every push, and locally a virtual one.
# Usage: sudo THROWAWAY=yes dev/test-install.sh
set -euo pipefail
[[ ${THROWAWAY:-} = yes && $(id -u) = 0 ]] || { echo "Only for throwaway machines. Read the top of this file."; exit 1; }
cd "$(dirname "$0")/.."

W=$(mktemp -d)
ME=${SUDO_USER:-root}
D=tools.example.com
failed=0
step() { printf '\n==== %s\n' "$*"; }
ok() { # TEXT, COMMAND...
  local text=$1; shift
  if "$@" >"$W/out" 2>&1; then echo "ok    $text"; else echo "FAIL  $text"; tail -n 5 "$W/out" | sed 's/^/      /'; failed=1; fi
}
not() { ! "$@"; }
is() { [ "$1" = "$2" ] || { echo "got \"$1\", want \"$2\""; return 1; }; }
site() { curl -fsS --max-time 20 --cacert "$W/ca.crt" --resolve "$D:443:127.0.0.1" "https://$D$1"; }
install() { ./install.sh "$@" 2>&1 | tee "$W/install.log"; }

# A second "computer" on its own network, to see the server from outside.
ip netns add outside
ip link add blip0 type veth peer name blip1 netns outside
ip addr add 10.99.0.1/24 dev blip0; ip link set blip0 up
ip -n outside addr add 10.99.0.2/24 dev blip1; ip -n outside link set blip1 up; ip -n outside link set lo up
outside() { ip netns exec outside "$@"; }
open() { outside timeout 5 bash -c "</dev/tcp/10.99.0.1/$1"; }
ssh_as() { outside ssh -i "$W/key" -o BatchMode=yes -o ConnectTimeout=8 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null "$@" "$ME@10.99.0.1" true; }
offers_password() { ssh_as -p "$1" -o PubkeyAuthentication=no -o PreferredAuthentications=password,keyboard-interactive 2>&1 | grep -q 'denied.*\(password\|keyboard\)'; }
caddy_updates() { # Ubuntu's own update may be running just now, so wait for it
  for _ in $(seq 20); do
    unattended-upgrade --dry-run --debug >"$W/updates" 2>&1 || true
    if grep 'Allowed origins' "$W/updates" | grep -q cloudsmith; then return 0; fi
    if ! grep -qi 'lock' "$W/updates"; then break; fi
    echo "waited for: $(grep -i -m1 lock "$W/updates")" >>"$W/waited"
    sleep 15
  done
  tail -n 5 "$W/updates"
  return 1
}
ssh-keygen -q -t ed25519 -N '' -C 'test key' -f "$W/key"
systemctl start ssh.socket 2>/dev/null || systemctl start ssh

step "Wrong answers change nothing"
ok "a bad domain is refused" not ./install.sh --yes --domain 'https://x'
ok "a private key is refused" not ./install.sh --yes --domain $D --harden --ssh-key "$W/key"
grep -q 'private key' "$W/out" || { echo "FAIL  no clear message"; failed=1; }
ok "a port of the website is refused for SSH" not ./install.sh --yes --domain $D --harden --ssh-key "$W/key.pub" --ssh-port 443
ok "nothing was installed" not test -e /opt/blipkit

step "Install"
install --yes --domain $D --both-ips yes --local-certificate
cp /var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt "$W/ca.crt"
ok "the homepage works over HTTPS" site /
ok "the address is plain text for curl" is "$(site /myip)" 127.0.0.1
ok "a visitor cannot fake an address" is "$(curl -fsS --cacert "$W/ca.crt" --resolve "$D:443:127.0.0.1" -H 'X-Forwarded-For: 203.0.113.9' "https://$D/myip")" 127.0.0.1
ok "the real address of a visitor arrives" is "$(outside curl -fsS --cacert "$W/ca.crt" --resolve "$D:443:10.99.0.1" "https://$D/myip")" 10.99.0.2
ok "http leads to https" is "$(curl -s -o /dev/null -w '%{http_code}' --resolve "$D:80:127.0.0.1" "http://$D/")" 308
ok "everything starts with the server" systemctl is-enabled blipkit caddy blipkit-ip-database.timer
ok "SSH was left alone" not test -e /etc/ssh/sshd_config.d/00-blipkit.conf

step "Crashes and a start without DNS settings"
pkill -9 -x blipkit; pkill -9 -x caddy; sleep 10
ok "both come back" site /
cp -P /etc/resolv.conf "$W/resolv.conf"; rm /etc/resolv.conf; systemctl restart blipkit; sleep 6; cp -P "$W/resolv.conf" /etc/resolv.conf; sleep 6
ok "it waits for the DNS settings" site /

step "Update"
before=$(readlink /opt/blipkit/current)
install
ok "it asks nothing and works" site /
ok "the new version is used" not is "$(readlink /opt/blipkit/current)" "$before"

step "Failing update"
before=$(readlink /opt/blipkit/current)
cp site.config.json "$W/good.json"; sed -i 's/"accentLight": "[^"]*"/"accentLight": "blue"/' site.config.json
ok "it is refused" not ./install.sh --domain wrong.example.com
cp "$W/good.json" site.config.json
ok "the previous version runs" site /
ok "it is the same one" is "$(readlink /opt/blipkit/current)" "$before"
ok "the answers are the old ones" grep -qx "DOMAIN=$D" /etc/blipkit/settings

step "SSH and firewall"
python3 -m http.server 8181 >/dev/null 2>&1 & other=$!
sleep 2
ok "before: another program can be reached" open 8181
install --yes --harden --ssh-key "$W/key.pub" --ssh-port 822
ok "it says what gets closed" grep -q 'also closes.*8181' "$W/install.log"
for port in 822 80 443; do ok "port $port is open" open $port; done
for port in 22 8181 8080 2019; do ok "port $port is closed" not open $port; done
ok "login with the key works" ssh_as -p 822
ok "a password is not even asked" not offers_password 822
ok "passwords are off in the settings" bash -c 'sshd -T | grep -qx "passwordauthentication no"'
ok "the website still works" outside curl -fsS -o /dev/null --cacert "$W/ca.crt" --resolve "$D:443:10.99.0.1" "https://$D/"
ok "no undo is waiting" not test -e /var/lib/blipkit-undo
ok "updates and the restart at 04:00 are set" bash -c 'apt-config dump | grep -q "Automatic-Reboot \"true\"" && apt-config dump | grep -q "Reboot-Time \"04:00\""'
ok "updates include Caddy" caddy_updates
[ ! -f "$W/waited" ] || sort "$W/waited" | uniq -c

step "Changes that nobody confirms"
now() { cat /etc/ssh/sshd_config.d/*; ufw status; }
now >"$W/before"
# Python plays the person at the terminal.
python3 dev/type-answers.py 'no' ./install.sh --harden --ssh-port 823 >"$W/install.log" 2>&1 || true
now >"$W/after"
ok "\"no\" puts everything back" diff "$W/before" "$W/after"
ok "login still works on the old port" ssh_as -p 822
BLIPKIT_UNDO_SECONDS=30 python3 dev/type-answers.py 'vanish' ./install.sh --harden --ssh-port 823 >"$W/install.log" 2>&1 || true
ok "the installer is gone, the new port is open" open 823
sleep 40
now >"$W/after"
ok "the timer puts everything back" diff "$W/before" "$W/after"
ok "login still works on the old port" ssh_as -p 822
ok "port 823 is closed again" not open 823
ok "no undo is left" not test -e /var/lib/blipkit-undo -o -e /etc/systemd/system/blipkit-undo.timer
kill $other

step "Uninstall"
./install.sh --uninstall --yes
for f in /opt/blipkit /etc/blipkit /var/lib/blipkit /var/cache/blipkit /etc/caddy /etc/systemd/system/blipkit.service; do ok "$f is gone" not test -e $f; done
ok "the user is gone" not id blipkit
ok "SSH stays secured" ssh_as -p 822
ok "no failed services" is "$(systemctl --failed --plain --no-legend | grep -E 'blipkit|caddy|ssh' || true)" ""

ip netns del outside
rm -rf "$W"
if [ $failed = 0 ]; then printf '\nEverything passed.\n'; else printf '\nSomething failed.\n'; exit 1; fi
