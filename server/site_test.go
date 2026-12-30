package main

import (
	"fmt"
	"html"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func testBackend(t *testing.T) *backend {
	t.Helper()
	b, err := newBackend("127.0.0.0/8,::1/128")
	if err != nil {
		t.Fatal(err)
	}
	b.lookups = &lookups{rdap: newRDAP(), dns: &dnsClient{}, answers: newCache(100, 10)}
	return b
}

func get(t *testing.T, h http.Handler, path string) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
	return w
}

func TestRoutes(t *testing.T) {
	site, err := newSite("..", testBackend(t))
	if err != nil {
		t.Fatal(err)
	}
	h := site
	for path, want := range map[string]int{
		"/":                               200,
		"/subnet":                         302,
		"/subnet/calculate":               200,
		"/subnet/split":                   200,
		"/subnet/ranges":                  200,
		"/storage":                        302,
		"/storage/raid":                   200,
		"/storage/zfs":                    200,
		"/lookup":                         200,
		"/tools/lookup/query.js":          200,
		"/myip":                           200,
		"/api/myip":                       200,
		"/api/nothing":                    404,
		"/timezones":                      200,
		"/password":                       200,
		"/transfer":                       200,
		"/chmod":                          200,
		"/diff":                           200,
		"/tools/diff/worker.js":           200,
		"/power/poe":                      200,
		"/power/ups":                      200,
		"/tools/timezones/places.js":      200,
		"/web/ip.js":                      200,
		"/web/ip.test.js":                 404,
		"/tools/subnet/rows.js":           200,
		"/tools/subnet/export.test.js":    404,
		"/tools/subnet/tool.json":         404,
		"/tools/subnet/..%2f..%2fx.js":    404,
		"/web/style.css":                  200,
		"/web/theme.js":                   200,
		"/web/menu.js":                    200,
		"/web/home.js":                    200,
		"/web/background.js":              200,
		"/web/fonts/inter-latin.woff2":    200,
		"/web/icon.svg":                   404,
		"/web/icons/sprite.svg":           200,
		"/web/icons/blipkit.svg":          200,
		"/web/icons/blipkit.ico":          200,
		"/web/icons/apple-touch-icon.png": 200,
		"/web/theme.css":                  200,
		"/about":                          200,
		"/nothing-here":                   404,
		"/site.config.json":               404,
		"/images/.gitkeep":                404,
		"/images/..%2f..%2fREADME.md":     404,
		"/%2e%2e%2fsite.config":           404,
	} {
		w := get(t, h, path)
		if w.Code != want {
			t.Errorf("%s: got %d, want %d", path, w.Code, want)
		}
		// Scripts and styles only from this site, never inline.
		policy := w.Header().Get("Content-Security-Policy")
		if !strings.Contains(policy, "default-src 'self'") || strings.Contains(policy, "unsafe") || strings.Contains(policy, "*") {
			t.Errorf("%s: weak security policy %q", path, policy)
		}
	}
}

