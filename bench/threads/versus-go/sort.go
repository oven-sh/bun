package main

import (
	"slices"
	"strings"
	"sync"
)

// Both slices hold the same items. Leaves them sorted in `to`.
func mergeSort(from, to []string) {
	if len(to) < 2 {
		return
	}
	middle := len(to) / 2
	if serial || len(to) <= 4096 {
		mergeSort(to[:middle], from[:middle])
		mergeSort(to[middle:], from[middle:])
	} else {
		var wg sync.WaitGroup
		wg.Go(func() { mergeSort(to[:middle], from[:middle]) })
		mergeSort(to[middle:], from[middle:])
		wg.Wait()
	}
	i, j := 0, middle
	for k := range to {
		if j == len(to) || i < middle && from[i] <= from[j] {
			to[k] = from[i]
			i++
		} else {
			to[k] = from[j]
			j++
		}
	}
}

func sortMain() {
	var items []string
	for _, path := range lines("files.txt") {
		if items = append(items, strings.Split(read(path), "\n")...); len(items) >= size {
			break
		}
	}
	items = items[:size]
	measure(func() []string {
		mergeSort(slices.Clone(items), items)
		return items
	}, func(sorted []string) int {
		var hash int32
		for _, line := range sorted {
			hash = mix(hash, hashOf(line))
		}
		return int(hash)
	})
}
