package main

import (
	"context"
	"sync"
	"time"
)

// cache keeps answers from other servers for a while. Several visitors asking
// the same question at once share one request.
type cache struct {
	mu      sync.Mutex
	max     int
	entries map[string]*entry
	slots   chan struct{} // limits how many requests run at the same time
	now     func() time.Time
}

type entry struct {
	done    chan struct{}
	value   any
	err     error
	expires time.Time // zero while the request is still running
}

func newCache(max, parallel int) *cache {
	return &cache{max: max, entries: map[string]*entry{}, slots: make(chan struct{}, parallel), now: time.Now}
}

const (
	lookupTimeout = 10 * time.Second
	errorTTL      = 20 * time.Second
)

// get returns the cached answer for key or calls fetch for it. fetch keeps
// running when a visitor leaves, because others may be waiting for it too.
func (c *cache) get(ctx context.Context, key string, ttl time.Duration, fetch func(context.Context) (any, error)) (any, error) {
	c.mu.Lock()
	e := c.entries[key]
	if e == nil || (!e.expires.IsZero() && c.now().After(e.expires)) {
		c.makeRoom()
		e = &entry{done: make(chan struct{})}
		c.entries[key] = e
		go c.run(e, ttl, fetch)
	}
	c.mu.Unlock()
	select {
	case <-e.done:
		return e.value, e.err
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (c *cache) run(e *entry, ttl time.Duration, fetch func(context.Context) (any, error)) {
	ctx, cancel := context.WithTimeout(context.Background(), lookupTimeout)
	defer cancel()
	var value any
	var err error
	select {
	case c.slots <- struct{}{}:
		value, err = fetch(ctx)
		<-c.slots
	case <-ctx.Done():
		err = ctx.Err()
	}
	if err != nil {
		ttl = errorTTL
	}
	c.mu.Lock()
	e.value, e.err, e.expires = value, err, c.now().Add(ttl)
	c.mu.Unlock()
	close(e.done)
}

// makeRoom removes expired answers once the cache is full, then any others.
func (c *cache) makeRoom() {
	if len(c.entries) < c.max {
		return
	}
	now := c.now()
	for k, e := range c.entries {
		if !e.expires.IsZero() && now.After(e.expires) {
			delete(c.entries, k)
		}
	}
	for k := range c.entries {
		if len(c.entries) < c.max {
			return
		}
		delete(c.entries, k)
	}
}
