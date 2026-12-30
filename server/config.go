package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// Config mirrors site.config.json, the only file (besides content/) that
// differs between one site and another.
type Config struct {
	Name    string `json:"name"`
	Tagline string `json:"tagline"`
	Domain  string `json:"domain"`
	// Optional names that exist only in IPv4 (A record) and only in IPv6 (AAAA
	// record). What's My IP needs them to show both addresses.
	IPv4Host string  `json:"ipv4Host"`
	IPv6Host string  `json:"ipv6Host"`
	Colours  Colours `json:"colours"`
	// Dots behind the pages, moving on the homepage. When off, that script is not loaded.
	Background bool     `json:"background"`
	Tools      []string `json:"tools"` // enabled tools, in homepage order
	Apps       []App    `json:"apps"`
	Links      []Link   `json:"links"` // footer links
}

type Colours struct {
	AccentLight string `json:"accentLight"`
	AccentDark  string `json:"accentDark"`
}

type App struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Homepage    string `json:"homepage"`
	Downloads   []Link `json:"downloads"`
}

type Link struct {
	Label string `json:"label"`
	URL   string `json:"url"`
}

// Tool is read from tools/<id>/tool.json, so adding a tool needs no Go change.
type Tool struct {
	ID          string `json:"-"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Section     string `json:"section"` // "tools" (a card) or "own" (its own homepage section)
	Planned     bool   `json:"planned"` // listed on the homepage, but not built yet
	Pages       []Page `json:"pages"`   // the first page is the one the homepage links to
}

type Page struct {
	Path  string `json:"path"`
	Title string `json:"title"`
}

func (t Tool) Path() string {
	if len(t.Pages) == 0 {
		return ""
	}
	return t.Pages[0].Path
}

var (
	hexColour = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	hostName  = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]+$`)
	toolID    = regexp.MustCompile(`^[a-z0-9-]+$`)
)

// readJSON rejects unknown fields, so a typo in the config is reported
// instead of being silently ignored.
func readJSON(path string, into any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(into); err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	return nil
}

func checkURL(s string) error {
	if strings.HasPrefix(s, "/") && !strings.HasPrefix(s, "//") {
		return nil
	}
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http" && u.Scheme != "mailto") {
		return fmt.Errorf("%q is not a web link", s)
	}
	return nil
}

// hostNames can be given on the command line. If domain is set, all three
// replace the ones in site.config.json. install.sh uses this, so that the
// answers given there do not change a file that is in git.
type hostNames struct{ domain, ipv4Host, ipv6Host string }

func loadConfig(root string, names hostNames) (Config, []Tool, error) {
	var c Config
	if err := readJSON(filepath.Join(root, "site.config.json"), &c); err != nil {
		return c, nil, err
	}
	if names.domain != "" {
		c.Domain, c.IPv4Host, c.IPv6Host = names.domain, names.ipv4Host, names.ipv6Host
	}
	if c.Name == "" {
		return c, nil, errors.New("site.config.json: name is empty")
	}
	for _, h := range []string{c.Domain, c.IPv4Host, c.IPv6Host} {
		if h != "" && !hostName.MatchString(h) {
			return c, nil, fmt.Errorf("site.config.json: %q is not a host name in lower case, such as example.com", h)
		}
	}
	if (c.IPv4Host != "" || c.IPv6Host != "") && c.Domain == "" {
		return c, nil, errors.New("site.config.json: ipv4Host and ipv6Host also need domain")
	}
	if c.Domain != "" && (c.IPv4Host == c.Domain || c.IPv6Host == c.Domain) || c.IPv4Host != "" && c.IPv4Host == c.IPv6Host {
		return c, nil, errors.New("site.config.json: domain, ipv4Host and ipv6Host must all be different")
	}
	for _, colour := range []string{c.Colours.AccentLight, c.Colours.AccentDark} {
		if !hexColour.MatchString(colour) {
			return c, nil, fmt.Errorf("site.config.json: colour %q must look like #1a2b3c", colour)
		}
	}
	links := append([]Link{}, c.Links...)
	for _, a := range c.Apps {
		links = append(links, a.Downloads...)
		if a.Homepage != "" {
			links = append(links, Link{URL: a.Homepage})
		}
	}
	for _, l := range links {
		if err := checkURL(l.URL); err != nil {
			return c, nil, fmt.Errorf("site.config.json: %w", err)
		}
	}

	var tools []Tool
	taken := map[string]string{}
	for _, id := range c.Tools {
		if !toolID.MatchString(id) {
			return c, nil, fmt.Errorf("site.config.json: bad tool name %q", id)
		}
		t := Tool{ID: id}
		err := readJSON(filepath.Join(root, "tools", id, "tool.json"), &t)
		if errors.Is(err, fs.ErrNotExist) {
			return c, nil, fmt.Errorf("site.config.json: there is no tool called %q", id)
		} else if err != nil {
			return c, nil, err
		}
		if t.Section != "tools" && t.Section != "own" {
			return c, nil, fmt.Errorf("tool %s: section must be \"tools\" or \"own\"", id)
		}
		if !t.Planned && len(t.Pages) == 0 {
			return c, nil, fmt.Errorf("tool %s: no pages", id)
		}
		for _, p := range t.Pages {
			if other, dup := taken[p.Path]; dup {
				return c, nil, fmt.Errorf("tools %s and %s both use %s", other, id, p.Path)
			}
			taken[p.Path] = id
		}
		tools = append(tools, t)
	}
	return c, tools, nil
}
