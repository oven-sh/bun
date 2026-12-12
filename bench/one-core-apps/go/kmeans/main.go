package main

import (
	"slices"

	"wide/h"
)

const k = 24

type point [8]float64

func dist(a, b *point) float64 {
	s := 0.0
	for i, v := range a {
		d := v - b[i]
		s += d * d
	}
	return s
}

func main() {
	points := make([]point, 30000)
	for i := range points {
		for j := range points[i] {
			points[i][j] = h.RandF(1000) / 10
		}
	}
	h.Start()
	centers := slices.Clone(points[:k])
	for range 50 {
		groups := make([][]*point, k)
		for i := range points {
			p := &points[i]
			d := make([]float64, k)
			for c := range centers {
				d[c] = dist(p, &centers[c])
			}
			best := slices.Index(d, slices.Min(d))
			groups[best] = append(groups[best], p)
		}
		centers = make([]point, k)
		for c, g := range groups {
			for j := range centers[c] {
				s := 0.0
				for _, p := range g {
					s += p[j]
				}
				centers[c][j] = s / float64(len(g))
			}
		}
	}
	sum := 0.0
	for _, c := range centers {
		for _, v := range c {
			sum += v
		}
	}
	h.Done(h.Fixed(sum, 3))
}
