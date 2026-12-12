package main

import (
	"slices"
	"strings"
	"unicode/utf8"

	"wide/h"
)

func compress(s string) []int32 {
	dict := map[string]int32{}
	var out []int32
	from := 0
	for i, c := range s {
		w, wc := s[from:i], s[from:i+utf8.RuneLen(c)]
		if w == "" {
			continue
		}
		if _, ok := dict[wc]; ok {
			continue
		}
		code, size := utf8.DecodeRuneInString(w)
		if len(w) > size {
			code = dict[w]
		}
		out = append(out, code)
		dict[wc] = int32(65536 + len(dict))
		from = i
	}
	return out
}

type node struct {
	left, right *node
	symbol      int32
	weight      int
}

func (n *node) walk(table *[256]string, bits string) {
	if n.left == nil {
		table[n.symbol] = bits
		return
	}
	n.left.walk(table, bits+"0")
	n.right.walk(table, bits+"1")
}

func huffman(codes []int32) int {
	freq := make(map[int32]int, 256)
	for _, c := range codes {
		freq[c&255]++
	}
	nodes := make([]*node, 0, len(freq))
	for symbol, weight := range freq {
		nodes = append(nodes, &node{symbol: symbol, weight: weight})
	}
	for len(nodes) > 1 {
		slices.SortFunc(nodes, func(a, b *node) int { return b.weight - a.weight })
		left, right := nodes[len(nodes)-1], nodes[len(nodes)-2]
		nodes = append(nodes[:len(nodes)-2], &node{left: left, right: right, weight: left.weight + right.weight})
	}
	root := nodes[0]
	var table [256]string
	root.walk(&table, "")
	var b strings.Builder
	for _, c := range codes {
		b.WriteString(table[c&255])
	}
	bits, n, sum := b.String(), root, 0
	for i := range len(bits) {
		if bits[i] == '0' {
			n = n.left
		} else {
			n = n.right
		}
		if n.left == nil {
			sum += int(n.symbol)
			n = root
		}
	}
	return sum
}

func main() {
	text := h.File("data/code.js")
	h.Start()
	sum := 0
	for range 30 {
		sum += huffman(compress(text))
	}
	h.Done(sum)
}
