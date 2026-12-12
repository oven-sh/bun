// The programs of this directory in Go: programs NAME THREADS
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
)

func mix(hash int32, value int) int32 { return hash*31 + int32(value) }

type Random struct{ state uint32 }

func newRandom(seed int) *Random { return &Random{uint32(seed)*7919 + 1} }
func (r *Random) below(limit uint32) int {
	r.state = r.state*1664525 + 1013904223
	return int((r.state >> 8) % limit)
}

func hashOf(text string) (hash int32) {
	for i := range len(text) {
		hash = mix(hash, int(text[i]))
	}
	return
}

func run(count int, job func(int) int32) {
	threads, _ := strconv.Atoi(os.Args[2])
	var next, total atomic.Int32
	var group sync.WaitGroup
	for range threads {
		group.Go(func() {
			var sum int32
			for i := int(next.Add(1)); i <= count; i = int(next.Add(1)) {
				sum += job(i - 1)
			}
			total.Add(sum)
		})
	}
	group.Wait()
	fmt.Println(total.Load())
}

func idle(job int) (sum int32) {
	random := newRandom(job)
	for range 100000 {
		sum += int32(random.below(1000))
	}
	return
}

type Expression struct {
	op, value   int32
	left, right *Expression
}

func makeExpression(random *Random, depth int) *Expression {
	if depth == 0 {
		return &Expression{int32(random.below(2)), int32(random.below(9)), nil, nil}
	}
	return &Expression{int32(2 + random.below(2)), 0, makeExpression(random, depth-1), makeExpression(random, depth-1)}
}
func (e *Expression) derive() *Expression {
	if e.op < 2 {
		return &Expression{0, e.op, nil, nil}
	}
	if e.op == 2 {
		return &Expression{2, 0, e.left.derive(), e.right.derive()}
	}
	return &Expression{2, 0, &Expression{3, 0, e.left.derive(), e.right}, &Expression{3, 0, e.left, e.right.derive()}}
}
func (e *Expression) evaluate(x int32) int32 {
	switch e.op {
	case 0:
		return e.value
	case 1:
		return x
	case 2:
		return e.left.evaluate(x) + e.right.evaluate(x)
	}
	return e.left.evaluate(x) * e.right.evaluate(x)
}
func derive(job int) int32 { return makeExpression(newRandom(job), 5).derive().derive().evaluate(3) }

type Item struct {
	Sku   string `json:"sku"`
	Count int    `json:"count"`
	Price int    `json:"price"`
}
type Order struct {
	ID       int    `json:"id"`
	Customer string `json:"customer"`
	Items    []Item `json:"items"`
}

func orders(job int) int32 {
	random := newRandom(job)
	var items []Item
	for range 5 + random.below(20) {
		items = append(items, Item{"sku-" + strconv.Itoa(random.below(100000)), random.below(9), random.below(5000)})
	}
	text, _ := json.Marshal(Order{job, "customer number " + strconv.Itoa(random.below(1000000)), items})
	var order Order
	json.Unmarshal(text, &order)
	hash := int32(len(text))
	for _, item := range order.Items {
		hash = mix(hash, item.Count*item.Price+len(item.Sku))
	}
	return hash
}

type Visit struct{ page, time int }
type Session struct {
	id    int
	user  string
	pages []Visit
}

var shards [64]struct {
	sync.Mutex
	sessions map[int]*Session
}

func sessions(job int) (hash int32) {
	random := newRandom(job)
	for i := range 1000 {
		id := random.below(20000)
		var pages []Visit
		for range 1 + random.below(6) {
			pages = append(pages, Visit{random.below(500), i})
		}
		session := &Session{id, "user" + strconv.Itoa(id), pages}
		for _, visit := range pages {
			hash = mix(hash, visit.page+len(session.user))
		}
		if random.below(8) != 0 {
			continue
		}
		shard := &shards[id%len(shards)]
		shard.Lock()
		if shard.sessions == nil {
			shard.sessions = map[int]*Session{}
		}
		shard.sessions[id] = session
		shard.Unlock()
	}
	return
}

func logs(job int) (sum int32) {
	methods := []string{"GET", "POST", "PUT"}
	random := newRandom(job)
	var lines []string
	for range 300 {
		lines = append(lines, fmt.Sprintf("10.0.%d %s /Items/%d %d", random.below(256), methods[random.below(3)], random.below(40), random.below(9000)))
	}
	bytes := map[string]int{}
	for _, line := range strings.Split(strings.Join(lines, "\n"), "\n") {
		fields := strings.Split(line, " ")
		size, _ := strconv.Atoi(fields[3])
		bytes[fields[1]+strings.ToLower(fields[2])] += size
	}
	for key, total := range bytes {
		sum += hashOf(key) ^ int32(total)
	}
	return
}

