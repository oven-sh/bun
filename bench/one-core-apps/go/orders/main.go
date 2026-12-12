package main

import (
	"slices"

	"wide/h"
)

type order struct {
	id         int
	buy        bool
	price, qty int
}

type trade struct{ price, qty, maker, taker int }

type level struct {
	price int
	queue []*order
}

type side struct {
	levels []level
	sign   int
}

func (s *side) find(price int) int {
	lo, hi := 0, len(s.levels)
	for lo < hi {
		m := int(uint(lo+hi) >> 1)
		if s.levels[m].price*s.sign < price*s.sign {
			lo = m + 1
		} else {
			hi = m
		}
	}
	return lo
}

func (s *side) add(o *order) {
	if i := s.find(o.price); i < len(s.levels) && s.levels[i].price == o.price {
		s.levels[i].queue = append(s.levels[i].queue, o)
	} else {
		s.levels = slices.Insert(s.levels, i, level{o.price, []*order{o}})
	}
}

func (s *side) best() *level {
	if len(s.levels) == 0 {
		return nil
	}
	return &s.levels[len(s.levels)-1]
}

type book struct {
	bids, asks side
	open       map[int]*order
}

// submit appends the order's trades to trades.
func (b *book) submit(trades []trade, o order) []trade {
	own, other := &b.asks, &b.bids
	if o.buy {
		own, other = other, own
	}
	for o.qty > 0 {
		best := other.best()
		if best == nil || (o.price-best.price)*own.sign < 0 {
			break
		}
		top := best.queue[0]
		qty := min(top.qty, o.qty)
		if qty != 0 {
			trades = append(trades, trade{best.price, qty, top.id, o.id})
		}
		top.qty -= qty
		o.qty -= qty
		if top.qty == 0 {
			best.queue[0] = nil
			best.queue = best.queue[1:]
			delete(b.open, top.id)
			if len(best.queue) == 0 {
				other.levels = other.levels[:len(other.levels)-1]
			}
		}
	}
	if o.qty != 0 {
		resting := o
		own.add(&resting)
		b.open[o.id] = &resting
	}
	return trades
}

func (b *book) cancel(id int) {
	if o := b.open[id]; o != nil {
		o.qty = 0
		delete(b.open, id)
	}
}

func main() {
	symbols, books := h.Vocabulary(16), map[string]*book{}
	for _, s := range symbols {
		books[s] = &book{side{sign: 1}, side{sign: -1}, map[int]*order{}}
	}
	h.Start()
	sum := 0
	var trades []trade
	for id := range 4000000 {
		b := books[h.Pick(symbols)]
		if h.Rand(5) == 0 {
			b.cancel(id - h.Rand(200))
			continue
		}
		trades = b.submit(trades[:0], order{id, h.Rand(2) != 0, 1000 + h.Rand(40) + (id>>12)&63, 1 + h.Rand(100)})
		for _, t := range trades {
			sum += t.price * t.qty
		}
	}
	h.Done(sum)
}
