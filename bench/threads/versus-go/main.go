// The counterpart of lib/harness.mjs and lib/text.mjs. Usage: versus-go PROGRAM serial|parallel
package main

import (
	"bytes"
	"encoding/json"
	"os"
	"runtime"
	"runtime/debug"
	"runtime/pprof"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"
)

var (
	serial = os.Args[2] == "serial"
	cores  = must(strconv.Atoi(os.Getenv("CORES")))
	size   = must(strconv.Atoi(os.Getenv("SIZE")))
	option = os.Getenv("OPTION")
	extra  = map[string]any{}
	start  time.Time
)

var programs = map[string]func(){
	"sort": sortMain, "tasks": tasksMain, "pipeline": pipelineMain, "parse": parseMain, "wordcount": wordcountMain,
	"cache": cacheMain, "graph": graphMain, "graph-flat": graphFlatMain, "blocked": blockedMain, "trees": treesMain,
	"spawn": spawnMain, "ping": pingMain, "fanout": fanoutMain, "handoff": handoffMain, "probe": probeMain,
	"dag": dagMain,
}

func main() { programs[os.Args[1]]() }

func must[T any](value T, err error) T {
	if err != nil {
		panic(err)
	}
	return value
}

func read(path string) string {
	bytes := must(os.ReadFile(path))
	if tuned {
		return unsafe.String(unsafe.SliceData(bytes), len(bytes))
	}
	return string(bytes)
}

// The text is only valid until the next call with the same buffer.
func readInto(buffer *bytes.Buffer, path string) string {
	if !tuned {
		return read(path)
	}
	file := must(os.Open(path))
	defer file.Close()
	buffer.Reset()
	must(buffer.ReadFrom(file))
	return unsafe.String(unsafe.SliceData(buffer.Bytes()), buffer.Len())
}

// Hands out pieces of large allocations.
type Slab[T any] []T

func (s *Slab[T]) take(count int) []T {
	if len(*s) < count {
		*s = make([]T, max(count, 4096))
	}
	taken := (*s)[:count:count]
	*s = (*s)[count:]
	return taken
}

func input(name string) string   { return os.Getenv("INPUTS") + "/" + name }
func lines(name string) []string { return strings.Split(read(input(name)), "\n") }
func elapsed() float64           { return time.Since(start).Seconds() * 1e3 }
func same(sum int) int           { return sum }

func megabytes(field string) float64 {
	_, rest, _ := strings.Cut(read("/proc/self/status"), field+":")
	return must(strconv.ParseFloat(strings.Fields(rest)[0], 64)) / 1024
}

func measure[T any](work func() T, checksum func(T) int) {
	runtime.GC()
	// Only now, so that the garbage of reading the input does not add to the peak.
	if percent := os.Getenv("GC_PERCENT"); tuned && percent != "" {
		debug.SetGCPercent(must(strconv.Atoi(percent)))
	}
	if path := os.Getenv("PROFILE"); path != "" {
		must(0, pprof.StartCPUProfile(must(os.Create(path))))
	}
	rssBefore := megabytes("VmRSS")
	var before, after syscall.Rusage
	syscall.Getrusage(syscall.RUSAGE_SELF, &before)
	start = time.Now()
	result := work()
	ms := elapsed()
	syscall.Getrusage(syscall.RUSAGE_SELF, &after)
	pprof.StopCPUProfile()
	report := map[string]any{
		"ms":        ms,
		"user":      float64(after.Utime.Nano()-before.Utime.Nano()) / 1e6,
		"system":    float64(after.Stime.Nano()-before.Stime.Nano()) / 1e6,
		"faults":    after.Minflt - before.Minflt,
		"sleeps":    after.Nvcsw - before.Nvcsw,
		"rssBefore": rssBefore,
		"rss":       megabytes("VmHWM"),
		"rssFile":   megabytes("RssFile"),
		"checksum":  checksum(result),
	}
	for key, value := range extra {
		report[key] = value
	}
	json.NewEncoder(os.Stdout).Encode(report)
}

// Calls work once for each core and adds up the results. Every call of next returns another index.
func onEveryCore(work func(next func() int) int) int {
	if serial {
		i := -1
		return work(func() int { i++; return i })
	}
	var counter, sum atomic.Int64
	var wg sync.WaitGroup
	for range cores {
		wg.Go(func() { sum.Add(int64(work(func() int { return int(counter.Add(1) - 1) }))) })
	}
	wg.Wait()
	return int(sum.Load())
}

// Spins on every core, to see how many of them a process can have right now.
func probeMain() {
	measure(func() int {
		return onEveryCore(func(func() int) int {
			for elapsed() < 40 {
			}
			return 0
		})
	}, same)
}

func isWordPart(c byte) bool {
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_' || c == '$'
}

func endOfWord(text string, i int) int {
	for i < len(text) && isWordPart(text[i]) {
		i++
	}
	return i
}

func mix(hash, value int32) int32 { return (hash ^ value) * 16777619 }

func hashOf(text string) int32 {
	hash := int32(17)
	for i := range len(text) {
		hash = mix(hash, int32(text[i]))
	}
	return hash
}

type Suggestion struct{ index, distance int }

func suggest(words []string, index, candidates int) Suggestion {
	word := words[index]
	var row []int32
	if tuned && len(word) < 64 {
		row = make([]int32, 64)[:len(word)+1]
	} else {
		row = make([]int32, len(word)+1)
	}
	best := Suggestion{-1, 1000}
	for k := 1; k <= candidates; k++ {
		at := (index + k) % len(words)
		other := words[at]
		for j := range row {
			row[j] = int32(j)
		}
		for i := range len(other) {
			diagonal, left := int32(i), int32(i+1)
			for j := range len(word) {
				above := row[j+1]
				if word[j] != other[i] {
					diagonal++
				}
				left = min(diagonal, min(above, left)+1)
				row[j+1], diagonal = left, above
			}
		}
		if distance := int(row[len(word)]); distance < best.distance {
			best = Suggestion{at, distance}
		}
	}
	return best
}
