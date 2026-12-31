# blipKit

A self-hosted website with small network and sysadmin tools, built as a reusable public template. Use "blipKit" in text and lowercase "blipkit" for the binary, systemd service, system user and server paths. How to install and configure it is in `README.md`; keep that file current and short.

The owner is comfortable with Linux, networking and SIP, but is not a full-time developer. Keep the code simple and readable, and explain non-obvious choices briefly.

## Run and test

    cd server && go run . -root .. -dev    # http://127.0.0.1:8080, edits show up on reload
    node --test
    cd server && go vet ./... && go test ./...

Needs Go 1.27 or newer; Node.js only for the tests.

## Layout

- `server/`: one Go program. Serves the pages and the small API on 127.0.0.1, behind Caddy.
- `install.sh` and `deploy/`: install and update on Ubuntu, the systemd files it uses, and `secure.sh` (SSH, firewall, updates). `dev/test-install.sh` tests it on GitHub for every push. Not covered there, so try by hand on a virtual machine after changes: a reboot, and confirming a new SSH port with a real login.
- `web/`: shared page shell, styles (`style.css`), helpers (`ui.js`), IP maths (`ip.js`) and icons (`icons/`; line icons only from `sprite.svg` with `<use>`, never `<img>`; only the logo in the header is an image). Files must also be listed in `server/site.go` to be served.
- `tools/<name>/`: one folder per tool: `tool.json`, `page.html`, `<name>.js`, `<name>.css`, logic modules and `*.test.js`.
- `site.config.json` and `content/`: the only places for personal settings and pages. The `tools` list switches tools on and off and sets their order.

## Tools

| Folder | Tool | Runs in |
|---|---|---|
| `subnet` | Subnet Tools | browser |
| `myip` | What's My IP | server |
| `lookup` | Lookup | server |
| `storage` | RAID & ZFS Calculator | browser |
| `password` | Password Generator | browser |
| `transfer` | Transfer Time Calculator | browser |
| `chmod` | chmod Calculator | browser |
| `diff` | Text Diff | browser |
| `power` | Power Planner | browser |
| `timezones` | Time Zone Planner | browser |

## Rules

- No personal data: no real names, domains, IPs or emails. Use `example.com` and documentation IP ranges.
- No secrets in git. No trackers. No third-party calls with visitor data.
- Run tools in the browser whenever possible. A tool must not depend on another tool's folder; shared code goes in `web/`.
- Input that is safe to share lives after `#` in the URL, never in `?`. Passwords, keys and pasted text never go in the URL, browser storage or logs.
- Never use `Math.random()` for anything secret, and never write your own cryptography.
- Show visitor input and answers from other servers as text, never as HTML (`el()` in `ui.js` does this). The security policy forbids inline scripts and styles.
- Validate everything again on the server and rate-limit every endpoint. Trust `X-Forwarded-For` only from a known proxy. Never connect to private addresses for a visitor.

## Look

- The main result first, in the shared class `answer` (accent colour), the rest under "More details". Red (`--bad`) is only for errors and warnings; exceptions: private address types in Subnet Tools, weekends in the time zone calendar, removed lines in Text Diff. Calculate nothing until the visitor types; examples are placeholders only.
- Thin and quiet: weight 400 or 500 (nothing bolder), 1px lines in `--line`, input borders in `--field`, control height `--control`.
- Check light, dark and phone width (360 px).
- Dates are DD/MM/YYYY and weeks start on Monday. Tool names are capitalised.

## Working style

- Work on one tool at a time, with tests for its logic. Small commits with clear messages.
- When adding a tool, update `README.md`, the table above, `content/about.html` and `server/site_test.go`.
- Ask before pushing, and before touching a real server.
