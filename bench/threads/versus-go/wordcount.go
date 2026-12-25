package main

import (
	"bytes"
	"strings"
	"sync"
)

func countWords(paths []string, next func() int) map[string]*int {
	counts := map[string]*int{}
	var buffer bytes.Buffer
	for file := next(); file < len(paths); file = next() {
		text := readInto(&buffer, paths[file])
		for i := 0; i < len(text); i++ {
			if end := endOfWord(text, i); end > i {
				count := counts[text[i:end]]
				if count == nil {
					count = new(int)
					counts[strings.Clone(text[i:end])] = count
				}
				*count++
				i = end
			}
		}
	}
	return counts
}

func mergeWord(total map[string]*int, word string, count *int) {
	if known := total[word]; known != nil {
		*known += *count
	} else {
		total[word] = count
	}
}

// Each core deals its words out by hash, and then merges one shard.
func countIntoShards(paths []string) []map[string]*int {
	type Count struct {
		word  string
		count *int
	}
	var mutex sync.Mutex
	var parts [][][]Count
	onEveryCore(func(next func() int) int {
		counts := countWords(paths, next)
		part := make([][]Count, cores)
		for shard := range part {
			part[shard] = make([]Count, 0, len(counts)/cores*9/8)
		}
		for word, count := range counts {
			shard := uint32(hashOf(word)) % uint32(cores)
			part[shard] = append(part[shard], Count{word, count})
		}
		mutex.Lock()
		defer mutex.Unlock()
		parts = append(parts, part)
		return 0
	})
	extra["beforeMerge"] = elapsed()
	shards := make([]map[string]*int, cores)
	onEveryCore(func(next func() int) int {
		shard := next()
		shards[shard] = make(map[string]*int, 2*len(parts[0][shard]))
		for _, part := range parts {
			for _, entry := range part[shard] {
				mergeWord(shards[shard], entry.word, entry.count)
			}
		}
		return 0
	})
	return shards
}

func wordcountMain() {
	paths := lines("files.txt")[:size]
	measure(func() []map[string]*int {
		if tuned && cores > 1 {
			return countIntoShards(paths)
		}
		parts := make(chan map[string]*int, cores)
		go func() {
			onEveryCore(func(next func() int) int {
				parts <- countWords(paths, next)
				return 0
			})
			close(parts)
		}()
		total := <-parts
		extra["beforeMerge"] = elapsed()
		for part := range parts {
			for word, count := range part {
				mergeWord(total, word, count)
			}
		}
		return []map[string]*int{total}
	}, func(shards []map[string]*int) (sum int) {
		for _, shard := range shards {
			for word, count := range shard {
				sum += int(mix(hashOf(word), int32(*count)))
			}
		}
		return
	})
}
