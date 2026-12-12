package main

import (
	"strconv"
	"strings"

	"wide/h"
)

type kind uint8

const (
	numNode kind = iota
	varNode
	ifNode
	defNode
	binNode
	callNode
)

type node struct {
	kind                                             kind
	op                                               byte
	value                                            float64
	name                                             string
	test, then, otherwise, left, right, callee, body *node
	params                                           []string
	args                                             []*node
}

type closure struct {
	node *node
	env  *env
}

// A value is a function if fn is set, otherwise a number. Comparisons give 0 or 1.
type value struct {
	num float64
	fn  *closure
}

type env struct {
	vars   map[string]value
	parent *env
}

func newEnv(parent *env) *env { return &env{map[string]value{}, parent} }

func (e *env) lookup(name string) value {
	for ; e != nil; e = e.parent {
		if v, ok := e.vars[name]; ok {
			return v
		}
	}
	panic(name)
}

type reader struct{ tokens []string }

func (t *reader) shift() string {
	x := t.tokens[0]
	t.tokens = t.tokens[1:]
	return x
}

func (t *reader) read() *node {
	if x := t.shift(); x != "(" {
		if v, err := strconv.ParseFloat(x, 64); err == nil {
			return &node{kind: numNode, value: v}
		}
		return &node{kind: varNode, name: x}
	}
	var l []*node
	for t.tokens[0] != ")" {
		l = append(l, t.read())
	}
	t.shift()
	head, r := l[0], l[1:]
	switch head.name {
	case "if":
		return &node{kind: ifNode, test: r[0], then: r[1], otherwise: r[2]}
	case "def":
		n := &node{kind: defNode, name: r[0].name, body: r[len(r)-1]}
		for _, p := range r[1 : len(r)-1] {
			n.params = append(n.params, p.name)
		}
		return n
	case "+", "-", "*", "<":
		return &node{kind: binNode, op: head.name[0], left: r[0], right: r[1]}
	}
	return &node{kind: callNode, callee: head, args: r}
}

func run(n *node, e *env) value {
	switch n.kind {
	case numNode:
		return value{num: n.value}
	case varNode:
		return e.lookup(n.name)
	case ifNode:
		if v := run(n.test, e); v.num != 0 || v.fn != nil {
			return run(n.then, e)
		}
		return run(n.otherwise, e)
	case defNode:
		e.vars[n.name] = value{fn: &closure{n, e}}
		return value{}
	case binNode:
		a, b := run(n.left, e).num, run(n.right, e).num
		switch n.op {
		case '+':
			return value{num: a + b}
		case '-':
			return value{num: a - b}
		case '*':
			return value{num: a * b}
		}
		if a < b {
			return value{num: 1}
		}
		return value{}
	default:
		f := run(n.callee, e).fn
		inner := newEnv(f.env)
		for i, p := range f.node.params {
			inner.vars[p] = run(n.args[i], e)
		}
		return run(f.node.body, inner)
	}
}

const source = "(def fib num (if (< num 2) num (+ (fib (- num 1)) (fib (- num 2))))) (def tak x y z (if (< y x) (tak (tak (- x 1) y z) (tak (- y 1) z x) (tak (- z 1) x y)) z)) (fib 30) (tak 22 16 8)"

func main() {
	t := reader{strings.Fields(strings.NewReplacer("(", " ( ", ")", " ) ").Replace(source))}
	h.Start()
	e, sum := newEnv(nil), 0.0
	for len(t.tokens) > 0 {
		sum += run(t.read(), e).num
	}
	h.Done(h.Fixed(sum, -1))
}
