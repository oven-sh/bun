// The Go side of run.mjs: sync FAMILY VARIANT ROW TASKS TURNS
package main

import (
	"fmt"
	"hash/maphash"
	"os"
	"strconv"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

var (
	variant, row string
	tasks, turns int
)

func next(x uint32) uint32 {
	x ^= x << 13
	x ^= x >> 17
	return x ^ (x << 5)
}

func work(x uint32, steps int) uint32 {
	for i := 0; i < steps; i++ {
		x = next(x)
	}
	return x
}

func seed(task int) uint32 { return uint32(task+1)*0x3779b1 | 1 }

func peakMemory() int64 {
	var usage syscall.Rusage
	syscall.Getrusage(syscall.RUSAGE_SELF, &usage)
	return usage.Maxrss
}

var memoryAtStart = peakMemory()
var afterwards = func() int { return 0 }

func measure(body func(int) int, check func(int) int) {
	start := time.Now()
	var group sync.WaitGroup
	var sum atomic.Int64
	for task := range tasks {
		group.Go(func() { sum.Add(int64(body(task))) })
	}
	group.Wait()
	sum.Add(int64(afterwards()))
	fmt.Println(time.Since(start).Nanoseconds(), check(int(sum.Load())), peakMemory(), memoryAtStart)
}

type account struct {
	lock    sync.Mutex
	balance int
}

func newAccount() *account {
	if variant == "padded" {
		return &new(struct {
			account
			_ [112]byte
		}).account
	}
	return new(account)
}

func locks() {
	accounts := make([]*account, tasks)
	if row == "bank" {
		accounts = make([]*account, 4096)
	}
	for i := range accounts {
		accounts[i] = newAccount()
	}
	total := func(sum int) int {
		for i, a := range accounts {
			sum += a.balance * (i + 1)
		}
		return sum
	}
	count := func(a *account) int {
		for range turns {
			a.lock.Lock()
			a.balance++
			a.lock.Unlock()
		}
		return 0
	}
	switch row {
	case "own":
		measure(func(task int) int { accounts[task] = newAccount(); return count(accounts[task]) }, total)
	case "hot":
		measure(func(int) int { return count(accounts[0]) }, total)
	case "work":
		measure(func(task int) int {
			a, x := accounts[0], seed(task)
			for range turns {
				a.lock.Lock()
				a.balance++
				a.lock.Unlock()
				x = work(x, 100)
			}
			return int(x & 1)
		}, total)
	case "bank":
		measure(func(task int) int {
			x := seed(task)
			for range turns {
				x = next(x)
				a, b := x&4095, x>>12&4095
				if a == b {
					continue
				}
				from, to := accounts[min(a, b)], accounts[max(a, b)]
				from.lock.Lock()
				to.lock.Lock()
				from.balance--
				to.balance++
				to.lock.Unlock()
				from.lock.Unlock()
			}
			return 0
		}, total)
	}
}

type counter struct {
	count atomic.Int64
	_     [120]byte
}

type node struct {
	value int
	next  *node
}

func newCounter() *counter {
	c := new(counter)
	c.count.Store(1)
	return c
}

func atomics() {
	counters := make([]*counter, tasks)
	for i := range counters {
		counters[i] = newCounter()
	}
	total := func(sum int) int {
		for _, c := range counters {
			sum += int(c.count.Load())
		}
		return sum
	}
	add := func(c *counter) int {
		for range turns {
			c.count.Add(1)
		}
		return 0
	}
	switch row {
	case "add-own":
		measure(func(task int) int { return add(counters[task]) }, total)
	case "add-hot":
		measure(func(int) int { return add(counters[0]) }, total)
	case "store-own":
		measure(func(task int) int {
			c := counters[task]
			for i := range turns {
				c.count.Store(int64(i))
			}
			return 0
		}, total)
	case "load":
		measure(func(int) int {
			c, seen := counters[0], 0
			for range turns {
				if c.count.Load() == 1 {
					seen++
				}
			}
			return seen
		}, total)
	case "cas-hot":
		measure(func(int) int {
			c := counters[0]
			for range turns {
				for old := c.count.Load(); !c.count.CompareAndSwap(old, old+1); old = c.count.Load() {
				}
			}
			return 0
		}, total)
	case "stack":
		stack := new(struct {
			top atomic.Pointer[node]
			_   [120]byte
		})
		measure(func(int) int {
			sum := 0
			for i := range turns {
				n := &node{value: i & 7}
				for {
					top := stack.top.Load()
					n.next = top
					if stack.top.CompareAndSwap(top, n) {
						break
					}
				}
				for {
					if top := stack.top.Load(); stack.top.CompareAndSwap(top, top.next) {
						sum += top.value
						break
					}
				}
			}
			return sum
		}, total)
	}
}

type queue struct {
	lock              sync.Mutex
	head, tail, size  int
	items             []uint32
	notEmpty, notFull sync.Cond
	channel           chan uint32
	_                 [80]byte
}

func (q *queue) send(item uint32) {
	q.lock.Lock()
	for q.size == len(q.items) {
		q.notFull.Wait()
	}
	q.items[q.tail] = item
	if q.tail++; q.tail == len(q.items) {
		q.tail = 0
	}
	q.size++
	q.lock.Unlock()
	q.notEmpty.Signal()
}

func (q *queue) receive() uint32 {
	q.lock.Lock()
	for q.size == 0 {
		q.notEmpty.Wait()
	}
	item := q.items[q.head]
	if q.head++; q.head == len(q.items) {
		q.head = 0
	}
	q.size--
	q.lock.Unlock()
	q.notFull.Signal()
	return item
}

func queues() {
	count, capacity, steps := 1, 128, 0
	switch row {
	case "pairs":
		count = tasks / 2
	case "work":
		steps = 500
	case "short":
		capacity = 4
	}
	all := make([]*queue, count)
	for i := range all {
		q := &queue{items: make([]uint32, capacity), channel: make(chan uint32, capacity)}
		q.notEmpty.L, q.notFull.L = &q.lock, &q.lock
		all[i] = q
	}
	measure(func(task int) int {
		q, sum := all[task/2%count], 0
		switch channel := q.channel; {
		case variant == "chan" && task&1 == 1:
			for range turns {
				sum += int(work(<-channel, steps) & 7)
			}
		case variant == "chan":
			for i := range turns {
				channel <- work(uint32(i), steps)
			}
		case task&1 == 1:
			for range turns {
				sum += int(work(q.receive(), steps) & 7)
			}
		default:
			for i := range turns {
				q.send(work(uint32(i), steps))
			}
		}
		return sum
	}, func(sum int) int { return sum })
}

const shardBits = 10

type shard[K comparable] struct {
	lock    sync.Mutex
	rw      sync.RWMutex
	entries map[K]int
	_       [24]byte
}

// One type for all variants, so that no call goes through an interface.
type table[K comparable] struct {
	any    *sync.Map
	isRW   bool
	mask   uint32
	shards []shard[K]
}

func newTable[K comparable]() *table[K] {
	t := &table[K]{isRW: variant != "sharded"}
	if variant == "sync.Map" {
		t.any = new(sync.Map)
	} else if variant != "RWMutex" {
		t.mask = 1<<shardBits - 1
	}
	t.shards = make([]shard[K], t.mask+1)
	for i := range t.shards {
		t.shards[i].entries = map[K]int{}
	}
	return t
}

func (t *table[K]) get(key K, hash uint32) (value int, found bool) {
	if t.any != nil {
		boxed, _ := t.any.Load(key)
		value, found = boxed.(int)
	} else if s := &t.shards[hash&t.mask]; t.isRW {
		s.rw.RLock()
		value, found = s.entries[key]
		s.rw.RUnlock()
	} else {
		s.lock.Lock()
		value, found = s.entries[key]
		s.lock.Unlock()
	}
	return
}

func (t *table[K]) set(key K, hash uint32, value int) {
	if t.any != nil {
		t.any.Store(key, value)
	} else if s := &t.shards[hash&t.mask]; t.isRW {
		s.rw.Lock()
		s.entries[key] = value
		s.rw.Unlock()
	} else {
		s.lock.Lock()
		s.entries[key] = value
		s.lock.Unlock()
	}
}

func (t *table[K]) remove(key K, hash uint32) {
	if t.any != nil {
		t.any.Delete(key)
	} else if s := &t.shards[hash&t.mask]; t.isRW {
		s.rw.Lock()
		delete(s.entries, key)
		s.rw.Unlock()
	} else {
		s.lock.Lock()
		delete(s.entries, key)
		s.lock.Unlock()
	}
}

func (t *table[K]) plusSize(sum int) int {
	if t.any != nil {
		t.any.Range(func(_, _ any) bool { sum++; return true })
	}
	for i := range t.shards {
		sum += len(t.shards[i].entries)
	}
	return sum
}

func (t *table[K]) iterate() (sum int) {
	if t.any != nil {
		t.any.Range(func(_, value any) bool { sum += value.(int) & 7; return true })
	}
	for i := range t.shards {
		for _, value := range t.shards[i].entries {
			sum += value & 7
		}
	}
	return
}

const size = 1 << 16

func keyAt(i int) int       { return i * 0x3779b1 & 0x3fffffff }
func spread(key int) uint32 { return uint32(key) * 0x9e3779b1 >> (32 - shardBits) }

func numbers(writesIn128 uint32) {
	t := newTable[int]()
	for i := range size {
		t.set(keyAt(i), spread(keyAt(i)), i&7)
	}
	measure(func(task int) int {
		sum, x := 0, seed(task)
		for i := range turns {
			x = next(x)
			at := int(x & (size - 1))
			if key := keyAt(at); x>>25 < writesIn128 {
				t.set(key, spread(key), i<<3|at&7)
			} else {
				value, _ := t.get(key, spread(key))
				sum += value & 7
			}
		}
		return sum
	}, t.plusSize)
}

func strings(writesIn128 uint32) {
	t, hashSeed := newTable[string](), maphash.MakeSeed()
	hash := func(key string) uint32 {
		if t.mask == 0 {
			return 0
		}
		return uint32(maphash.String(hashSeed, key))
	}
	for i := range size {
		key := "user:" + strconv.Itoa(keyAt(i))
		t.set(key, hash(key), i&7)
	}
	keys := make([]string, size)
	for i := range keys {
		keys[i] = "user:" + strconv.Itoa(keyAt(i))
	}
	measure(func(task int) int {
		sum, x := 0, seed(task)
		for i := range turns {
			x = next(x)
			at := int(x & (size - 1))
			if key := keys[at]; x>>25 < writesIn128 {
				t.set(key, hash(key), i<<3|at&7)
			} else {
				value, _ := t.get(key, hash(key))
				sum += value & 7
			}
		}
		return sum
	}, t.plusSize)
}

func churn(writesIn128 uint32) {
	t := newTable[int]()
	for i := range size {
		if i&256 != 0 {
			t.set(keyAt(i), spread(keyAt(i)), i)
		}
	}
	measure(func(task int) int {
		wrong, x := 0, seed(task)
		for range turns {
			x = next(x)
			at := int(x & (size - 1))
			own := at&-tasks | task
			if x>>25 >= writesIn128 {
				if value, found := t.get(keyAt(at), spread(keyAt(at))); found && value != at {
					wrong++
				}
			} else if x&size != 0 {
				t.set(keyAt(own), spread(keyAt(own)), own)
			} else {
				t.remove(keyAt(own), spread(keyAt(own)))
			}
		}
		return wrong
	}, t.plusSize)
}

func maps() {
	switch row {
	case "read":
		numbers(1)
	case "write":
		numbers(64)
	case "read-strings":
		strings(1)
	case "write-strings":
		strings(64)
	case "read-churn":
		churn(2)
	case "churn":
		churn(64)
	case "grow", "grow-iterate":
		t := newTable[int]()
		if row == "grow-iterate" {
			afterwards = t.iterate
		}
		measure(func(task int) int {
			for i := range turns {
				key := keyAt(task*turns + i)
				t.set(key, spread(key), i)
			}
			return 0
		}, t.plusSize)
	}
}

func main() {
	variant, row = os.Args[2], os.Args[3]
	tasks, _ = strconv.Atoi(os.Args[4])
	turns, _ = strconv.Atoi(os.Args[5])
	map[string]func(){"lock": locks, "atomics": atomics, "queue": queues, "map": maps}[os.Args[1]]()
}