// makeRoot copies web/ and writes the given config and one small tool.
func makeRoot(t *testing.T, config string) string {
	t.Helper()
	root := t.TempDir()
	if err := os.CopyFS(filepath.Join(root, "web"), os.DirFS("../web")); err != nil {
		t.Fatal(err)
	}
	write := func(name, text string) {
		p := filepath.Join(root, name)
		os.MkdirAll(filepath.Dir(p), 0o755)
		if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("site.config.json", config)
	write("tools/demo/tool.json", `{"name":"Demo","description":"d","section":"tools","pages":[{"path":"/demo","title":"Demo"}]}`)
	write("tools/demo/page.html", "<h1>Demo</h1>")
	return root
}

func TestToolCanBeSwitchedOff(t *testing.T) {
	colours := `"colours":{"accentLight":"#000000","accentDark":"#ffffff"}`
	on, err := newSite(makeRoot(t, `{"name":"<b>x</b>",`+colours+`,"tools":["demo"]}`), testBackend(t))
	if err != nil {
		t.Fatal(err)
	}
	if c := get(t, on, "/demo").Code; c != 200 {
		t.Errorf("enabled tool: got %d", c)
	}
	if strings.Contains(get(t, on, "/").Body.String(), "<b>x</b>") {
		t.Error("config text was not escaped")
	}
	off, err := newSite(makeRoot(t, `{"name":"x",`+colours+`,"tools":[]}`), testBackend(t))
	if err != nil {
		t.Fatal(err)
	}
	if c := get(t, off, "/demo").Code; c != 404 {
		t.Errorf("disabled tool: got %d", c)
	}
}

func TestAppsComeFromConfig(t *testing.T) {
	colours := `"colours":{"accentLight":"#000000","accentDark":"#ffffff"}`
	home := func(apps string) string {
		site, err := newSite(makeRoot(t, `{"name":"x",`+colours+`,"apps":[`+apps+`]}`), testBackend(t))
		if err != nil {
			t.Fatal(err)
		}
		return get(t, site, "/").Body.String()
	}
	with := home(`{"name":"My app","downloads":[{"label":"Linux","url":"https://example.com/a.deb"}]}`)
	if !strings.Contains(with, "My app") || !strings.Contains(with, `href="https://example.com/a.deb"`) {
		t.Error("the app or its download link is missing")
	}
	if strings.Contains(home(""), "#apps") || strings.Contains(home(""), `id="apps"`) {
		t.Error("the Apps section shows without any apps")
	}
}

func TestBackgroundOnHomepageOnly(t *testing.T) {
	config := `{"name":"x","colours":{"accentLight":"#000000","accentDark":"#ffffff"},"tools":["demo"],"background":%t}`
	for _, on := range []bool{true, false} {
		site, err := newSite(makeRoot(t, fmt.Sprintf(config, on)), testBackend(t))
		if err != nil {
			t.Fatal(err)
		}
		for path, want := range map[string]bool{"/": on, "/demo": false, "/nothing-here": false} {
			page := get(t, site, path).Body.String()
			if strings.Contains(page, "home.js") != want || strings.Contains(page, "<canvas") != want {
				t.Errorf("background %t, %s: want the script and canvas: %t", on, path, want)
			}
			if strings.Contains(page, ` dots">`) != on {
				t.Errorf("background %t, %s: wrong still dots", on, path)
			}
		}
	}
}

func TestDomainFromCommandLine(t *testing.T) {
	root := makeRoot(t, `{"name":"x","domain":"old.example.com","ipv4Host":"ipv4.example.com","colours":{"accentLight":"#000000","accentDark":"#ffffff"}}`)
	c, _, err := loadConfig(root, hostNames{domain: "new.example.com", ipv6Host: "ipv6.new.example.com"})
	if err != nil {
		t.Fatal(err)
	}
	if c.Domain != "new.example.com" || c.IPv4Host != "" || c.IPv6Host != "ipv6.new.example.com" {
		t.Errorf("got %q, %q, %q", c.Domain, c.IPv4Host, c.IPv6Host)
	}
	if _, _, err := loadConfig(root, hostNames{domain: "not a name"}); err == nil {
		t.Error("a bad domain was accepted")
	}
}

func TestBadConfigIsRejected(t *testing.T) {
	ok := `"colours":{"accentLight":"#000000","accentDark":"#ffffff"}`
	for name, config := range map[string]string{
		"typo":         `{"name":"x","nmae":"y",` + ok + `}`,
		"no name":      `{` + ok + `}`,
		"bad colour":   `{"name":"x","colours":{"accentLight":"red;}","accentDark":"#ffffff"}}`,
		"unknown tool": `{"name":"x",` + ok + `,"tools":["missing"]}`,
		"tool path":    `{"name":"x",` + ok + `,"tools":["../web"]}`,
		"bad host":     `{"name":"x","domain":"example.com; x",` + ok + `}`,
		"same host":    `{"name":"x","domain":"example.com","ipv4Host":"example.com",` + ok + `}`,
		"script link":  `{"name":"x",` + ok + `,"links":[{"label":"a","url":"javascript:alert(1)"}]}`,
	} {
		if _, err := newSite(makeRoot(t, config), testBackend(t)); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestAboutPageSaysWhatUsesTheServer(t *testing.T) {
	site, err := newSite("..", testBackend(t))
	if err != nil {
		t.Fatal(err)
	}
	_, tools, err := loadConfig("..", hostNames{})
	if err != nil {
		t.Fatal(err)
	}
	page := html.UnescapeString(ask(site, "/about", "203.0.113.5:1", "", "").Body.String())
	_, rest, ok1 := strings.Cut(page, `<section id="browser">`)
	browser, server, ok2 := strings.Cut(rest, `<section id="server">`)
	if !ok1 || !ok2 {
		t.Fatal("a section is missing")
	}
	usesServer := map[string]bool{"myip": true, "lookup": true}
	for _, tool := range tools {
		item := "<li>" + tool.Name
		if strings.Contains(server, item) != usesServer[tool.ID] || strings.Contains(browser, item) == usesServer[tool.ID] {
			t.Errorf("%s is not listed in the right section", tool.Name)
		}
	}
}

func TestMenuListsEveryTool(t *testing.T) {
	site, err := newSite("..", testBackend(t))
	if err != nil {
		t.Fatal(err)
	}
	cfg, tools, err := loadConfig("..", hostNames{})
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/", "/about", "/power/ups", "/no-such-page"} {
		page := get(t, site, path).Body.String()
		_, rest, _ := strings.Cut(page, `<details id="menu">`)
		menu, _, _ := strings.Cut(rest, "</details>")
		for _, tool := range tools {
			if !tool.Planned && !strings.Contains(menu, `<a href="`+tool.Path()+`"`) {
				t.Errorf("%s: %s is not in the menu", path, tool.Name)
			}
		}
		if marked := strings.Contains(menu, `<a href="/power/poe" aria-current="page">`); marked != (path == "/power/ups") {
			t.Errorf("%s: current tool marked: %v", path, marked)
		}
		if shown := strings.Contains(page, `class="tagline">`+cfg.Tagline); shown != (path == "/") {
			t.Errorf("%s: tagline shown: %v", path, shown)
		}
	}
}

func TestIcons(t *testing.T) {
	site, err := newSite("..", testBackend(t))
	if err != nil {
		t.Fatal(err)
	}
	cfg, tools, err := loadConfig("..", hostNames{})
	if err != nil {
		t.Fatal(err)
	}
	icon := func(name string) string {
		return `<svg class="icon" width="24" height="24" aria-hidden="true"><use href="/web/icons/sprite.svg#` + name + `"/></svg>`
	}
	home := get(t, site, "/").Body.String()
	_, menu, _ := strings.Cut(home, `<details id="menu">`)
	menu, body, _ := strings.Cut(menu, "</details>")
	for _, tool := range tools {
		if strings.Count(menu, icon(tool.ID)) != 1 || strings.Count(body, icon(tool.ID)) != 1 {
			t.Errorf("%s: icon missing in the menu or on the homepage", tool.ID)
		}
		for _, p := range tool.Pages {
			if !strings.Contains(get(t, site, p.Path).Body.String(), `<h1 class="with-icon">`+icon(tool.ID)) {
				t.Errorf("%s: no icon beside the title", p.Path)
			}
		}
	}
	if n := strings.Count(home, icon("apps")); n != len(cfg.Apps) {
		t.Errorf("%d app icons for %d apps", n, len(cfg.Apps))
	}
	// The logo has its own colours. Line icons would lose the theme's colours in an <img>.
	if strings.Count(home, "<img") != 1 || !strings.Contains(home, `<img src="/web/icons/blipkit.svg"`) {
		t.Error("the logo must be the only <img>")
	}
	for path, want := range map[string]string{"sprite.svg": "image/svg+xml", "blipkit.svg": "image/svg+xml", "blipkit.ico": "image/", "apple-touch-icon.png": "image/png"} {
		if got := get(t, site, "/web/icons/"+path).Header().Get("Content-Type"); !strings.HasPrefix(got, want) {
			t.Errorf("%s is sent as %q", path, got)
		}
	}
}

func TestToolWithoutIcon(t *testing.T) {
	site, err := newSite(makeRoot(t, `{"name":"x","colours":{"accentLight":"#000000","accentDark":"#ffffff"},"tools":["demo"]}`), testBackend(t))
	if err != nil {
		t.Fatal(err)
	}
	if page := get(t, site, "/demo").Body.String(); strings.Contains(page, "sprite.svg") || !strings.Contains(page, "<h1>Demo</h1>") {
		t.Error("a tool without an icon should keep its plain title")
	}
}
