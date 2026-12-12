package main

import (
	"path"
	"strings"
	"sync"
)

const (
	kindFile = 256 + iota
	kindStatement
	kindWord
	kindString
	kindRegExp
)

type Node struct {
	kind, start int32
	text        string
	children    []*Node
}

type Parser struct {
	source string
	at     int
	nodes  Slab[Node]
	lists  Slab[*Node]
	spare  [][]*Node
}

func (p *Parser) node(kind, start int32, text string, children []*Node) *Node {
	if !tuned {
		return &Node{kind, start, text, children}
	}
	node := &p.nodes.take(1)[0]
	*node = Node{kind, start, text, children}
	return node
}

func (p *Parser) peek() byte {
	if p.at < len(p.source) {
		return p.source[p.at]
	}
	return 0
}

func (p *Parser) skipPast(end string) {
	if i := strings.Index(p.source[p.at:], end); i >= 0 {
		p.at += i + len(end)
	} else {
		p.at = len(p.source)
	}
}

func (p *Parser) quoted(kind int32, quote byte) *Node {
	start, isInClass := p.at, false
	for ; p.at < len(p.source); p.at++ {
		c := p.source[p.at]
		if c == '\n' || c == quote && !isInClass {
			break
		}
		if c == '\\' {
			p.at++
		} else if kind == kindRegExp && (c == '[' || c == ']') {
			isInClass = c == '['
		}
	}
	p.at++
	return p.node(kind, int32(start), p.source[start:min(p.at-1, len(p.source))], nil)
}

func (p *Parser) template() (parts []*Node) {
	for p.at < len(p.source) {
		c := p.source[p.at]
		p.at++
		if c == '`' {
			break
		}
		if c == '\\' {
			p.at++
		} else if c == '$' && p.peek() == '{' {
			start := int32(p.at)
			p.at++
			parts = append(parts, p.node('{', start, "", p.list()))
		}
	}
	return
}

func expectsValue(nodes []*Node) bool {
	if len(nodes) == 0 {
		return true
	}
	last := nodes[len(nodes)-1]
	return last.kind < 256 && last.kind != '(' && last.kind != '[' || last.text == "return"
}

func (p *Parser) list() []*Node {
	if !tuned {
		return p.appendNodes(nil)
	}
	var scratch []*Node
	if last := len(p.spare) - 1; last >= 0 {
		scratch, p.spare = p.spare[last], p.spare[:last]
	}
	scratch = p.appendNodes(scratch)
	p.spare = append(p.spare, scratch[:0])
	return append(p.lists.take(len(scratch))[:0], scratch...)
}

func (p *Parser) appendNodes(nodes []*Node) []*Node {
	for p.at < len(p.source) {
		start, c := int32(p.at), p.source[p.at]
		p.at++
		switch {
		case c <= ' ':
		case isWordPart(c):
			p.at = endOfWord(p.source, p.at)
			nodes = append(nodes, p.node(kindWord, start, p.source[start:p.at], nil))
		case c == '(' || c == '[' || c == '{':
			nodes = append(nodes, p.node(int32(c), start, "", p.list()))
		case c == ')' || c == ']' || c == '}':
			return nodes
		case c == '"' || c == '\'':
			nodes = append(nodes, p.quoted(kindString, c))
		case c == '`':
			nodes = append(nodes, p.node('`', start, "", p.template()))
		case c == '/' && p.peek() == '/':
			p.skipPast("\n")
		case c == '/' && p.peek() == '*':
			p.skipPast("*/")
		case c == '/' && expectsValue(nodes):
			nodes = append(nodes, p.quoted(kindRegExp, c))
		default:
			nodes = append(nodes, p.node(int32(c), start, "", nil))
		}
	}
	return nodes
}

func (p *Parser) parse(source string) *Node {
	p.source, p.at = source, 0
	file := &Node{kind: kindFile}
	var statement *Node
	for p.at < len(source) {
		for _, node := range p.list() {
			if statement == nil || node.kind == kindWord && source[node.start-1] == '\n' {
				statement = &Node{kind: kindStatement, start: node.start}
				file.children = append(file.children, statement)
			}
			statement.children = append(statement.children, node)
		}
	}
	return file
}

func minifiedSize(node *Node) int {
	total := 1 + len(node.text)
	for _, child := range node.children {
		total += minifiedSize(child)
	}
	return total
}

func link(paths []string, trees []*Node) (total int) {
	keywords := map[string]bool{}
	for _, word := range strings.Fields("export declare abstract async class interface function enum type namespace const let") {
		keywords[word] = true
	}
	modules := map[string]map[string]*Node{}
	for i, tree := range trees {
		exports := map[string]*Node{}
		modules[strings.TrimSuffix(paths[i], ".ts")+".js"] = exports
		for _, statement := range tree.children {
			if statement.children[0].text != "export" {
				continue
			}
			for _, node := range statement.children {
				if !keywords[node.text] {
					exports[node.text] = statement
					break
				}
			}
		}
	}
	used := map[*Node]bool{}
	for i, tree := range trees {
		directory := path.Dir(paths[i])
		for _, statement := range tree.children {
			parts := statement.children
			if len(parts) < 4 || parts[0].text != "import" || parts[1].kind != '{' {
				continue
			}
			exports := modules[path.Join(directory, parts[3].text)]
			for _, name := range parts[1].children {
				if name.kind != kindWord {
					continue
				}
				if target := exports[name.text]; target != nil && !used[target] {
					used[target] = true
					total += minifiedSize(target)
				}
			}
		}
	}
	return
}

func hashOfTree(hash int32, node *Node) int32 {
	hash = mix(mix(mix(hash, node.kind), node.start), hashOf(node.text))
	for _, child := range node.children {
		hash = hashOfTree(hash, child)
	}
	return mix(hash, 1)
}

func parseMain() {
	paths := lines("files.txt")[:size]
	trees := make([]*Node, size)
	measure(func() int {
		if serial || tuned || option == "pooled" {
			onEveryCore(func(next func() int) int {
				var parser Parser
				for i := next(); i < size; i = next() {
					trees[i] = parser.parse(read(paths[i]))
				}
				return 0
			})
		} else {
			var wg sync.WaitGroup
			for i := range size {
				wg.Go(func() { trees[i] = new(Parser).parse(read(paths[i])) })
			}
			wg.Wait()
		}
		extra["beforeLink"] = elapsed()
		return link(paths, trees)
	}, func(total int) int {
		hash := int32(total)
		for _, tree := range trees {
			hash = hashOfTree(hash, tree)
		}
		return int(hash)
	})
}
