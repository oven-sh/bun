package main

import (
	"cmp"
	"slices"
	"strings"
	"sync"
)

type Record struct {
	name  string
	score int32
}

type Scratch struct {
	scores map[string]int32
	all    []Record
}

var scratches = sync.Pool{New: func() any { return &Scratch{scores: map[string]int32{}} }}

func buildRecords(words []string, i int, inputs [][]Record) []Record {
	scores := map[string]int32{}
	var all []Record
	if tuned {
		scratch := scratches.Get().(*Scratch)
		defer func() { scratch.all = all; scratches.Put(scratch) }()
		scores, all = scratch.scores, scratch.all[:0]
		clear(scores)
	}
	for _, input := range inputs {
		for _, record := range input {
			scores[record.name] += record.score
		}
	}
	for k := range 500 {
		scores[words[(i*7919+k*31)%len(words)]+".o"] = int32(k)
	}
	all = slices.Grow(all, len(scores))
	for name, score := range scores {
		all = append(all, Record{name, churn(score^int32(i), 4) >> 8 & 65535})
	}
	slices.SortFunc(all, func(a, b Record) int {
		if a.score != b.score {
			return cmp.Compare(a.score, b.score)
		}
		return strings.Compare(a.name, b.name)
	})
	return slices.Clone(all[:500])
}

func dagMain() {
	words := lines("words.txt")
	measure(func() [][]Record {
		results, done := make([][]Record, size), make([]chan struct{}, size)
		task := func(i int) {
			var inputs [][]Record
			if i >= 64 {
				for _, k := range []int{1, 8, 29} {
					j := i&^63 - 64 + (i+k)&63
					<-done[j]
					inputs = append(inputs, results[j])
				}
			}
			results[i] = buildRecords(words, i, inputs)
			close(done[i])
		}
		for i := range size {
			done[i] = make(chan struct{})
			if serial {
				task(i)
			} else {
				go task(i)
			}
		}
		for _, finished := range done {
			<-finished
		}
		return results
	}, func(results [][]Record) int {
		var hash int32
		for _, records := range results {
			for _, record := range records {
				hash = mix(mix(hash, hashOf(record.name)), record.score)
			}
		}
		return int(hash)
	})
}
