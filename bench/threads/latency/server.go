package main

import (
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"runtime"
	"strconv"
	"sync/atomic"
)

type Item struct {
	sku             string
	quantity, price int
}
type Record struct {
	id    int
	name  string
	items []*Item
}
type Row struct {
	ID    int      `json:"id"`
	Name  string   `json:"name"`
	Total int      `json:"total"`
	Skus  []string `json:"skus"`
}

func env(k string) int { n, _ := strconv.Atoi(os.Getenv(k)); return n }
func build(id int) *Record {
	items := make([]*Item, 0, 6)
	for k := 0; k < 6; k++ {
		items = append(items, &Item{strconv.Itoa(id*8 + k + 100000000), (id + k) % 7, (id*3 + k) % 1000})
	}
	return &Record{id, strconv.Itoa(id + 1000000000), items}
}
func main() {
	count, writes, reads := env("RECORDS"), env("WRITES"), env("READS")
	table := make([]atomic.Pointer[Record], count)
	for id := range table {
		table[id].Store(build(id))
	}
	runtime.GC()
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		panic(err)
	}
	fmt.Println(l.Addr().(*net.TCPAddr).Port, m.HeapAlloc>>20)
	http.Serve(l, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seed, _ := strconv.Atoi(r.URL.Path[1:])
		rows := make([]Row, 0, reads)
		for k := 0; k < reads; k++ {
			seed = seed * 48271 % 2147483647
			id := seed % count
			record, skus, total := table[id].Load(), make([]string, 0, 4), 0
			for _, item := range record.items {
				total += item.quantity * item.price
				if item.quantity > 3 {
					skus = append(skus, item.sku)
				}
			}
			rows = append(rows, Row{record.id, record.name, total, skus})
			if k < writes {
				table[id].Store(build(id))
			}
		}
		body, _ := json.Marshal(rows)
		w.Header().Set("Content-Type", "text/plain")
		w.Header().Set("Content-Length", strconv.Itoa(len(body)))
		w.Write(body)
	}))
}
