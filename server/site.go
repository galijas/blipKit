package main

import (
	"bytes"
	"errors"
	"fmt"
	"html"
	"html/template"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// view is what the page templates in web/ can use.
type view struct {
	Site     Config
	Title    string // empty on the homepage
	Desc     string
	Path     string
	ToolID   string // set on tool pages; loads that tool's css and js
	Cards    []Tool
	Sections []Tool
	Menu     []Tool // every tool that can be opened, in the order of the homepage
	Body     template.HTML
}

var (
	contentName = regexp.MustCompile(`^[a-z0-9-]+$`)
	firstH1     = regexp.MustCompile(`(?is)<h1[^>]*>(.*?)</h1>`)
	symbolID    = regexp.MustCompile(`<symbol id="([a-z0-9-]+)"`)
	anyTag      = regexp.MustCompile(`<[^>]*>`)
)

// loadIcons returns a function that gives the icon of a tool, or nothing if the
// sprite has none with that name. The icons are hidden from screen readers,
// because the name is always next to them.
func loadIcons(root string) (func(string) template.HTML, error) {
	sprite, err := os.ReadFile(filepath.Join(root, "web/icons/sprite.svg"))
	if err != nil {
		return nil, err
	}
	known := map[string]bool{}
	for _, m := range symbolID.FindAllSubmatch(sprite, -1) {
		known[string(m[1])] = true
	}
	return func(name string) template.HTML {
		if !known[name] {
			return ""
		}
		return template.HTML(`<svg class="icon" width="24" height="24" aria-hidden="true"><use href="/web/icons/sprite.svg#` + name + `"/></svg>`)
	}, nil
}

// newSite builds the handler for one loaded configuration.
func newSite(root string, b *backend) (http.Handler, error) {
	cfg, tools, err := loadConfig(root, b.names)
	if err != nil {
		return nil, err
	}
	icon, err := loadIcons(root)
	if err != nil {
		return nil, err
	}
	tpl, err := template.New("").Funcs(template.FuncMap{"icon": icon}).ParseFiles(
		filepath.Join(root, "web/layout.html"), filepath.Join(root, "web/home.html"))
	if err != nil {
		return nil, err
	}
	base := view{Site: cfg, Desc: cfg.Tagline}
	for _, t := range tools {
		if t.Section == "own" {
			base.Sections = append(base.Sections, t)
		} else {
			base.Cards = append(base.Cards, t)
		}
	}

	for _, t := range append(slices.Clone(base.Cards), base.Sections...) {
		if !t.Planned {
			base.Menu = append(base.Menu, t)
		}
	}

	render := func(w http.ResponseWriter, status int, v view) {
		var out bytes.Buffer
		if err := tpl.ExecuteTemplate(&out, "layout.html", v); err != nil {
			log.Print(err)
			http.Error(w, "Internal error", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(status)
		w.Write(out.Bytes())
	}
	notFound := func(w http.ResponseWriter) {
		v := base
		v.Title = "Page not found"
		v.Body = `<h1>Page not found</h1><p>There is nothing at this address. <a href="/">Go to the homepage</a>.</p>`
		render(w, http.StatusNotFound, v)
	}

	mux := http.NewServeMux()

	// Tools with a server part: their API, and a plain text version of their
	// page for command line programs.
	textPages := map[string]http.HandlerFunc{}
	hasLookup := slices.ContainsFunc(tools, func(t Tool) bool { return t.ID == "lookup" && !t.Planned })
	for _, t := range tools {
		if t.ID == "myip" && !t.Planned {
			mux.HandleFunc("GET /api/myip", b.limited(b.myIP(cfg, hasLookup)))
			textPages[t.ID] = b.limited(b.plainIP)
		}
		if t.ID == "lookup" && !t.Planned {
			if b.lookups == nil {
				return nil, errors.New("the lookup tool is not set up")
			}
			b.lookups.register(mux, b)
		}
	}

	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		var body bytes.Buffer
		if err := tpl.ExecuteTemplate(&body, "home.html", base); err != nil {
			log.Print(err)
			http.Error(w, "Internal error", http.StatusInternalServerError)
			return
		}
		v := base
		v.Path = "/"
		v.Body = template.HTML(body.String())
		render(w, http.StatusOK, v)
	})

	for _, t := range tools {
		if t.Planned {
			continue
		}
		// page.html is our own trusted file, never visitor input.
		body, err := os.ReadFile(filepath.Join(root, "tools", t.ID, "page.html"))
		if err != nil {
			return nil, err
		}
		if i := icon(t.ID); i != "" {
			body = bytes.Replace(body, []byte("<h1>"), []byte(`<h1 class="with-icon">`+i), 1)
		}
		for _, p := range t.Pages {
			v := base
			v.Title, v.Desc, v.Path, v.ToolID = p.Title, t.Description, p.Path, t.ID
			v.Body = template.HTML(body)
			mux.HandleFunc("GET "+p.Path, func(w http.ResponseWriter, r *http.Request) {
				if text := textPages[t.ID]; text != nil {
					w.Header().Set("Vary", "User-Agent, Accept")
					if wantsText(r) {
						text(w, r)
						return
					}
				}
				render(w, http.StatusOK, v)
			})
		}
		// /subnet leads to /subnet/calculate.
		if short := "/" + t.ID; t.Path() != short {
			mux.Handle("GET "+short, http.RedirectHandler(t.Path(), http.StatusFound))
		}
		// Only css and js are public: not tests, tool.json or page.html.
		mux.HandleFunc("GET /tools/"+t.ID+"/{file}", func(w http.ResponseWriter, r *http.Request) {
			f := r.PathValue("file")
			ext := filepath.Ext(f)
			if (ext != ".js" && ext != ".css") || strings.HasSuffix(f, ".test.js") || strings.ContainsAny(f, `/\`) {
				notFound(w)
				return
			}
			http.ServeFile(w, r, filepath.Join(root, "tools", t.ID, f))
		})
	}

	for _, f := range []string{"style.css", "ui.js", "ip.js", "theme.js", "menu.js", "home.js", "background.js",
		"fonts/inter-latin.woff2", "fonts/inter-latin-ext.woff2",
		"icons/sprite.svg", "icons/blipkit.svg", "icons/blipkit.ico", "icons/apple-touch-icon.png"} {
		mux.HandleFunc("GET /web/"+f, func(w http.ResponseWriter, r *http.Request) {
			http.ServeFile(w, r, filepath.Join(root, "web", f))
		})
	}
	// The accent colours come from the config, so they get a small generated file.
	mux.HandleFunc("GET /web/theme.css", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
		fmt.Fprintf(w, ":root{--accent:light-dark(%s,%s)}\n", cfg.Colours.AccentLight, cfg.Colours.AccentDark)
	})
	mux.HandleFunc("GET /images/{file}", func(w http.ResponseWriter, r *http.Request) {
		f := r.PathValue("file")
		if strings.HasPrefix(f, ".") || strings.ContainsAny(f, `/\`) {
			notFound(w)
			return
		}
		http.ServeFile(w, r, filepath.Join(root, "content/images", f))
	})

	// Everything else: content/about.html is served as /about.
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/")
		if !contentName.MatchString(name) {
			notFound(w)
			return
		}
		body, err := os.ReadFile(filepath.Join(root, "content", name+".html"))
		if err != nil {
			notFound(w)
			return
		}
		v := base
		v.Path = r.URL.Path
		v.Title = name
		if m := firstH1.FindSubmatch(body); m != nil {
			v.Title = html.UnescapeString(anyTag.ReplaceAllString(string(m[1]), ""))
		}
		v.Body = template.HTML(body)
		render(w, http.StatusOK, v)
	})
	return secure(cfg, b.ipHosts(cfg, mux)), nil
}

// secure adds the same protective headers to every response. The content
// security policy lets the browser load and call this site only, plus the two
// address hosts if they are set.
func secure(cfg Config, next http.Handler) http.Handler {
	connect := "'self'"
	for _, h := range []string{cfg.IPv4Host, cfg.IPv6Host} {
		if h != "" {
			connect += " https://" + h
		}
	}
	policy := "default-src 'self'; connect-src " + connect + "; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", policy)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		// Browsers may keep files but must ask whether they changed, so an
		// update shows up straight away.
		h.Set("Cache-Control", "no-cache")
		next.ServeHTTP(w, r)
	})
}
