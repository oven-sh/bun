package main

import (
	"math"
	"slices"

	"wide/h"
)

func zeros[T any](r, c int) [][]T {
	rows, cells := make([][]T, r), make([]T, r*c)
	for i := range rows {
		rows[i] = cells[i*c : (i+1)*c]
	}
	return rows
}

type layer struct {
	w       [][]float64
	b, x, y []float64
}

func newLayer(n, m int) *layer {
	l := &layer{w: zeros[float64](m, n), b: make([]float64, m)}
	for _, row := range l.w {
		for i := range row {
			row[i] = h.RandF(200)/1000 - 0.1
		}
	}
	return l
}

func (l *layer) forward(x []float64) []float64 {
	y := make([]float64, len(l.w))
	for j, row := range l.w {
		row, s := row[:len(x)], l.b[j]
		for i, v := range x {
			s += row[i] * v
		}
		y[j] = 1 / (1 + math.Exp(-s))
	}
	l.x, l.y = x, y
	return y
}

func (l *layer) backward(g []float64) []float64 {
	x := l.x
	out := make([]float64, len(x))
	for j := range g {
		d := g[j] * l.y[j] * (1 - l.y[j])
		l.b[j] -= 0.1 * d
		row := l.w[j][:len(x)]
		for i, v := range x {
			out[i] += d * row[i]
			row[i] -= 0.1 * d * v
		}
	}
	return out
}

func lcs(a, b []rune) int32 {
	t := zeros[int32](len(a)+1, len(b)+1)
	for i, ca := range a {
		prev, cur := t[i], t[i+1]
		for j, cb := range b {
			if ca == cb {
				cur[j+1] = prev[j] + 1
			} else {
				cur[j+1] = max(prev[j+1], cur[j])
			}
		}
	}
	return t[len(a)][len(b)]
}

func main() {
	net := []*layer{newLayer(64, 48), newLayer(48, 32), newLayer(32, 10)}
	samples := zeros[float64](500, 64)
	for _, row := range samples {
		for i := range row {
			row[i] = h.RandF(100) / 100
		}
	}
	code := []rune(h.File("data/code.js")) // not ASCII, and the offsets below count characters
	h.Start()
	sum := 0.0
	for range 50 {
		for k, x := range samples {
			for _, l := range net {
				x = l.forward(x)
			}
			g := slices.Clone(x)
			g[k%10]--
			sum += math.Abs(g[0])
			for _, l := range slices.Backward(net) {
				g = l.backward(g)
			}
		}
	}
	for i := range 60 {
		sum += float64(lcs(code[i*1000:][:1000], code[i*1000+700:][:1000]))
	}
	h.Done(h.Fixed(sum, 3))
}
