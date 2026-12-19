use crate::*;
use foldhash::{HashMap, HashSet};
use rayon::prelude::*;

const FILE: i32 = 256;
const STATEMENT: i32 = 257;
const WORD: i32 = 258;
const STRING: i32 = 259;
const REGEXP: i32 = 260;

#[derive(Clone, Copy)]
struct Node {
    kind: i32,
    start: u32,
    text: &'static [u8],
    children: &'static [Node],
}

fn node(
    kind: impl Into<i32>,
    start: usize,
    text: &'static [u8],
    children: &'static [Node],
) -> Node {
    Node {
        kind: kind.into(),
        start: start as u32,
        text,
        children,
    }
}

fn expects_value(nodes: &[Node]) -> bool {
    nodes.last().is_none_or(|last| {
        (last.kind < 256 && last.kind != 40 && last.kind != 91) || last.text == b"return"
    })
}

struct Parser {
    source: &'static [u8],
    at: usize,
    stack: Vec<Node>,
}

impl Parser {
    fn peek(&self) -> Option<u8> {
        self.source.get(self.at).copied()
    }

    fn next(&mut self) -> Option<u8> {
        self.peek().inspect(|_| self.at += 1)
    }

    fn quoted(&mut self, kind: i32, quote: u8) -> Node {
        let (start, mut is_in_class) = (self.at, false);
        while let Some(c) = self.next() {
            if c == b'\n' || (c == quote && !is_in_class) {
                return node(kind, start, &self.source[start..self.at - 1], &[]);
            } else if c == b'\\' {
                self.at += 1;
            } else if kind == REGEXP && (c == b'[' || c == b']') {
                is_in_class = c == b'[';
            }
        }
        node(kind, start, &self.source[start..], &[])
    }

    fn template(&mut self) -> &'static [Node] {
        let mut parts = vec![];
        while let Some(c) = self.next().filter(|&c| c != b'`') {
            if c == b'\\' {
                self.at += 1;
            } else if c == b'$' && self.peek() == Some(b'{') {
                self.at += 1;
                parts.push(node(b'{', self.at - 1, b"", self.list()));
            }
        }
        parts.leak()
    }

    fn list(&mut self) -> &'static [Node] {
        let base = self.stack.len();
        self.push_nodes();
        self.stack.split_off(base).leak()
    }

    fn push_nodes(&mut self) {
        let base = self.stack.len();
        while let Some(c) = self.next() {
            let (start, rest) = (self.at - 1, &self.source[self.at..]);
            let next = match c {
                ..=b' ' => continue,
                b'(' | b'[' | b'{' => node(c, start, b"", self.list()),
                b')' | b']' | b'}' => break,
                b'"' | b'\'' => self.quoted(STRING, c),
                b'`' => node(c, start, b"", self.template()),
                b'/' if matches!(self.peek(), Some(b'/' | b'*')) => {
                    let end: &[u8] = if rest[0] == b'/' { b"\n" } else { b"*/" };
                    self.at +=
                        memchr::memmem::find(rest, end).map_or(rest.len(), |i| i + end.len());
                    continue;
                }
                b'/' if expects_value(&self.stack[base..]) => self.quoted(REGEXP, c),
                _ if is_word_part(c) => {
                    self.at += rest.iter().take_while(|&&c| is_word_part(c)).count();
                    node(WORD, start, &self.source[start..self.at], &[])
                }
                _ => node(c, start, b"", &[]),
            };
            self.stack.push(next);
        }
    }
}

fn parse(source: &'static [u8]) -> Node {
    let mut parser = Parser {
        source,
        at: 0,
        stack: vec![],
    };
    while parser.at < source.len() {
        parser.push_nodes();
    }
    let nodes: &[Node] = parser.stack.to_vec().leak();
    let statements =
        nodes.chunk_by(|_, next| next.kind != WORD || source[next.start as usize - 1] != b'\n');
    node(
        FILE,
        0,
        b"",
        statements
            .map(|parts| node(STATEMENT, parts[0].start as usize, b"", parts))
            .collect::<Vec<_>>()
            .leak(),
    )
}

fn minified_size(node: &Node) -> usize {
    1 + node.text.len() + node.children.iter().map(minified_size).sum::<usize>()
}

fn resolve(importer: &str, specifier: &[u8]) -> Vec<u8> {
    let mut path = importer.rsplit_once('/').unwrap().0.as_bytes().to_vec();
    for part in specifier.split(|&c| c == b'/') {
        match part {
            b"" | b"." => {}
            b".." => path.truncate(memchr::memrchr(b'/', &path).unwrap_or(0)),
            _ => path.extend(b"/".iter().chain(part)),
        }
    }
    path
}

fn link(paths: &[&str], trees: &[Node]) -> usize {
    let keywords =
        "export declare abstract async class interface function enum type namespace const let";
    let keywords: HashSet<_> = keywords.split(' ').map(str::as_bytes).collect();
    let mut modules = HashMap::default();
    for (path, tree) in paths.iter().zip(trees) {
        let mut exports = HashMap::default();
        for statement in tree
            .children
            .iter()
            .filter(|statement| statement.children[0].text == b"export")
        {
            if let Some(name) = statement
                .children
                .iter()
                .find(|node| !keywords.contains(node.text))
            {
                exports.insert(name.text, statement);
            }
        }
        modules.insert(
            format!("{}.js", &path[..path.len() - 3]).into_bytes(),
            exports,
        );
    }
    let (mut used, mut total) = (HashSet::default(), 0);
    for (path, tree) in paths.iter().zip(trees) {
        for statement in tree.children {
            let [
                Node {
                    text: b"import", ..
                },
                names @ Node { kind: 123, .. },
                _,
                specifier,
                ..,
            ] = statement.children
            else {
                continue;
            };
            let Some(exports) = modules.get(&resolve(path, specifier.text)) else {
                continue;
            };
            for &target in names
                .children
                .iter()
                .filter(|name| name.kind == WORD)
                .filter_map(|name| exports.get(name.text))
            {
                if used.insert(std::ptr::from_ref(target)) {
                    total += minified_size(target);
                }
            }
        }
    }
    total
}

fn hash_of_tree(hash: i32, node: &Node) -> i32 {
    let hash = [node.kind, node.start as i32, hash_of(node.text)]
        .into_iter()
        .fold(hash, mix);
    mix(node.children.iter().fold(hash, hash_of_tree), 1)
}

pub fn run(size: usize) {
    let paths = &lines("files.txt")[..size];
    let work = || {
        let trees: Vec<_> = paths
            .par_iter()
            .with_max_len(1)
            .map(|path| parse(read(path).leak()))
            .collect();
        (link(paths, &trees), trees)
    };
    measure(work, |(total, trees)| {
        trees.iter().fold(*total as i32, hash_of_tree).into()
    });
}
