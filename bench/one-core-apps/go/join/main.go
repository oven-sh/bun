package main

import (
	"cmp"
	"slices"

	"wide/h"
)

type customer struct {
	id           int
	name, region string
}

type item struct {
	sku   string
	qty   int
	price float64
}

type order struct {
	id, customerID int
	status         string
	items          []item
}

type row struct {
	item
	order  int
	region string
	total  float64
}

type summary struct {
	region, sku string
	total       float64
}

func main() {
	words := h.Vocabulary(500)
	customers := make([]customer, 20000)
	for id := range customers {
		customers[id] = customer{id, h.Pick(words), words[h.Rand(12)]}
	}
	orders := make([]order, 150000)
	for id := range orders {
		o := order{id: id, customerID: h.Rand(20000), status: h.Pick([]string{"paid", "paid", "open", "void"})}
		o.items = make([]item, 1+h.Rand(4))
		for i := range o.items {
			o.items[i] = item{h.Pick(words), 1 + h.Rand(5), h.RandF(10000) / 100}
		}
		orders[id] = o
	}
	h.Start()
	sum := 0.0
	for range 8 {
		byID := make(map[int]*customer, len(customers))
		for i := range customers {
			byID[customers[i].id] = &customers[i]
		}
		live, count := make([]*order, 0, len(orders)), 0
		for i := range orders {
			if o := &orders[i]; o.status != "void" {
				live = append(live, o)
				count += len(o.items)
			}
		}
		rows := make([]row, 0, count)
		for _, o := range live {
			for _, it := range o.items {
				rows = append(rows, row{it, o.id, byID[o.customerID].region, float64(it.qty) * it.price})
			}
		}
		groups := map[string]map[string][]*row{}
		for i := range rows {
			r := &rows[i]
			skus := groups[r.region]
			if skus == nil {
				skus = map[string][]*row{}
				groups[r.region] = skus
			}
			skus[r.sku] = append(skus[r.sku], r)
		}
		for region, skus := range groups {
			totals := make([]summary, 0, len(skus))
			for sku, l := range skus {
				total := 0.0
				for _, r := range l {
					total += r.total
				}
				totals = append(totals, summary{region, sku, total})
			}
			slices.SortFunc(totals, func(a, b summary) int { return cmp.Compare(b.total, a.total) })
			sum += totals[0].total
		}
	}
	h.Done(h.Fixed(sum, 2))
}
