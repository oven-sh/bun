package main

import (
	"strconv"
	"strings"
	"sync"
)

func tasksMain() {
	words := lines("words.txt")
	number, isPooled := strings.CutSuffix(option, ",pooled")
	candidates := must(strconv.Atoi(number))
	measure(func() []Suggestion {
		results := make([]Suggestion, size)
		task := func(i int) { results[i] = suggest(words, i*7919%len(words), candidates) }
		if serial || isPooled || tuned {
			batch := 1
			if tuned {
				batch = max(1, size/cores/256)
			}
			onEveryCore(func(next func() int) int {
				for first := next() * batch; first < size; first = next() * batch {
					for i := first; i < min(size, first+batch); i++ {
						task(i)
					}
				}
				return 0
			})
			return results
		}
		var wg sync.WaitGroup
		for i := range size {
			wg.Go(func() { task(i) })
		}
		wg.Wait()
		return results
	}, func(results []Suggestion) int {
		var hash int32
		for _, result := range results {
			hash = mix(mix(hash, int32(result.index)), int32(result.distance))
		}
		return int(hash)
	})
}
