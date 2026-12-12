package main

import (
	"wide/h"
)

type queue[T any] struct {
	a    []T
	less func(a, b T) bool
}

func (q *queue[T]) push(x T) {
	q.a = append(q.a, x)
	a := q.a
	for i := len(a) - 1; i > 0; {
		p := (i - 1) / 2
		if !q.less(a[i], a[p]) {
			break
		}
		a[i], a[p] = a[p], a[i]
		i = p
	}
}

func (q *queue[T]) pop() T {
	last := len(q.a) - 1
	top := q.a[0]
	q.a[0] = q.a[last]
	q.a = q.a[:last]
	a := q.a
	for i := 0; ; {
		m := i
		if c := 2*i + 1; c < len(a) && q.less(a[c], a[m]) {
			m = c
		}
		if c := 2*i + 2; c < len(a) && q.less(a[c], a[m]) {
			m = c
		}
		if m == i {
			return top
		}
		a[i], a[m] = a[m], a[i]
		i = m
	}
}

type request struct {
	key  int
	sent float64
}

type emitter map[string][]func(request, bool)

func (e emitter) on(name string, f func(request, bool)) { e[name] = append(e[name], f) }

func (e emitter) emit(name string, req request, hit bool) {
	for _, f := range e[name] {
		f(req, hit)
	}
}

type entry struct {
	prev, next *entry
	key        int
	at         float64
}

func (e *entry) unlink() { e.prev.next, e.next.prev = e.next, e.prev }

// The ring through root stands in for a JavaScript Map's insertion order.
type lru struct {
	entries map[int]*entry
	root    entry
	max     int
}

func newLRU(max int) *lru {
	c := &lru{entries: make(map[int]*entry, max+1), max: max}
	c.root.prev, c.root.next = &c.root, &c.root
	return c
}

func (c *lru) pushBack(e *entry) {
	e.prev, e.next = c.root.prev, &c.root
	e.prev.next, c.root.prev = e, e
}

func (c *lru) get(key int) *entry {
	e := c.entries[key]
	if e != nil {
		e.unlink()
		c.pushBack(e)
	}
	return e
}

func (c *lru) set(key int, at float64) {
	if e := c.entries[key]; e != nil {
		e.at = at
		return
	}
	e := &entry{key: key, at: at}
	c.entries[key] = e
	c.pushBack(e)
	if len(c.entries) > c.max {
		oldest := c.root.next
		oldest.unlink()
		delete(c.entries, oldest.key)
	}
}

type event struct {
	time float64
	run  func()
}

type server struct {
	emitter
	cache *lru
}

func earlier(a, b event) bool { return a.time < b.time }

var (
	events   = queue[event]{less: earlier}
	servers  [8]server
	now, sum float64
)

func after(d float64, run func()) { events.push(event{now + d, run}) }

func (s *server) handle(req request) {
	hit := s.cache.get(req.key) != nil
	d := 0.5
	if !hit {
		d = 5 + h.RandF(100)/10
	}
	after(d, func() {
		if !hit {
			s.cache.set(req.key, now)
		}
		s.emit("done", req, hit)
	})
}

func send() {
	key := h.Rand(1 + h.Rand(5000))
	servers[key%8].handle(request{key, now})
}

func main() {
	for i := range servers {
		servers[i] = server{emitter{}, newLRU(200)}
		servers[i].on("done", func(req request, hit bool) {
			d := now - req.sent
			if hit {
				d++
			}
			sum += d
			after(h.RandF(50)/10, send)
		})
	}
	h.Start()
	for range 1000 {
		send()
	}
	for range 2500000 {
		e := events.pop()
		now = e.time
		e.run()
	}
	h.Done(h.Fixed(sum, 1))
}
