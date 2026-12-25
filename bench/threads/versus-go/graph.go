package main

import (
	"encoding/binary"
	"os"
)

type Declaration struct {
	id    int32
	edges []Edge
}

type Edge struct {
	to   *Declaration
	cost int32
}

type Entry[T any] struct {
	node     T
	distance int32
}

func push[T any](heap []Entry[T], entry Entry[T]) []Entry[T] {
	heap = append(heap, entry)
	i := len(heap) - 1
	for ; i > 0 && heap[(i-1)/2].distance > entry.distance; i = (i - 1) / 2 {
		heap[i] = heap[(i-1)/2]
	}
	heap[i] = entry
	return heap
}

func pop[T any](heap []Entry[T]) ([]Entry[T], Entry[T]) {
	length := len(heap) - 1
	top, last, i := heap[0], heap[length], 0
	for child := 1; child < length; child = 2*i + 1 {
		if child+1 < length && heap[child+1].distance < heap[child].distance {
			child++
		}
		if heap[child].distance >= last.distance {
			break
		}
		heap[i], i = heap[child], child
	}
	heap[i] = last
	return heap[:length], top
}

func readGraph() (count int, offsets, edges []int32) {
	bytes := must(os.ReadFile(input("graph.bin")))
	ints := make([]int32, len(bytes)/4)
	must(binary.Decode(bytes, binary.LittleEndian, ints))
	count = int(ints[0])
	return count, ints[1 : count+2], ints[count+2:]
}

func graphMain() {
	count, offsets, edges := readGraph()
	nodes := make([]*Declaration, count)
	var nodeSlab Slab[Declaration]
	var edgeSlab Slab[Edge]
	for id := range nodes {
		if tuned {
			nodes[id] = &nodeSlab.take(1)[0]
			*nodes[id] = Declaration{int32(id), edgeSlab.take(int(offsets[id+1]-offsets[id]) / 2)[:0]}
		} else {
			nodes[id] = &Declaration{id: int32(id)}
		}
	}
	for id, node := range nodes {
		for i := offsets[id]; i < offsets[id+1]; i += 2 {
			node.edges = append(node.edges, Edge{nodes[edges[i]], edges[i+1]})
		}
	}
	work := func(next func() int) (total int) {
		distances := make([]int32, count)
		var heap []Entry[*Declaration]
		var seen []int32
		for query := next(); query < size; query = next() {
			top := Entry[*Declaration]{nodes[query*7919%count], 1}
			heap, seen = append(heap, top), append(seen[:0], top.node.id)
			distances[top.node.id] = 1
			for len(heap) > 0 {
				if heap, top = pop(heap); top.distance > distances[top.node.id] {
					continue
				}
				total += int(top.distance)
				for _, edge := range top.node.edges {
					old, distance := distances[edge.to.id], top.distance+edge.cost
					if old == 0 {
						seen = append(seen, edge.to.id)
					} else if old <= distance {
						continue
					}
					distances[edge.to.id] = distance
					heap = push(heap, Entry[*Declaration]{edge.to, distance})
				}
			}
			for _, id := range seen {
				distances[id] = 0
			}
		}
		return
	}
	measure(func() int { return onEveryCore(work) }, same)
}

func graphFlatMain() {
	count, offsets, edges := readGraph()
	work := func(next func() int) (total int) {
		distances := make([]int32, count)
		var heap []Entry[int32]
		var seen []int32
		for query := next(); query < size; query = next() {
			top := Entry[int32]{int32(query * 7919 % count), 1}
			heap, seen = append(heap, top), append(seen[:0], top.node)
			distances[top.node] = 1
			for len(heap) > 0 {
				if heap, top = pop(heap); top.distance > distances[top.node] {
					continue
				}
				total += int(top.distance)
				for i := offsets[top.node]; i < offsets[top.node+1]; i += 2 {
					to := edges[i]
					old, distance := distances[to], top.distance+edges[i+1]
					if old == 0 {
						seen = append(seen, to)
					} else if old <= distance {
						continue
					}
					distances[to] = distance
					heap = push(heap, Entry[int32]{to, distance})
				}
			}
			for _, id := range seen {
				distances[id] = 0
			}
		}
		return
	}
	measure(func() int { return onEveryCore(work) }, same)
}
