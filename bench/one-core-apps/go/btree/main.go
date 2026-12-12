package main

import (
	"iter"
	"slices"
	"strconv"
	"strings"

	"wide/h"
)

const order = 32

type page[K comparable, V any] struct {
	leaf     bool
	keys     []K
	values   []V
	children []*page[K, V]
	next     *page[K, V]
}

func newPage[K comparable, V any](leaf bool) *page[K, V] {
	p := &page[K, V]{leaf: leaf, keys: make([]K, 0, order)}
	if leaf {
		p.values = make([]V, 0, order)
	} else {
		p.children = make([]*page[K, V], 0, order+1)
	}
	return p
}

type btree[K comparable, V any] struct {
	root    *page[K, V]
	compare func(a, b K) int
}

func newTree[K comparable, V any](compare func(a, b K) int) *btree[K, V] {
	return &btree[K, V]{newPage[K, V](true), compare}
}

func (t *btree[K, V]) upper(keys []K, key K) int {
	lo, hi := 0, len(keys)
	for lo < hi {
		m := int(uint(lo+hi) >> 1)
		if t.compare(keys[m], key) <= 0 {
			lo = m + 1
		} else {
			hi = m
		}
	}
	return lo
}

func (t *btree[K, V]) leaf(key K) *page[K, V] {
	p := t.root
	for !p.leaf {
		p = p.children[t.upper(p.keys, key)]
	}
	return p
}

func (t *btree[K, V]) get(key K) (v V, ok bool) {
	p := t.leaf(key)
	if i := t.upper(p.keys, key) - 1; i >= 0 && p.keys[i] == key {
		return p.values[i], true
	}
	return v, false
}

func (t *btree[K, V]) from(key K) iter.Seq2[K, V] {
	return func(yield func(K, V) bool) {
		for p := t.leaf(key); p != nil; p = p.next {
			for i := t.upper(p.keys, key); i < len(p.keys); i++ {
				if !yield(p.keys[i], p.values[i]) {
					return
				}
			}
		}
	}
}

func (t *btree[K, V]) set(key K, value V) {
	if k, right := t.insert(t.root, key, value); right != nil {
		r := newPage[K, V](false)
		r.keys = append(r.keys, k)
		r.children = append(r.children, t.root, right)
		t.root = r
	}
}

func (t *btree[K, V]) insert(p *page[K, V], key K, value V) (sep K, right *page[K, V]) {
	i := t.upper(p.keys, key)
	if p.leaf {
		if i > 0 && p.keys[i-1] == key {
			p.values[i-1] = value
		} else {
			p.keys = slices.Insert(p.keys, i, key)
			p.values = slices.Insert(p.values, i, value)
		}
	} else if k, r := t.insert(p.children[i], key, value); r != nil {
		p.keys = slices.Insert(p.keys, i, k)
		p.children = slices.Insert(p.children, i+1, r)
	}
	if len(p.keys) < order {
		return sep, nil
	}
	const half = order / 2
	right = newPage[K, V](p.leaf)
	right.keys = append(right.keys, p.keys[half:]...)
	if p.leaf {
		right.values = append(right.values, p.values[half:]...)
		p.keys, p.values = p.keys[:half], p.values[:half]
		right.next, p.next = p.next, right
		return right.keys[0], right
	}
	right.children = append(right.children, p.children[half:]...)
	sep = p.keys[half-1]
	p.keys, p.children = p.keys[:half-1], p.children[:half]
	return sep, right
}

func main() {
	h.Start()
	nums := newTree[int, int](func(a, b int) int { return a - b })
	names := newTree[string, int](strings.Compare)
	sum := 0
	for i := range 400000 {
		nums.set(h.Rand(300000), i)
		names.set("user"+strconv.Itoa(h.Rand(50000)), i)
		a, _ := nums.get(h.Rand(300000))
		b, _ := names.get("user" + strconv.Itoa(h.Rand(50000)))
		sum += a + b
		if i%16 == 0 {
			k := 0
			for _, v := range nums.from(h.Rand(300000)) {
				sum += v
				if k++; k == 40 {
					break
				}
			}
		}
	}
	h.Done(sum)
}
