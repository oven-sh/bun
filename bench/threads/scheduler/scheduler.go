// The programs of scheduler.mjs. They use channels where that uses a Lock and a Condition, except for ping-cond.
package main

import (
	"fmt"
	"os"
	"runtime"
	"strconv"
	"sync"
	"sync/atomic"
	"time"
)

func size(fallback int) int {
	if len(os.Args) > 2 {
		fallback, _ = strconv.Atoi(os.Args[2])
	}
	return fallback
}

func measure(unit string, run func() int) {
	run()
	start := time.Now()
	count := run()
	fmt.Printf("%.1f %s\n", time.Since(start).Seconds()*map[string]float64{"ns": 1e9, "ms": 1e3}[unit]/float64(count), unit)
}

func start(count int, run func(int)) *sync.WaitGroup {
	var group sync.WaitGroup
	group.Add(count)
	for i := 0; i < count; i++ {
		go func(i int) { run(i); group.Done() }(i)
	}
	return &group
}

func fib(n int) int {
	if n < 2 {
		return n
	}
	return fib(n-1) + fib(n-2)
}

func forkFib(n, cutoff int) int {
	if n < cutoff {
		return fib(n)
	}
	var other struct {
		sync.WaitGroup
		result int
	}
	other.Add(1)
	go func() { other.result = forkFib(n-1, cutoff); other.Done() }()
	own := forkFib(n-2, cutoff)
	other.Wait()
	return own + other.result
}

func skynet(first, count int) (sum int) {
	if count == 1 {
		return first
	}
	var results [10]int
	start(10, func(i int) { results[i] = skynet(first+i*count/10, count/10) }).Wait()
	for _, result := range results {
		sum += result
	}
	return
}

func parkAll(count int, work func(int)) func() {
	var waiting atomic.Int64
	gate := make(chan int)
	group := start(count, func(i int) { waiting.Add(1); <-gate; work(i) })
	for waiting.Load() < int64(count) {
		time.Sleep(time.Millisecond)
	}
	return func() { close(gate); group.Wait() }
}

func rss() (pages float64) {
	text, _ := os.ReadFile("/proc/self/statm")
	fmt.Sscan(string(text), &pages, &pages)
	return pages * 4
}

func channels(count, capacity int) []chan int {
	all := make([]chan int, count)
	for i := range all {
		all[i] = make(chan int, capacity)
	}
	return all
}

func main() {
	const rounds = 200000
	switch os.Args[1] {
	case "spawn", "spawn-main":
		batch := size(16)
		measure("ns", func() (sum int) {
			var group sync.WaitGroup
			for ; sum < 1e6; sum += batch {
				group.Add(batch)
				for i := 0; i < batch; i++ {
					go group.Done()
				}
				group.Wait()
			}
			return
		})
	case "stolen":
		batch, total := size(1), 20000
		if batch > 1 {
			total = 1e6
		}
		measure("ns", func() int {
			var done atomic.Int64
			run := func() { done.Add(1) }
			for started := batch; started <= total; started += batch {
				for i := 0; i < batch; i++ {
					go run()
				}
				for done.Load() < int64(started) {
				}
			}
			return total
		})
	case "stages":
		measure("ms", func() int {
			all := channels(2, 1)
			start(2, func(side int) {
				for i := 0; i < 1000; i++ {
					if side == 0 {
						all[0] <- i
						fib(25)
						<-all[1]
					} else {
						all[1] <- <-all[0]
						fib(25)
					}
				}
			}).Wait()
			return 1
		})
	case "ping", "ping-main", "ping-child":
		measure("ns", func() int {
			all := channels(2*size(1), 0)
			start(len(all), func(side int) {
				for i := 0; i < rounds; i++ {
					if side&1 == 0 {
						all[side^1] <- i
						<-all[side]
					} else {
						all[side^1] <- <-all[side]
					}
				}
			}).Wait()
			return rounds * size(1)
		})
	case "ping-cond":
		measure("ns", func() int {
			var lock sync.Mutex
			condition, hits := sync.NewCond(&lock), 0
			start(2, func(side int) {
				for i := 0; i < rounds; i++ {
					lock.Lock()
					for hits&1 != side {
						condition.Wait()
					}
					hits++
					condition.Signal()
					lock.Unlock()
				}
			}).Wait()
			return rounds
		})
	case "ring":
		count := size(1000)
		measure("ns", func() int {
			slots, laps := channels(count, 1), (2000000+count-1)/count
			group := start(count, func(i int) {
				for lap := 0; lap < laps; lap++ {
					slots[(i+1)%count] <- <-slots[i]
				}
			})
			slots[0] <- 0
			group.Wait()
			return laps * count
		})
	case "fib":
		measure("ms", func() int { return forkFib(34, 2) / 5702887 })
	case "fib-cutoff":
		measure("ms", func() int { return forkFib(44, size(20)) / 701408733 })
	case "skynet":
		measure("ms", func() int { return skynet(0, 1e6) / 499999500000 })
	case "uneven":
		count := size(1024)
		measure("ms", func() int {
			parkAll(count, func(i int) {
				if i*7919%count < 16 {
					fib(36)
				}
			})()
			return 1
		})
	case "sleep":
		count, before, first := size(1e5), rss(), time.Now()
		var waiting atomic.Int64
		group := start(count, func(int) { waiting.Add(1); time.Sleep(3 * time.Second) })
		for waiting.Load() < int64(count) {
			time.Sleep(time.Millisecond)
		}
		started, each := time.Since(first).Milliseconds(), (rss()-before)/float64(count)
		group.Wait()
		fmt.Printf("%.2f KB; start %d ms, all %d ms\n", each, started, time.Since(first).Milliseconds())
	case "graph":
		const width, layers = 32, 64
		work := size(26)
		measure("ms", func() int {
			done, results := channels(width*layers, 0), make([]int, width*layers)
			start(len(done), func(i int) {
				sum := 0
				for k := 0; k < 3 && i >= width; k++ {
					input := i - i%width - width + (i*7+k*11)%width
					<-done[input]
					sum += results[input]
				}
				results[i] = (sum + fib(work)) % 1009
				close(done[i])
			}).Wait()
			return 1
		})
	case "phases":
		count, rounds := runtime.GOMAXPROCS(0), size(2000)
		measure("ms", func() int {
			condition, arrived := sync.NewCond(new(sync.Mutex)), 0
			start(count, func(int) {
				data := make([]int32, 160_000)
				for round := 1; round <= rounds; round++ {
					for i, at := 0, 0; i < 20_000; i++ {
						at = (at + 7919*16) % 160_000
						data[at] += int32(i)
					}
					condition.L.Lock()
					if arrived++; arrived == round*count {
						condition.Broadcast()
					}
					for arrived < round*count {
						condition.Wait()
					}
					condition.L.Unlock()
				}
			}).Wait()
			return 1
		})
	case "park":
		count, before, last := size(1e6), rss(), time.Now()
		lap := func() int64 { passed := time.Since(last); last = time.Now(); return passed.Milliseconds() }
		release := parkAll(count, func(int) {})
		started := lap()
		runtime.GC()
		collected, each := lap(), (rss()-before)/float64(count)
		release()
		fmt.Printf("%.2f KB; start %d ms, full collection %d ms, finish %d ms\n", each, started, collected, lap())
	}
}
