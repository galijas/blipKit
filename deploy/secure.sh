# shellcheck shell=bash
# The optional part of install.sh that secures the server: SSH with keys only,
# a firewall, automatic security updates and swap. Used by install.sh.
#
# SSH and firewall changes are undone by a timer unless they are confirmed. The
# timer also runs after a restart of the server, so a mistake never lasts.

SSH_CONF=/etc/ssh/sshd_config.d/00-blipkit.conf # 00: the first value wins in sshd
UNDO=/var/lib/blipkit-undo
UNDO_SECONDS=${BLIPKIT_UNDO_SECONDS:-300} # shorter in tests

# The account that is logged in, which gets the key.
ssh_account() {
  SSH_USER=${SUDO_USER:-root}
  SSH_HOME=$(getent passwd "$SSH_USER" | cut -d: -f6)
}

ssh_setting() { sshd -T -C "user=$SSH_USER,host=localhost,addr=203.0.113.1" 2>/dev/null | awk -v k="$1" '$1 == k {print $2}'; }
ssh_port_now() { ssh_setting port | head -n 1; }

# Prints the key if it is one public key, otherwise says what is wrong.
check_key() {
  local key=$1
  case $key in
    *"PRIVATE KEY"*) echo "That is a private key. Never share that one. Paste the public key, from the file that ends in .pub." >&2; return 1 ;;
    ssh-ed25519\ * | ssh-rsa\ * | ecdsa-sha2-* | sk-*) ;;
    *) echo "That is not a public key. It starts with ssh-ed25519 or ssh-rsa, and is one line." >&2; return 1 ;;
  esac
  if [[ $key = *$'\n'* ]] || ! ssh-keygen -l -f - <<<"$key" >/dev/null 2>&1; then
    echo "That key is not complete, or it is more than one line. Copy the whole line." >&2
    return 1
  fi
  printf '%s\n' "$key"
}

