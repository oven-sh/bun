package main

import (
	"math"

	"wide/h"
)

type vec struct{ x, y, z float64 }

func (v vec) add(o vec) vec       { return vec{v.x + o.x, v.y + o.y, v.z + o.z} }
func (v vec) sub(o vec) vec       { return vec{v.x - o.x, v.y - o.y, v.z - o.z} }
func (v vec) scale(k float64) vec { return vec{v.x * k, v.y * k, v.z * k} }
func (v vec) dot(o vec) float64   { return v.x*o.x + v.y*o.y + v.z*o.z }
func (v vec) unit() vec           { return v.scale(1 / math.Sqrt(v.dot(v))) }

// A ray is passed as two vecs: Go keeps a struct of more than four words in memory.
type shape interface {
	hit(origin, dir vec) (t float64, ok bool)
	normal(p vec) vec
	color() vec
}

type sphere struct {
	center vec
	radius float64
	rgb    vec
}

func (s *sphere) hit(origin, dir vec) (float64, bool) {
	oc := origin.sub(s.center)
	b := oc.dot(dir)
	d := b*b - oc.dot(oc) + s.radius*s.radius
	if d < 0 {
		return 0, false
	}
	t := -b - math.Sqrt(d)
	return t, t > 1e-4
}
func (s *sphere) normal(p vec) vec { return p.sub(s.center).unit() }
func (s *sphere) color() vec       { return s.rgb }

type plane struct {
	y   float64
	rgb vec
}

func (p *plane) hit(origin, dir vec) (float64, bool) {
	t := (p.y - origin.y) / dir.y
	return t, t > 1e-4
}
func (p *plane) normal(vec) vec { return vec{0, 1, 0} }
func (p *plane) color() vec     { return p.rgb }

var (
	scene = []shape{&plane{-2, vec{0.5, 0.5, 0.5}}}
	light = vec{1, 2, -1}.unit()
)

func nearest(origin, dir vec) (best shape, bestT float64) {
	for _, s := range scene {
		if t, ok := s.hit(origin, dir); ok && (best == nil || t < bestT) {
			best, bestT = s, t
		}
	}
	return best, bestT
}

func trace(origin, dir vec, depth int) vec {
	s, t := nearest(origin, dir)
	if s == nil {
		return vec{0.2, 0.3, 0.5}
	}
	p := origin.add(dir.scale(t))
	n := s.normal(p)
	k := 0.1
	if blocker, _ := nearest(p, light); blocker == nil {
		k = max(0.1, n.dot(light))
	}
	c := s.color().scale(k)
	if depth < 3 {
		c = c.add(trace(p, dir.sub(n.scale(2*n.dot(dir))), depth+1).scale(0.4))
	}
	return c
}

func main() {
	for range 30 {
		scene = append(scene, &sphere{vec{h.RandF(120)/10 - 6, h.RandF(60)/10 - 2, 6 + h.RandF(80)/10}, 0.4 + h.RandF(8)/10, vec{h.RandF(10) / 10, h.RandF(10) / 10, 0.7}})
	}
	h.Start()
	const n = 1100
	sum := 0
	for y := range n {
		for x := range n {
			sum += int(math.Round(255 * trace(vec{}, vec{float64(x)/n - 0.5, 0.5 - float64(y)/n, 1}.unit(), 0).x))
		}
	}
	h.Done(sum)
}
