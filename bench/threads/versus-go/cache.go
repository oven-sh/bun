package main

import (
	"bytes"
	"strings"
	"sync"

	"github.com/puzpuzpuz/xsync/v4"
)

type Analysis struct {
	parts []string
	score int
}

func analyze(word string) *Analysis {
	result, start := &Analysis{}, 0
	for i := 1; i <= len(word); i++ {
		if i == len(word) || word[i] < 'a' && word[i-1] >= 'a' {
			part := strings.ToLower(word[start:i])
			result.parts = append(result.parts, part)
			result.score += int(hashOf(part) & 15)
			start = i
		}
	}
	return result
}

func cacheMain() {
	paths := lines("files.txt")[:size]
	private := map[string]*Analysis{}
	var shared sync.Map
	typed := xsync.NewMap[string, *Analysis]()
	lookUp := func(word string) *Analysis {
		if serial {
			entry := private[word]
			if entry == nil {
				key := strings.Clone(word)
				entry = analyze(key)
				private[key] = entry
			}
			return entry
		}
		if tuned {
			entry, isKnown := typed.Load(word)
			if !isKnown {
				key := strings.Clone(word)
				entry, _ = typed.LoadOrStore(key, analyze(key))
			}
			return entry
		}
		entry, isKnown := shared.Load(word)
		if !isKnown {
			key := strings.Clone(word)
			entry, _ = shared.LoadOrStore(key, analyze(key))
		}
		return entry.(*Analysis)
	}
	measure(func() int {
		return onEveryCore(func(next func() int) (total int) {
			var buffer bytes.Buffer
			for file := next(); file < size; file = next() {
				text := readInto(&buffer, paths[file])
				for i := 0; i < len(text); i++ {
					if end := endOfWord(text, i); end > i {
						entry := lookUp(text[i:end])
						total += entry.score + len(entry.parts)
						i = end
					}
				}
			}
			return
		})
	}, same)
}
