# blipKit

A small self-hosted website with tools for networks and servers. Work in progress: the tools and the install script are done, the first release is coming.

- **Subnet Tools:** calculate a network, split it, or turn ranges into CIDRs. IPv4 and IPv6, in your browser: the input stays after the `#` in the URL, which is never sent to the server.
- **Time Zone Planner:** compare cities and time zones hour by hour, pick a time and share it as a link. Runs in your browser.
- **What's My IP:** the visitor's public IPv4 and IPv6 address, as plain text for `curl`.
- **Lookup:** location, network, owner, abuse contact and reverse DNS of an IP address; DNS records, registrar and dates of a domain, and SRV records of names such as `_sip._tcp.example.com`.
- **RAID & ZFS Calculator:** usable space and failure tolerance for RAID 0, 1, 5, 6 and 10, and for ZFS mirrors, RAIDZ1-3 and stripes.
- **Password Generator:** random characters or a passphrase, with presets for servers, SIP secrets and Wi-Fi. One or many at once, with the strength in bits. Made in your browser with `crypto.getRandomValues()`; passwords are never sent, stored or put in the link. The settings are remembered in the browser.
- **Transfer Time Calculator:** time, size or speed of a copy, with bits and bytes kept apart and a realistic estimate.
- **chmod Calculator:** permissions as checkboxes, octal and symbolic, with the command and what it means.
- **Text Diff:** two texts side by side or unified, with changed words marked, and copy as patch. Invisible and text-direction characters are pointed out. Up to 1 million characters or 20,000 lines each. The texts never leave the browser.
- **Power Planner:** the PoE budget of a switch, and the load, heat, cost and a rough UPS runtime of a rack, with two-feed check.
- No trackers and no accounts.

## Install on a server

You need a server with Ubuntu 24.04 or 26.04 and a domain name that leads to it.

    git clone https://github.com/galijas/blipKit.git
    cd blipKit
    sudo ./install.sh

It asks for the domain, an optional email address for Let's Encrypt, whether to use the two extra names for What's My IP, and whether to secure the server too. Then it compiles blipKit, installs [Caddy](https://caddyserver.com) for HTTPS and downloads the IP databases. `./install.sh --help` lists the options for installing without questions.

To update, or after changing `site.config.json` or `content/`:

    git pull
    sudo ./install.sh

It keeps your answers. If the new version does not start, the previous one is put back.

- **Files:** program and pages in `/opt/blipkit`, answers in `/etc/blipkit/settings`, IP databases in `/var/lib/blipkit`, Go in `/var/cache/blipkit`.
- **After a restart** of the server everything starts by itself, and both blipKit and Caddy start again after a crash. The IP databases are updated every month.
- **Logs:** `journalctl -u blipkit` and `journalctl -u caddy`. There is no log of visits.
- **Your own Caddy sites** stay: blipKit gets its own file, `/etc/caddy/blipkit.caddy`.

### Secure the server

Answer yes during the install, or run `sudo ./install.sh --harden` later. It needs your public SSH key.

- **SSH:** keys only, no passwords, and another port if you like.
- **Firewall** (`ufw`): only SSH, 80 and 443 can be reached. If your provider has its own firewall, open the same ports there: SSH, 80 and 443 as TCP, and 443 as UDP for HTTP/3.
- **Updates:** security updates install themselves, Caddy included. If one needs it, the server restarts at 04:00 by its own clock.
- **Swap:** 1 GB, if the server has less than 2 GB of memory and no swap.

You cannot lock yourself out by accident: the script asks you to log in from a second window, and only then closes the old way in. Without that login, SSH and the firewall go back by themselves after 5 minutes, also if the connection breaks or the server restarts.

### Remove it

`sudo ./install.sh --uninstall` removes blipKit, and Caddy if blipKit installed it. SSH, firewall and update settings stay.

## Run it locally

You need [Go](https://go.dev/dl/) 1.27 or newer.

    cd server
    go run . -root .. -dev

Then open <http://127.0.0.1:8080>. With `-dev`, edits to pages and config show up when you reload.

## Configure

- `site.config.json`: name, tagline (shown on the homepage), domain, accent colours, homepage background, enabled tools and their order, apps, footer links. Mistakes stop the server with a message that says what is wrong.
- `background`: `true` shows a grid of dots behind the homepage that lights up around the mouse, and the same dots, but still, behind the other pages. On touch screens and for visitors who prefer less motion, the homepage has the still dots too. With `false`, there are no dots and the script is not loaded.
- `ipv4Host` and `ipv6Host`: optional. A browser connects with either IPv4 or IPv6, so What's My IP needs two extra names to show both, such as `ipv4.example.com` with only an A record and `ipv6.example.com` with only an AAAA record. Leave them empty to show just the address the visitor connected with.
- `content/`: your own pages. `content/about.html` becomes `/about`. That page says which tools use the server, so update it if you add or remove tools. Images in `content/images/` are served under `/images/`.

The Apps section comes from `apps` in `site.config.json`. Each app has a name, a description, an optional `homepage` and a list of `downloads` (label and link). Replace blipSIP, the app listed there now, with your own. With `"apps": []` the section disappears.

## Lookup

- **Location and network** come from the free [DB-IP](https://db-ip.com) Lite databases, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Run `scripts/update-ip-database.sh` once a month and restart the server. It needs about 140 MB of disk space in `data/`. Without them, the rest of the tool still works.
- **Owner, registrar and dates** come from the registries over RDAP. Some top-level domains, such as `.de`, do not offer it.
- **DNS records** come from the DNS server in `/etc/resolv.conf`. Use `-resolv-conf` to name another file.

Looking something up sends that address or name to those registries and DNS servers, from your server. Answers are kept in memory for up to 12 hours. What was looked up is not written to the log.

## Add a tool

Create `tools/<name>/` and add `<name>` to `tools` in `site.config.json`:

- `tool.json`: name, description, section and pages. `"section": "tools"` gives a card, `"own"` a separate homepage section. `"planned": true` lists it as coming soon.
- `page.html`: the content of the page. Header and footer are added around it.
- `<name>.js` and `<name>.css`: loaded on the tool's pages. Shared helpers are in `web/ui.js`.
- `*.test.js`: tests. They are not served.
- Icon: a `<symbol>` with the id `<name>` in `web/icons/sprite.svg`, 24 x 24, lines in `currentColor` and one dot in `var(--accent)`. Without it, the tool has no icon. `apps` is the icon of every entry in the Apps section.

The site's own icon is `blipkit.svg`, `blipkit.ico` and `apple-touch-icon.png` in the same folder.

## Tests

    node --test
    cd server && go vet ./... && go test ./...

Node.js is only needed for the tests.

`dev/test-install.sh` tests `install.sh`. It changes the whole system, so run it only on a throwaway machine. GitHub runs everything for each push, on Ubuntu 24.04 and 26.04, amd64 and arm64.

## Font

The text is set in [Inter](https://rsms.me/inter/), licensed under the [SIL Open Font License](web/fonts/LICENSE.txt). The files are in `web/fonts/` and come from your own server.

## Word list

Passphrases use the [EFF large word list](https://www.eff.org/dice) by the Electronic Frontier Foundation, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). `dev/make-words.py` turns it into `tools/password/words.js`.

## City list

The time zone planner uses city data from [GeoNames](https://www.geonames.org/), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and shortened by `dev/make-places.py`. Run that script again to update `tools/timezones/places.js`. The time zone rules themselves come from the visitor's browser.
