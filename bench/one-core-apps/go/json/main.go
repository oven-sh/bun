package main

import (
	"encoding/json"
	"strconv"
	"strings"

	"wide/h"
)

type address struct {
	City string `json:"city"`
	Zip  int    `json:"zip"`
}

type record struct {
	ID      int      `json:"id"`
	Name    string   `json:"name"`
	Age     int      `json:"age"`
	Score   float64  `json:"score"`
	Tags    []string `json:"tags"`
	Address address  `json:"address"`
	Active  bool     `json:"active"`
}

type parser struct {
	s       string
	i       int
	scratch []byte
}

func (p *parser) skip() {
	s, i := p.s, p.i
	for s[i] == ' ' || s[i] == '\n' {
		i++
	}
	p.i = i
}

func (p *parser) str() string {
	s, i, out := p.s, p.i+1, p.scratch[:0]
	for ; s[i] != '"'; i++ {
		if s[i] == '\\' {
			i++
		}
		out = append(out, s[i])
	}
	p.i, p.scratch = i+1, out
	return string(out)
}

func (p *parser) value() any {
	p.skip()
	s := p.s
	switch s[p.i] {
	case '{':
		o := map[string]any{}
		for more := true; more; more = s[p.i] == ',' {
			p.i++
			p.skip()
			k := p.str()
			p.i++
			o[k] = p.value()
			p.skip()
		}
		p.i++
		return o
	case '[':
		var a []any
		for more := true; more; more = s[p.i] == ',' {
			p.i++
			a = append(a, p.value())
			p.skip()
		}
		p.i++
		return a
	case '"':
		return p.str()
	}
	if strings.HasPrefix(s[p.i:], "true") {
		p.i += 4
		return true
	}
	if strings.HasPrefix(s[p.i:], "false") {
		p.i += 5
		return false
	}
	from := p.i
	for s[p.i] >= '0' && s[p.i] <= '9' || s[p.i] == '.' {
		p.i++
	}
	return h.Must(strconv.ParseFloat(s[from:p.i], 64))
}

func write(b *strings.Builder, v any) {
	switch v := v.(type) {
	case []any:
		b.WriteByte('[')
		for i, x := range v {
			if i > 0 {
				b.WriteByte(',')
			}
			write(b, x)
		}
		b.WriteByte(']')
	case map[string]any:
		b.WriteByte('{')
		first := true
		for k, x := range v {
			if !first {
				b.WriteByte(',')
			}
			first = false
			b.WriteByte('"')
			b.WriteString(k)
			b.WriteString(`":`)
			write(b, x)
		}
		b.WriteByte('}')
	case string:
		b.WriteByte('"')
		b.WriteString(v)
		b.WriteByte('"')
	case float64:
		var buf [32]byte
		b.Write(strconv.AppendFloat(buf[:0], v, 'f', -1, 64))
	case bool:
		b.WriteString(strconv.FormatBool(v))
	}
}

func main() {
	words := h.Vocabulary(2000)
	records := make([]record, 5000)
	for id := range records {
		records[id] = record{id, h.Pick(words) + " " + h.Pick(words), h.Rand(90), h.RandF(10000) / 100,
			[]string{h.Pick(words), h.Pick(words)}, address{words[h.Rand(50)], h.Rand(99999)}, h.Rand(2) == 0}
	}
	text := string(h.Must(json.MarshalIndent(records, "", " ")))
	h.Start()
	sum := 0
	for range 40 {
		p := parser{s: text}
		var b strings.Builder
		write(&b, p.value())
		sum += len(b.String())
	}
	h.Done(sum)
}