count_keys() { # that work for this account
  local file=$SSH_HOME/.ssh/authorized_keys n=0 line
  [ -f "$file" ] || { echo 0; return; }
  # Providers sometimes add a line for root that only says to use another account.
  while read -r line; do
    [[ -z $line || $line = \#* || $line = *command=* ]] || ! ssh-keygen -l -f - <<<"$line" >/dev/null 2>&1 || n=$((n + 1))
  done <"$file"
  echo "$n"
}

check_port() {
  local name
  [[ $1 =~ ^[1-9][0-9]{0,4}$ && $1 -le 65535 ]] || { echo "A port is a number from 1 to 65535." >&2; return 1; }
  [ "$1" != "$(ssh_port_now)" ] || return 0
  [[ ! $1 =~ ^(80|443|2019|8080)$ ]] || { echo "Port $1 is used by the website." >&2; return 1; }
  [ -z "$(ss -Hltn "sport = :$1")" ] || { name=$(listener "$1"); echo "Port $1 is already used by ${name:-another program}." >&2; return 1; }
}

# Questions for the first run, or with --harden.
ask_security() {
  ssh_account
  if [ -z "$OPT_HARDEN" ]; then
    [ -n "$FIRST" ] && [ -z "$YES" ] || { OPT_HARDEN=no; return 0; }
    note ""
    note "Secure this server too? SSH then only accepts keys, a firewall closes every port that"
    note "is not needed, and security updates install themselves."
    if ask_yes "Secure it? [yes/no]" ''; then OPT_HARDEN=yes; else OPT_HARDEN=no; fi
  fi
  [ "$OPT_HARDEN" = yes ] || return 0
  command -v sshd >/dev/null || die "There is no SSH server here, so --harden cannot be used."
  mkdir -p /run/sshd # sshd -T needs it, also before the first connection

  local keys problem
  keys=$(count_keys)
  [ ! -f "$OPT_KEY" ] || OPT_KEY=$(cat "$OPT_KEY")
  if [ -n "$OPT_KEY" ]; then
    OPT_KEY=$(check_key "$OPT_KEY") || die "The SSH key was not accepted."
  elif [ -n "$YES" ]; then
    [ "$keys" -gt 0 ] || die "$SSH_USER has no SSH key yet. Give one with --ssh-key."
  else
    note "Your public SSH key, for the account $SSH_USER. On your own computer, ssh-keygen makes one,"
    note "and it is in a file such as ~/.ssh/id_ed25519.pub."
    while true; do
      if [ "$keys" -gt 0 ]; then ask "Paste it (Enter: use what is already here, $keys):"; else ask "Paste it:"; fi
      [ -n "$REPLY" ] || [ "$keys" = 0 ] || break
      if OPT_KEY=$(check_key "$REPLY" 2>&1); then break; fi
      note "$OPT_KEY"
      OPT_KEY=''
      while read -r -t 0.3 _ </dev/tty; do :; done # the other lines of a pasted file
    done
  fi

  SSH_OLD=$(ssh_port_now)
  if [ -n "$OPT_PORT" ]; then
    check_port "$OPT_PORT" || die "The SSH port was not accepted."
  elif [ -z "$YES" ]; then
    if [ "$SSH_OLD" = 22 ]; then
      note "SSH uses port 22. Another one, such as 822, keeps most bots out of the log."
    fi
    while true; do
      ask "SSH port (Enter: keep $SSH_OLD):"
      OPT_PORT=${REPLY:-$SSH_OLD}
      if problem=$(check_port "$OPT_PORT" 2>&1); then break; fi
      note "$problem"
    done
  fi
  SSH_NEW=${OPT_PORT:-$SSH_OLD}
}

# What listens on the network now and will be closed, as "name (port)".
closed_by_firewall() {
  ss -Hltnup | awk '{print $1, $5, $7}' | while read -r kind address who; do
    port=${address##*:}
    [[ $address =~ ^(127\.|\[::1\]|\[?::ffff:127\.) ]] && continue
    [[ $port =~ ^(80|443|68|546|$SSH_OLD|$SSH_NEW)$ ]] && continue
    who=${who#*\"}
    echo "${who%%\"*} (port $port ${kind^^})"
  done | sort -u | paste -sd, | sed 's/,/, /g'
}

describe_security() {
  [ "$OPT_HARDEN" = yes ] || return 0
  local closed
  note "- let SSH accept only keys, for $SSH_USER on port $SSH_NEW, and switch off passwords"
  note "- block every incoming port except $SSH_NEW (SSH), 80 and 443"
  closed=$(closed_by_firewall)
  [ -z "$closed" ] || note "  This also closes: $closed"
  note "- install security updates by itself, and restart the server at 04:00 when one needs it"
}

add_swap() {
  [ "$OPT_HARDEN" = yes ] || return 0
  [ "$(awk '/^MemTotal/ {print int($2 / 1024)}' /proc/meminfo)" -lt 2000 ] && [ -z "$(swapon --noheadings --show)" ] && [ ! -e /swapfile ] || return 0
  say "Adding 1 GB of swap"
  if fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile; then
    echo '/swapfile none swap sw 0 0' >>/etc/fstab
  else
    rm -f /swapfile
    warn "Swap could not be added."
  fi
}

add_key() {
  [ -n "$OPT_KEY" ] || return 0
  local file=$SSH_HOME/.ssh/authorized_keys group
  group=$(id -gn "$SSH_USER")
  install -d -m 700 -o "$SSH_USER" -g "$group" "$SSH_HOME/.ssh"
  [ -f "$file" ] || install -m 600 -o "$SSH_USER" -g "$group" /dev/null "$file"
  # Compare the key itself, not the comment behind it.
  grep -qF "$(cut -d' ' -f1,2 <<<"$OPT_KEY")" "$file" && return 0
  [ ! -s "$file" ] || [ -z "$(tail -c 1 "$file")" ] || echo >>"$file"
  echo "$OPT_KEY" >>"$file"
}

restart_ssh() {
  systemctl daemon-reload # the socket takes its ports from sshd's settings
  if systemctl is-active -q ssh.socket; then
    systemctl stop ssh.service 2>/dev/null # open sessions stay
    systemctl restart ssh.socket
  else
    systemctl restart ssh.service
  fi
}

# Saves how it is now, and starts the timer that puts it back.
arm_undo() {
  rm -rf "$UNDO"
  install -d -m 700 "$UNDO"
  cp -a /etc/ssh "$UNDO/ssh"
  cp -a /etc/ufw "$UNDO/ufw"
  cp -a /etc/default/ufw "$UNDO/ufw-default"
  ufw status | grep -q '^Status: active' && touch "$UNDO/ufw-was-active"
  {
    echo '#!/usr/bin/env bash'
    echo '# Puts SSH and the firewall back. Written by install.sh of blipKit.'
    echo "cd $UNDO || exit 0"
    declare -f restart_ssh
    cat <<'TEXT'
rm -rf /etc/ssh/sshd_config.d
cp -a ssh/. /etc/ssh/
ufw --force disable >/dev/null
cp -a ufw/. /etc/ufw/
cp -a ufw-default /etc/default/ufw
[ ! -e ufw-was-active ] || ufw --force enable >/dev/null
restart_ssh
systemctl disable -q blipkit-undo.timer
rm -f /etc/systemd/system/blipkit-undo.*
cd / && rm -rf /var/lib/blipkit-undo
systemctl daemon-reload
systemctl stop --no-block blipkit-undo.timer 2>/dev/null
true
TEXT
  } >"$UNDO/undo.sh"
  chmod 700 "$UNDO/undo.sh"
  printf '[Unit]\nDescription=Undo unconfirmed SSH and firewall changes of blipKit\n[Service]\nType=oneshot\nExecStart=%s/undo.sh\n' "$UNDO" >"$UNITS/blipkit-undo.service"
  printf '[Unit]\nDescription=Undo unconfirmed SSH and firewall changes of blipKit\n[Timer]\nOnActiveSec=%s\nAccuracySec=1s\n[Install]\nWantedBy=timers.target\n' "$UNDO_SECONDS" >"$UNITS/blipkit-undo.timer"
  systemctl daemon-reload
  systemctl enable -q --now blipkit-undo.timer
  UNCONFIRMED=1
}

disarm_undo() {
  systemctl disable -q --now blipkit-undo.timer
  rm -rf "$UNDO" "$UNITS"/blipkit-undo.*
  systemctl daemon-reload
  UNCONFIRMED=''
}

undo_now() {
  # shellcheck disable=SC2034 # install.sh reads it when it ends
  UNCONFIRMED=''
  # The timer may have been first.
  if [ -x "$UNDO/undo.sh" ]; then "$UNDO/undo.sh"; fi
  note "SSH and the firewall are as they were before."
}

write_ssh() { # PORT...
  local root=prohibit-password port f
  # Never less strict than it was.
  [ "$(ssh_setting permitrootlogin)" != no ] || [ "$SSH_USER" = root ] || root=no
  # Ports add up in sshd, so the ones in other files are switched off.
  for f in /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf; do
    [ ! -f "$f" ] || [ "$f" = "$SSH_CONF" ] || sed -i -E 's/^[[:space:]]*Port[[:space:]]/#&/I' "$f"
  done
  install -d -m 755 /etc/ssh/sshd_config.d
  {
    echo "# Written by install.sh of blipKit. To change the port, run:"
    echo "# sudo ./install.sh --harden --ssh-port 822"
    for port in "$@"; do echo "Port $port"; done
    echo "PubkeyAuthentication yes"
    echo "PasswordAuthentication no"
    echo "KbdInteractiveAuthentication no"
    echo "PermitRootLogin $root"
  } >"$SSH_CONF"
  chmod 644 "$SSH_CONF"
  sshd -t || die "SSH does not accept the new settings."
  [[ $(ssh_setting passwordauthentication) = no && $(ssh_setting kbdinteractiveauthentication) = no && $(ssh_setting pubkeyauthentication) = yes ]] ||
    die "Another file in /etc/ssh overrules the new settings."
  restart_ssh
  for port in "$@"; do
    ssh-keyscan -T 10 -p "$port" 127.0.0.1 2>/dev/null | grep -q . || die "SSH does not answer on port $port."
  done
}

write_firewall() { # PORT...
  local port
  sed -i 's/^IPV6=.*/IPV6=yes/' /etc/default/ufw
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  for port in "$@"; do ufw allow "$port/tcp" comment 'SSH' >/dev/null; done
  ufw allow 80/tcp comment 'blipKit: redirect to HTTPS' >/dev/null
  ufw allow 443/tcp comment 'blipKit' >/dev/null
  ufw allow 443/udp comment 'blipKit: HTTP/3' >/dev/null
  ufw --force enable >/dev/null
}

# True if somebody logged in with a key since the change, on the new port.
saw_login() {
  journalctl -t sshd -t sshd-session --since "@$1" -o cat --no-pager 2>/dev/null | grep -q "^Accepted publickey for $SSH_USER " || return 1
  [ "$SSH_NEW" = "$SSH_OLD" ] || [ -n "$(ss -Htn state established "sport = :$SSH_NEW")" ]
}

confirm_login() {
  local since=$1 left end=$((SECONDS + UNDO_SECONDS - 5)) port=''
  [ "$SSH_NEW" = 22 ] || port="-p $SSH_NEW "
  say "Check that you can still log in"
  note "Keep this window open. Open a second one on your own computer, and run:"
  note ""
  note "    ssh $port$SSH_USER@$DOMAIN"
  note ""
  [ "$SSH_NEW" = "$SSH_OLD" ] || note "If your provider has its own firewall, open port $SSH_NEW (TCP) there first."
  note "Stay logged in there and come back here. Without an answer in $((UNDO_SECONDS / 60)) minutes, everything goes back."
  while left=$((end - SECONDS)) && [ "$left" -gt 0 ]; do
    if ! read -r -t "$left" -p "  Did it work? [yes/no] " REPLY </dev/tty; then echo; return 1; fi
    case $REPLY in
      [Nn] | [Nn]o) return 1 ;;
      [Yy] | [Yy]es)
        if saw_login "$since"; then return 0; fi
        note "There is no new login with a key on port $SSH_NEW yet. Try again, and stay logged in."
        ;;
    esac
  done
  return 1
}

secure_ssh_and_firewall() {
  local since ports=("$SSH_OLD")
  say "Securing SSH and the network"
  command -v ufw >/dev/null || apt-get -y -qq -o DPkg::Lock::Timeout=600 install ufw >/dev/null
  add_key
  since=$(date +%s)
  arm_undo
  [ "$SSH_NEW" = "$SSH_OLD" ] || ports+=("$SSH_NEW")
  write_ssh "${ports[@]}"
  write_firewall "${ports[@]}"
  if [ -z "$YES" ] && ! confirm_login "$since"; then
    say "Not confirmed. Putting SSH and the firewall back"
    undo_now
    warn "The server is not secured. Try again with: sudo ./install.sh --harden"
    return
  fi
  if [ "$SSH_NEW" != "$SSH_OLD" ]; then
    write_ssh "$SSH_NEW"
    ufw delete allow "$SSH_OLD/tcp" >/dev/null
  fi
  disarm_undo
  note "SSH accepts only keys, on port $SSH_NEW. Open to the internet: $SSH_NEW, 80 and 443."
}

automatic_updates() {
  command -v unattended-upgrade >/dev/null || apt-get -y -qq -o DPkg::Lock::Timeout=600 install unattended-upgrades >/dev/null
  cat >/etc/apt/apt.conf.d/52blipkit <<'TEXT'
// Written by install.sh of blipKit: security updates, Caddy included.
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Origins-Pattern { "site=dl.cloudsmith.io"; };
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-WithUsers "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:00";
TEXT
  systemctl enable -q --now apt-daily.timer apt-daily-upgrade.timer
  note "Security updates install themselves. If needed, the server restarts at 04:00 (its clock is now $(date '+%H:%M %Z'))."
}

secure() {
  [ "$OPT_HARDEN" = yes ] || return 0
  secure_ssh_and_firewall
  automatic_updates
}
