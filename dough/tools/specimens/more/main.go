//go:build !ignore

// Command main loads vehicles onto the lanes of a ferry.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	m "math"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
	_ "unicode/utf8"
)

type Kind uint8

const (
	Bike Kind = iota + 1
	Car
	_
	Lorry
)

const (
	KB, MB   = 1 << (10 * (iota + 1)), 1 << (10 * (iota + 2))
	limit    = 0x1p-2 + 1e3 + 0o17 + 0b11 + 1_000
	anchor   = '⚓'
	greeting = "tab\t\"quoted\" \x41\101\u00e9\U0001F6A2"
	usage    = `usage: main [-v]
	raw \n text`
)

var (
	ErrFull       = errors.New("deck is full")
	names         = [...]string{Bike: "bike", Car: "car", Lorry: "lorry"}
	wave          = 2 + 0.5i
	_       Sized = (*Vehicle)(nil)
)

func (k Kind) String() string { return names[k] }

type Sized interface {
	fmt.Stringer
	Length() float64
}

type Number interface{ ~int | ~int64 | ~float64 }

type base struct{ Plate string }

// Vehicle is anything on wheels.
type Vehicle struct {
	base
	Kind   Kind     `json:"kind"`
	Metres float64  `json:"metres,omitempty"`
	Tags   []string `json:"-"`
	next   *Vehicle
	x, y   int
}

func (v *Vehicle) Length() float64 { return m.Ceil(v.Metres*10) / 10 }
func (v Vehicle) String() string   { return fmt.Sprintf("%s/%v", v.Plate, v.Kind) }

type LaneError struct {
	Lane int
	Err  error
}

func (e *LaneError) Error() string { return fmt.Sprintf("lane %d: %v", e.Lane, e.Err) }
func (e *LaneError) Unwrap() error { return e.Err }

type Stack[T any] struct{ items []T }

func (s *Stack[T]) Push(items ...T) { s.items = append(s.items, items...) }

func Sum[T any, N Number](items []T, f func(T) N) (total N) {
	for _, item := range items {
		total += f(item)
	}
	return
}

type (
	Pair[K comparable, V any] struct {
		Key K
		Val V
	}
	Option func(*Vehicle) error
	Grid   = [2][3]rune
)

/*
tagged returns an option.

Deprecated: set Tags directly.
*/
func tagged(tags ...string) Option {
	return func(v *Vehicle) error { v.Tags = tags; return nil }
}

var grid Grid

func init() {
	seen := map[Pair[string, int]]bool{{"a", 1}: true}
outer:
	for i, row := range grid {
		for j := range row {
			if grid[i][j] = 'a' + rune(i*3+j); i > 0 && !seen[Pair[string, int]{"b", j}] {
				break outer
			}
		}
	}
	delete(seen, Pair[string, int]{"a", 1})
	func() { _ = tagged("x", "y")(new(Vehicle)) }()
}

func load(lanes []float64, queue []*Vehicle) (placed map[int][]string, err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("recovered: %v", r)
		}
	}()
	placed = make(map[int][]string, len(lanes))
next:
	for _, v := range queue {
		for i := 0; i < len(lanes); i++ {
			switch need := v.Length(); {
			case v.Kind == Lorry && i == 0:
				continue
			case need <= lanes[i]:
				lanes[i] -= need
				placed[i] = append(placed[i], v.String())
				continue next
			default:
			}
		}
		return placed, &LaneError{Lane: len(lanes) - 1, Err: fmt.Errorf("%s: %w", v, ErrFull)}
	}
	return placed, nil
}

func kindOf(x interface{}) string {
	switch t := x.(type) {
	case nil:
		return "nil"
	case int, int64:
		return fmt.Sprint("int ", t)
	case []byte:
		return string(t[1:2:3])
	case func() string:
		return t()
	}
	return "?"
}

func weigh(ctx context.Context, in <-chan *Vehicle, out chan<- float64, wg *sync.WaitGroup) {
	defer wg.Done()
	for {
		select {
		case v, ok := <-in:
			if !ok {
				return
			}
			out <- v.Metres
		case <-ctx.Done():
			return
		}
	}
}

func main() {
	queue := []*Vehicle{
		{base: base{"AB 1"}, Kind: Car, Metres: 4.55},
		{base{"XL 9"}, Lorry, 16, []string{"cold"}, nil, 0, 0},
		{Kind: Bike, Metres: 1.8}, // no plate
		{base: base{Plate: "XL 10"}, Kind: Lorry, Metres: 12},
	}
	placed, err := load([]float64{10, 20}, queue)
	var le *LaneError
	if errors.As(err, &le) && errors.Is(err, ErrFull) {
		fmt.Fprintln(os.Stdout, placed, le)
	} else if err != nil {
		panic(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	in, out := make(chan *Vehicle), make(chan float64, len(queue))
	var wg sync.WaitGroup
	for range [2]struct{}{} {
		wg.Add(1)
		go weigh(ctx, in, out, &wg)
	}
	for i := range queue {
		in <- queue[i]
	}
	close(in)
	wg.Wait()
	close(out)

	var s Stack[float64]
	for w := range out {
		s.Push(w)
	}
	sort.Slice(s.items, func(i, j int) bool { return s.items[i] > s.items[j] })
	data, _ := json.Marshal(struct {
		*Vehicle
		N int
	}{queue[0], KB &^ 3})

	n := 7
	p := &n
	*p <<= 1
	switch n %= 5; n {
	case 4:
		n++
		fallthrough
	case 5:
		goto done
	}
	n = ^n
done:
	fmt.Println(s.items, Sum(queue, (*Vehicle).Length), string(data), n, real(wave), limit, MB)
	fmt.Printf("%c %q %s %[2]T %-6s|%+08.3f\n", anchor, greeting, strings.Fields(usage)[0], m.Pi)
	fmt.Println(kindOf(nil), kindOf(3), kindOf([]byte("abc")), kindOf(Car.String), kindOf(1.5))
}
