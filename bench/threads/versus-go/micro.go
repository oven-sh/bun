package main

import (
	"strconv"
	"strings"
	"sync"
)

type Tree struct{ left, right *Tree }

func buildTree(depth int) *Tree {
	if depth == 0 {
		return &Tree{}
	}
	return &Tree{buildTree(depth - 1), buildTree(depth - 1)}
}

func buildTreeIn(slab *Slab[Tree], depth int) *Tree {
	tree := &slab.take(1)[0]
	if depth > 0 {
		*tree = Tree{buildTreeIn(slab, depth-1), buildTreeIn(slab, depth-1)}
	}
	return tree
}

func countTree(tree *Tree) int {
	if tree.left == nil {
		return 1
	}
	return 1 + countTree(tree.left) + countTree(tree.right)
}

func treesMain() {
	trees := make([]*Tree, 16)
	build := buildTree
	if tuned {
		build = func(depth int) *Tree { return buildTreeIn(new(Slab[Tree]), depth) }
	}
	measure(func() (total int) {
		var wg sync.WaitGroup
		for i := range trees {
			if serial {
				trees[i] = build(size)
			} else {
				wg.Go(func() { trees[i] = build(size) })
			}
		}
		wg.Wait()
		extra["beforeWalk"] = elapsed()
		for _, tree := range trees {
			total += countTree(tree)
		}
		return
	}, same)
}

func spawnMain() {
	measure(func() (total int) {
		var results [16]int
		var wg sync.WaitGroup
		var tasks [16]func()
		for i := range tasks {
			tasks[i] = func() { results[i] = i + 1; wg.Done() }
		}
		for range size / 16 {
			for i := range results {
				if tuned {
					wg.Add(1)
					go tasks[i]()
				} else {
					wg.Go(func() { results[i] = i + 1 })
				}
			}
			wg.Wait()
			for _, result := range results {
				total += result
			}
		}
		return
	}, same)
}

func pingMain() {
	measure(func() (value int) {
		there, back := make(chan int, 1), make(chan int, 1)
		go func() {
			for value := range there {
				back <- value + 1
			}
		}()
		for range size {
			there <- value + 1
			value = <-back
		}
		return
	}, same)
}

func churn(value int32, steps int) int32 {
	for range steps {
		value = mix(value, value>>15) ^ 1
	}
	return value
}

func forkTree(seed int32, leaves int) int32 {
	if leaves == 1 {
		return churn(seed, 1200)
	}
	if serial {
		return mix(forkTree(seed, leaves/2), forkTree(seed^int32(leaves), leaves/2)>>1)
	}
	var left struct {
		sync.WaitGroup
		result int32
	}
	left.Add(1)
	go func() { left.result = forkTree(seed, leaves/2); left.Done() }()
	right := forkTree(seed^int32(leaves), leaves/2)
	left.Wait()
	return mix(left.result, right>>1)
}

func fanoutMain() {
	measure(func() int {
		seed := int32(1)
		if option == "tree" {
			for range size / 1024 {
				seed = forkTree(seed, 1024)
			}
			return int(seed)
		}
		var results [64]int32
		var wg sync.WaitGroup
		for range size / 64 {
			for i := range results {
				if serial {
					results[i] = churn(seed^int32(i), 6000)
				} else {
					wg.Go(func() { results[i] = churn(seed^int32(i), 6000) })
				}
			}
			wg.Wait()
			for _, result := range results {
				seed = mix(seed, result)
			}
		}
		return int(seed)
	}, same)
}

func handoffMain() {
	first, second, _ := strings.Cut(option, ",")
	count, steps := must(strconv.Atoi(first)), must(strconv.Atoi(second))
	measure(func() (total int) {
		values := make([]int32, count)
		for id := range values {
			values[id] = int32(id)
		}
		if serial {
			for range size / count {
				received := values[count-1]
				for id, value := range values {
					values[id], received = churn(mix(value, received>>1), steps), value
				}
			}
		} else {
			inboxes := make([]chan int32, count)
			for id := range inboxes {
				inboxes[id] = make(chan int32, 1)
			}
			var wg sync.WaitGroup
			for id, value := range values {
				wg.Go(func() {
					for range size / count {
						inboxes[(id+1)%count] <- value
						value = churn(mix(value, <-inboxes[id]>>1), steps)
					}
					values[id] = value
				})
			}
			wg.Wait()
		}
		for _, value := range values {
			total += int(value)
		}
		return
	}, same)
}
