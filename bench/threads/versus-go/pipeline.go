package main

import (
	"bytes"
	"math"
	"strings"
	"sync"
)

func tokenize(block string) []string { return appendTokens(make([]string, 0, len(block)/8), block) }

func appendTokens(tokens []string, block string) []string {
	for i := 0; i < len(block); i++ {
		if end := endOfWord(block, i); end > i {
			tokens = append(tokens, block[i:end])
			i = end
		}
	}
	return tokens
}

func fingerprint(tokens []string) (result int32) {
	var least [16]int32
	for k := range least {
		least[k] = math.MaxInt32
	}
	var previous int32
	for _, token := range tokens {
		hash := hashOf(token)
		pair := mix(previous>>1, hash)
		previous = hash
		for k := range least {
			pair = mix(pair, pair>>15)
			least[k] = min(least[k], pair)
		}
	}
	for _, value := range least {
		result = mix(result, value)
	}
	return
}

var tokenBuffers = sync.Pool{New: func() any { return new([]string) }}

func keysOfFile(text string) (keys []int32) {
	tokens := tokenBuffers.Get().(*[]string)
	defer tokenBuffers.Put(tokens)
	for block := range strings.SplitSeq(text, "\n\n") {
		*tokens = appendTokens((*tokens)[:0], block)
		keys = append(keys, fingerprint(*tokens))
	}
	return
}

func stage[In, Out any](in <-chan In, count int, transform func(In) Out) <-chan Out {
	out := make(chan Out, 256)
	var wg sync.WaitGroup
	for range max(1, count) {
		wg.Go(func() {
			for item := range in {
				out <- transform(item)
			}
		})
	}
	go func() {
		wg.Wait()
		close(out)
	}()
	return out
}

func pipelineMain() {
	paths := lines("files.txt")[:size]
	forEachBlock := func(use func(string)) {
		for _, path := range paths {
			for block := range strings.SplitSeq(read(path), "\n\n") {
				use(block)
			}
		}
	}
	measure(func() map[int32]int {
		copies := map[int32]int{}
		count := func(keys []int32) {
			for _, key := range keys {
				copies[key]++
			}
		}
		if serial && tuned {
			var buffer bytes.Buffer
			for _, path := range paths {
				count(keysOfFile(readInto(&buffer, path)))
			}
			return copies
		}
		if serial {
			forEachBlock(func(block string) { copies[fingerprint(tokenize(block))]++ })
			return copies
		}
		if tuned || option == "batched" {
			texts := make(chan string, 256)
			go func() {
				for _, path := range paths {
					texts <- read(path)
				}
				close(texts)
			}()
			for keys := range stage(texts, cores, keysOfFile) {
				count(keys)
			}
			return copies
		}
		blocks := make(chan string, 256)
		go func() {
			forEachBlock(func(block string) { blocks <- block })
			close(blocks)
		}()
		for key := range stage(stage(blocks, cores/2, tokenize), cores/2, fingerprint) {
			copies[key]++
		}
		return copies
	}, func(copies map[int32]int) (sum int) {
		for key, count := range copies {
			sum += int(mix(key, int32(count)))
		}
		return
	})
}
