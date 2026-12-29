# Website tools

A small self-hosted website with tools for networks and servers. Work in progress: the subnet tools, the time zone planner and the RAID/ZFS Calculator are done; the rest and the install script are coming.

- **Subnet Tools:** calculate a network, split it, or turn ranges into CIDRs. IPv4 and IPv6, in your browser: the input stays after the `#` in the URL, which is never sent to the server.
- **Time Zone Planner:** compare cities and time zones hour by hour, pick a time and share it as a link. Runs in your browser.
- **RAID & ZFS Calculator:** usable space and failure tolerance for RAID 0, 1, 5, 6 and 10, and for ZFS mirrors, RAIDZ1-3 and stripes.
- No trackers and no accounts.

## Run it locally

You need [Go](https://go.dev/dl/) 1.27 or newer.

    cd server
    go run . -root .. -dev

Then open <http://127.0.0.1:8080>. With `-dev`, edits to pages and config show up when you reload.

## Configure

- `site.config.json`: name, tagline, domain, accent colours, enabled tools and their order, apps, footer links. Mistakes stop the server with a message that says what is wrong.
- `content/`: your own pages. `content/about.html` becomes `/about`. Images in `content/images/` are served under `/images/`.

The Apps section comes from `apps` in `site.config.json`. Each app has a name, a description, an optional `homepage` and a list of `downloads` (label and link). With `"apps": []` the section and its menu link disappear.

## Add a tool

Create `tools/<name>/` and add `<name>` to `tools` in `site.config.json`:

- `tool.json`: name, description, section and pages. `"section": "tools"` gives a card, `"own"` a separate homepage section. `"planned": true` lists it as coming soon.
- `page.html`: the content of the page. Header and footer are added around it.
- `<name>.js` and `<name>.css`: loaded on the tool's pages. Shared helpers are in `web/ui.js`.
- `*.test.js`: tests. They are not served.

## Tests

    node --test
    cd server && go vet ./... && go test ./...

Node.js is only needed for the tests.

## City list

The time zone planner uses city data from [GeoNames](https://www.geonames.org/), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and shortened by `dev/make-places.py`. Run that script again to update `tools/timezones/places.js`. The time zone rules themselves come from the visitor's browser.
