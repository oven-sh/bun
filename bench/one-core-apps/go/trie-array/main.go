// trie with [26]*node in place of a map of children: it relies on the alphabet.
package main

import (
	"slices"
	"strings"

	"wide/h"
)

type node struct {
	children [26]*node
	count    int
}

func collect(n *node, prefix string, out []string) []string {
	if n.count > 0 {
		out = append(out, prefix)
	}
	for c, child := range &n.children {
		if child != nil {
			out = collect(child, prefix+string(rune('a'+c)), out)
		}
	}
	return out
}

func main() {
	words := slices.Collect(strings.FieldsFuncSeq(strings.ToLower(h.File("data/a.html")), func(c rune) bool { return c < 'a' || c > 'z' }))
	h.Start()
	sum := 0
	for range 6 {
		root, follows, anagrams := &node{}, map[string][]string{}, map[string]map[string]struct{}{}
		for i, w := range words {
			n := root
			for _, c := range w {
				child := n.children[c-'a']
				if child == nil {
					child = &node{}
					n.children[c-'a'] = child
				}
				n = child
			}
			n.count++
			if i > 1 {
				k := words[i-2] + " " + words[i-1]
				follows[k] = append(follows[k], w)
			}
			if i%4 == 0 {
				k := []byte(w)
				slices.Sort(k)
				set := anagrams[string(k)]
				if set == nil {
					set = map[string]struct{}{}
					anagrams[string(k)] = set
				}
				set[w] = struct{}{}
			}
		}
		for range 300 {
			c := h.Pick(words)[:1]
			sum += len(collect(root.children[c[0]-'a'], c, nil))
		}
		sum += len(follows) + len(anagrams)
	}
	h.Done(sum)
}
