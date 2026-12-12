package main

import (
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"

	"wide/h"
)

type stats struct {
	hits, errors, bytes int
	times               []float64
	clients             map[string]struct{}
	hours               map[string]int
}

func main() {
	words, rows := h.Vocabulary(300), make([]string, 200000)
	for i := range rows {
		rows[i] = fmt.Sprintf("10.%d.%d.%d 2024-03-%dT%d:%d %s /%s/%d?q=%s %d %d %v",
			h.Rand(4), h.Rand(40), h.Rand(250), 10+h.Rand(19), 10+h.Rand(13), 10+h.Rand(49), h.Pick([]string{"GET", "GET", "POST"}),
			h.Pick(words), h.Rand(1000), h.Pick(words), h.Pick([]int{200, 200, 200, 404, 500}), h.Rand(50000), h.RandF(9000)/10)
	}
	text := strings.Join(rows, "\n")
	h.Start()
	sum := 0.0
	for range 6 {
		routes := map[string]*stats{}
		for line := range strings.SplitSeq(text, "\n") {
			var f [7]string
			for i := range f {
				f[i], line, _ = strings.Cut(line, " ")
			}
			ip, time, method, url, status, bytes, ms := f[0], f[1], f[2], f[3], f[4], f[5], f[6]
			key := method + " " + url[:1+strings.IndexByte(url[1:], '/')]
			s := routes[key]
			if s == nil {
				s = &stats{clients: map[string]struct{}{}, hours: map[string]int{}}
				routes[strings.Clone(key)] = s // the clone lets key stay on the stack
			}
			s.hits++
			if h.Must(strconv.Atoi(status)) >= 400 {
				s.errors++
			}
			s.bytes += h.Must(strconv.Atoi(bytes))
			s.times = append(s.times, h.Must(strconv.ParseFloat(ms, 64)))
			s.clients[ip] = struct{}{}
			s.hours[time[11:13]]++
		}
		for _, s := range slices.SortedFunc(maps.Values(routes), func(a, b *stats) int { return b.hits - a.hits }) {
			slices.Sort(s.times)
			sum += s.times[int(float64(s.hits)*0.95)] + float64(len(s.clients)) + float64(s.errors)
		}
	}
	h.Done(h.Fixed(sum, 1))
}
