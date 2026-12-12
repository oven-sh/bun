// grid with struct keys in place of "x,y" strings: less work than the JavaScript.
package main

import (
	"iter"

	"wide/h"
)

const n = 220

type point struct{ x, y int }
type step struct{ x, y, d int }

var (
	grid [n][n]byte
	dirs = []point{{0, 1}, {1, 0}, {0, -1}, {-1, 0}}
)

func neighbors(x, y int) iter.Seq2[int, int] {
	return func(yield func(int, int) bool) {
		for _, d := range dirs {
			nx, ny := x+d.x, y+d.y
			if nx >= 0 && nx < n && ny >= 0 && ny < n && grid[ny][nx] == '.' && !yield(nx, ny) {
				return
			}
		}
	}
}

func flood(x0, y0 int) int {
	seen := make(map[point]struct{}, n*n)
	seen[point{x0, y0}] = struct{}{}
	queue := []step{{x0, y0, 0}}
	far := 0
	for len(queue) > 0 {
		s := queue[0]
		queue = queue[1:]
		far = s.d
		for nx, ny := range neighbors(s.x, s.y) {
			k := point{nx, ny}
			if _, ok := seen[k]; !ok {
				seen[k] = struct{}{}
				queue = append(queue, step{nx, ny, s.d + 1})
			}
		}
	}
	return far
}

func main() {
	for y := range grid {
		for x := range grid[y] {
			grid[y][x] = '.'
			if h.Rand(4) == 0 {
				grid[y][x] = '#'
			}
		}
	}
	h.Start()
	sum := 0
	for range 50 {
		sum += flood(h.Rand(n), h.Rand(n))
	}
	h.Done(sum)
}