func blurOnce(from []int32, step int) []int32 {
	to := make([]int32, len(from))
	for i := step; i < len(from)-step; i++ {
		to[i] = (from[i-step] + 2*from[i] + from[i+step]) >> 2
	}
	return to
}
func blur(job int) (hash int32) {
	random := newRandom(job)
	side := 32 + random.below(96)
	tile := make([]int32, side*side)
	for i := range tile {
		tile[i] = int32(random.below(256))
	}
	for range 2 {
		tile = blurOnce(blurOnce(tile, 1), side)
	}
	for _, value := range tile {
		hash = mix(hash, int(value))
	}
	return
}

func solve(placed []int) (count int32) {
	if len(placed) == 11 {
		return 1
	}
columns:
	for column := range 11 {
		for row, other := range placed {
			if other == column || max(other-column, column-other) == len(placed)-row {
				continue columns
			}
		}
		count += solve(append(slices.Clip(placed), column))
	}
	return
}
func queens(job int) int32 { return solve([]int{job % 11}) }

type Element struct {
	tag, text string
	children  []*Element
}

var tags = []string{"div", "span", "li", "section"}

func makeElement(random *Random, depth int) *Element {
	var children []*Element
	if depth > 0 {
		for range 2 + random.below(4) {
			children = append(children, makeElement(random, depth-1))
		}
	}
	return &Element{tags[random.below(4)], "a < " + strconv.Itoa(random.below(10000)), children}
}
func (e *Element) render() string {
	parts := make([]string, len(e.children))
	for i, child := range e.children {
		parts[i] = child.render()
	}
	return "<" + e.tag + ">" + strings.ReplaceAll(e.text, "<", "&lt;") + strings.Join(parts, "") + "</" + e.tag + ">"
}
func render(job int) int32 { return hashOf(makeElement(newRandom(job), 4).render()) }

type Node struct {
	key, rank   int
	left, right *Node
}

func (t *Node) insert(key, rank int) *Node {
	if t == nil {
		return &Node{key, rank, nil, nil}
	}
	if key < t.key {
		l := t.left.insert(key, rank)
		if l.rank > t.rank {
			return &Node{l.key, l.rank, l.left, &Node{t.key, t.rank, l.right, t.right}}
		}
		return &Node{t.key, t.rank, l, t.right}
	}
	r := t.right.insert(key, rank)
	if r.rank > t.rank {
		return &Node{r.key, r.rank, &Node{t.key, t.rank, t.left, r.left}, r.right}
	}
	return &Node{t.key, t.rank, t.left, r}
}
func (t *Node) fold(hash int32) int32 {
	if t == nil {
		return hash
	}
	return t.right.fold(mix(t.left.fold(hash), t.key))
}
func treap(job int) int32 {
	random := newRandom(job)
	var tree *Node
	for range 10000 {
		tree = tree.insert(random.below(1000000), random.below(1000000))
	}
	return tree.fold(0)
}

func life(job int) int32 {
	random := newRandom(job)
	alive := map[int]bool{}
	for range 1500 {
		alive[(100+random.below(64))*1024+100+random.below(64)] = true
	}
	for range 16 {
		counts := map[int]int{}
		for cell := range alive {
			for _, d := range []int{-1025, -1024, -1023, -1, 1, 1023, 1024, 1025} {
				counts[cell+d]++
			}
		}
		next := map[int]bool{}
		for cell, count := range counts {
			if count == 3 || (count == 2 && alive[cell]) {
				next[cell] = true
			}
		}
		alive = next
	}
	return int32(len(alive))
}

type Message struct {
	time    int
	subject string
}

const batches = 30000

var post struct {
	sync.Mutex
	queue [64][]Message
	sent  int
}

func mail(job int) (sum int32) {
	random := newRandom(job)
	var batch []Message
	for i := range 150 {
		batch = append(batch, Message{random.below(5000)*256 + i, "re: " + strconv.Itoa(random.below(99999))})
	}
	post.Lock()
	index := post.sent % len(post.queue)
	taken := [][]Message{post.queue[index]}
	post.queue[index] = batch
	if post.sent++; post.sent == batches {
		taken = append(taken, post.queue[:]...)
	}
	post.Unlock()
	for _, each := range taken {
		slices.SortFunc(each, func(a, b Message) int { return a.time - b.time })
		var hash int32
		for _, message := range each {
			hash = mix(hash, int(hashOf(message.subject)))
		}
		sum += hash
	}
	return
}

func main() {
	program := map[string]struct {
		count int
		job   func(int) int32
	}{
		"idle": {2000, idle}, "derive": {150000, derive}, "json": {150000, orders}, "sessions": {5000, sessions},
		"logs": {8000, logs}, "blur": {15000, blur}, "queens": {440, queens}, "render": {18000, render},
		"treap": {500, treap}, "life": {400, life}, "mail": {batches, mail},
	}[os.Args[1]]
	run(program.count, program.job)
}
