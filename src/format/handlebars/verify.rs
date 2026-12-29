//! `--debug-check`: checks that the formatted template means the same as the original.
//!
//! Both are parsed, and each tree is serialized without the things the printer is free to change: how a text's words
//! are spread over lines, quotes, how a number is written, `{{else}}{{#if a}}` versus `{{else if a}}`, everything but
//! the letters of a style sheet, a script, and the front matter. The two serializations must be equal. The letters of
//! the scripts are counted, as in HTML.
//!
//! With `sortTailwindcss`, the classes in a text or a string of a sorted attribute are serialized in a canonical order,
//! each once. A class that touches what comes before or after the text has to stay in place, and so does the whitespace
//! there.

use super::ast::{self, Call, Kind, NOTHING, Node, NodeId, Range, Text, Tree};
use crate::range::Edge;
use crate::stack::Stack;
use crate::tailwind::Tailwind;
use bun_core::strings;

const HTML_WHITE_SPACE: &[u8] = b"\t\n\x0C\r ";

pub(super) struct Writer<'a> {
    pub(super) tree: &'a Tree,
    pub(super) source: &'a [u8],
    pub(super) is_white_space_sensitive: bool,
    pub(super) out: Vec<u8>,
    /// Buffer for a run of adjacent texts, joined.
    pub(super) run: Vec<u8>,
    pub(super) scripts: crate::html::verify::Reader,
    /// The number of enclosing elements in which all whitespace is significant.
    pub(super) pre_depth: usize,
    pub(super) tailwind: Option<&'a Tailwind>,
    /// Set in the value of an attribute whose classes are sorted. `[start, end]`: true if a string's rendered value
    /// comes directly after, or directly before, something that isn't, or might not be, whitespace.
    pub(super) touches: Option<[bool; 2]>,
    pub(super) stack: Stack,
}

impl<'a> Writer<'a> {
    #[optimize(size)]
    fn text(&self, text: Text) -> &'a [u8] {
        self.tree.text(self.source, text)
    }

    #[optimize(size)]
    fn list(&self, range: Range) -> &'a [NodeId] {
        self.tree.list(range)
    }

    /// `mark` identifies the field, and a NUL terminates it.
    #[optimize(size)]
    fn field(&mut self, mark: u8, bytes: &[u8]) {
        self.out.push(mark);
        self.out.extend_from_slice(bytes);
        self.out.push(0);
    }

    #[optimize(size)]
    fn write_verbatim(&mut self, node: Node) {
        let text = self.source.get(node.start as usize..node.end as usize);
        self.field(b'W', text.unwrap_or_default());
    }

    #[optimize(size)]
    fn names(&mut self, names: Range) {
        for name in self.tree.names(names) {
            self.field(b'|', self.text(*name));
        }
    }

    #[optimize(size)]
    fn words(&mut self, text: &[u8]) {
        let mut rest = text.trim_ascii_start();
        while !rest.is_empty() {
            let len = strings::index_of_any(rest, HTML_WHITE_SPACE).unwrap_or(rest.len());
            self.field(b'w', &rest[..len]);
            rest = rest[len..].trim_ascii_start();
        }
    }

    /// Writes the classes in `text`. See the module docs.
    #[optimize(size)]
    fn classes(&mut self, text: &[u8], [touches_start, touches_end]: [bool; 2]) {
        let mut words: Vec<&[u8]> = Vec::new();
        let mut rest = text.trim_ascii_start();
        while !rest.is_empty() {
            let len = strings::index_of_any(rest, HTML_WHITE_SPACE).unwrap_or(rest.len());
            words.push(&rest[..len]);
            rest = rest[len..].trim_ascii_start();
        }
        let mut words = &mut words[..];
        let is_whitespace = |end: Option<&u8>| end.is_some_and(u8::is_ascii_whitespace);
        if touches_start {
            match (is_whitespace(text.first()), std::mem::take(&mut words)) {
                (false, [first, rest @ ..]) => {
                    self.field(b'F', first);
                    words = rest;
                }
                (_, all) => {
                    self.out.push(b' ');
                    words = all;
                }
            }
        }
        let mut last = None;
        if touches_end && !is_whitespace(text.last()) {
            if let [rest @ .., word] = std::mem::take(&mut words) {
                (last, words) = (Some(*word), rest);
            }
        }
        crate::sort::sort(words);
        let mut previous = None;
        for word in words.iter() {
            if previous.replace(*word) != Some(*word) {
                self.field(b'w', word);
            }
        }
        match last {
            Some(last) => self.field(b'L', last),
            None if touches_end => self.out.push(b' '),
            None => {}
        }
    }

    /// Returns `touches` for `nodes[index]`. `nodes` are the consecutive parts of a container whose own `touches` is
    /// `outer`.
    #[optimize(size)]
    fn touches_of(&self, nodes: &[NodeId], index: usize, outer: [bool; 2]) -> [bool; 2] {
        let has_whitespace_at = |id: NodeId, edge: Edge| {
            let (Kind::Text { chars: text } | Kind::String { value: text }) = self.tree.kind(id)
            else {
                return false;
            };
            let text = self.text(text);
            edge.byte_of(text).is_some_and(u8::is_ascii_whitespace)
        };
        let before = index.checked_sub(1).and_then(|it| nodes.get(it));
        [
            before.map_or(outer[0], |it| !has_whitespace_at(*it, Edge::End)),
            (nodes.get(index + 1)).map_or(outer[1], |it| !has_whitespace_at(*it, Edge::Start)),
        ]
    }

    #[optimize(size)]
    fn is_white_space(&self, nodes: &[NodeId]) -> bool {
        nodes.iter().all(|node| matches!(self.tree.kind(*node), Kind::Text { chars } if self.text(chars).trim_ascii_start().is_empty()))
    }

    #[optimize(size)]
    pub(super) fn template(&mut self, template: NodeId) {
        if let Kind::Template { body } = self.tree.kind(template) {
            self.children(self.list(body), false);
        }
    }

    /// With `is_in_code`, whitespace between a text and a non-text node is significant.
    #[optimize(size)]
    fn children(&mut self, nodes: &'a [NodeId], is_in_code: bool) {
        if !self.stack.has_room() {
            return;
        }
        let mut index = 0;
        while let Some(&id) = nodes.get(index) {
            let node = self.tree.node(id);
            let Kind::Text { .. } = node.kind else {
                self.child(node);
                index += 1;
                continue;
            };
            let first = index;
            let mut run = std::mem::take(&mut self.run);
            run.clear();
            while let Some(Kind::Text { chars }) = nodes.get(index).map(|it| self.tree.kind(*it)) {
                run.extend_from_slice(self.text(chars));
                index += 1;
            }
            if self.pre_depth > 0 {
                self.field(b't', &run);
            } else {
                // If whitespace is ignored, a block gets lines of its own.
                let counts = |at: Option<usize>| {
                    let neighbor = at.and_then(|at| nodes.get(at)).filter(|_| is_in_code);
                    neighbor.is_some_and(|it| {
                        self.is_white_space_sensitive
                            || !matches!(self.tree.kind(*it), Kind::BlockStatement { .. })
                    })
                };
                let (before, after) = (counts(first.checked_sub(1)), counts(Some(index)));
                let has_words = !run.trim_ascii().is_empty();
                if before && (after || has_words) && run.trim_ascii_start().len() < run.len() {
                    self.out.push(b' ');
                }
                self.words(&run);
                if after && has_words && run.trim_ascii_end().len() < run.len() {
                    self.out.push(b' ');
                }
            }
            self.run = run;
        }
    }

    #[optimize(size)]
    fn child(&mut self, node: Node) {
        match node.kind {
            _ if node.is_verbatim => self.write_verbatim(node),
            Kind::Element { .. } => self.element(node),
            Kind::BlockStatement { .. } => self.block(node, false),
            Kind::Mustache { .. } => self.mustache(node),
            Kind::MustacheComment { value } => self.mustache_comment(node, value),
            Kind::Comment { value } => self.field(b'c', self.text(value)),
            Kind::Doctype => self.write_verbatim(node),
            _ => {}
        }
    }

    #[optimize(size)]
    fn mustache_comment(&mut self, node: Node, value: Text) {
        let is_tilde = |at: Option<usize>| at.and_then(|at| self.source.get(at)) == Some(&b'~');
        let strips = [
            is_tilde(Some(node.start as usize + 2)),
            is_tilde((node.end as usize).checked_sub(3)),
        ];
        self.out.extend(strips.map(u8::from));
        self.field(b'!', self.text(value));
    }

    #[optimize(size)]
    fn element(&mut self, node: Node) {
        let Kind::Element {
            tag,
            attributes,
            block_params,
            children,
            ..
        } = node.kind
        else {
            return;
        };
        let (tag, children) = (self.text(tag), self.list(children));
        self.field(b'<', tag);
        for &attribute in self.list(attributes) {
            self.attribute(attribute);
        }
        self.names(block_params);
        self.out.push(b'>');
        let is = |name: &[u8]| tag.eq_ignore_ascii_case(name);
        let keeps_white_space = !self.is_white_space(children)
            && (is(b"textarea") || (is(b"pre") && self.is_white_space_sensitive));
        let is_code = tag == b"style" || is(b"script");
        self.pre_depth += usize::from(keeps_white_space);
        let (tree, source) = (self.tree, self.source);
        let texts = children.iter().map(|child| match tree.kind(*child) {
            Kind::Text { chars } => Some(tree.text(source, chars)),
            _ => None,
        });
        // The code may have been formatted. An escaped mustache starts another text.
        match tag {
            b"style" if texts.clone().all(|it| it.is_some()) => {
                let letters = texts.flatten().flatten();
                let letters = letters.filter(|it| it.is_ascii_alphabetic() || !it.is_ascii());
                self.out.extend(letters.map(u8::to_ascii_lowercase));
            }
            b"script" if texts.clone().all(|it| it.is_some()) => {
                texts.flatten().for_each(|it| self.scripts.count(it));
            }
            _ => self.children(children, is_code),
        }
        self.pre_depth -= usize::from(keeps_white_space);
        self.out.push(b'/');
    }

    #[optimize(size)]
    fn attribute(&mut self, id: NodeId) {
        let node = self.tree.node(id);
        match node.kind {
            _ if node.is_verbatim => self.write_verbatim(node),
            Kind::Attr { name, value } => {
                let name = self.text(name);
                self.field(b'@', name);
                let is_class = name.eq_ignore_ascii_case(b"class");
                let is_sorted =
                    (self.tailwind).is_some_and(|it| name == b"class" || it.attributes.has(name));
                let value = self.tree.node(value);
                match value.kind {
                    Kind::Text { chars } if chars.is_empty() && value.start == value.end => {}
                    Kind::Concat { parts } => {
                        self.out.push(b'=');
                        let parts = self.list(parts);
                        for (index, &part) in parts.iter().enumerate() {
                            self.touches =
                                is_sorted.then(|| self.touches_of(parts, index, [false; 2]));
                            self.part_of_value(self.tree.node(part), is_class);
                        }
                    }
                    _ => {
                        self.out.push(b'=');
                        self.touches = is_sorted.then_some([false; 2]);
                        self.part_of_value(value, is_class);
                    }
                }
                self.touches = None;
            }
            Kind::ElementModifier { call } => {
                self.out.push(b'M');
                self.call(call);
            }
            Kind::MustacheComment { value } => self.mustache_comment(node, value),
            _ => {}
        }
    }

    #[optimize(size)]
    fn part_of_value(&mut self, node: Node, is_class: bool) {
        let Kind::Text { chars } = node.kind else {
            return self.mustache(node);
        };
        let mut rest = self.text(chars);
        if let Some(touches) = self.touches {
            return self.classes(rest, touches);
        }
        if is_class {
            return self.words(rest);
        }
        // The printer writes the enclosing quote character as an entity.
        self.out.push(b't');
        while let Some(at) = strings::index_of_char_usize(rest, b'&') {
            self.out.extend_from_slice(&rest[..at]);
            rest = &rest[at..];
            let (character, len) = match rest {
                _ if rest.starts_with(b"&quot;") => (b'"', 6),
                _ if rest.starts_with(b"&apos;") => (b'\'', 6),
                _ => (b'&', 1),
            };
            self.out.push(character);
            rest = &rest[len..];
        }
        self.out.extend_from_slice(rest);
        self.out.push(0);
    }

    #[optimize(size)]
    fn body_of(&self, block: NodeId) -> (&'a [NodeId], Range) {
        match self.tree.kind(block) {
            Kind::Block { body, block_params } => (self.list(body), block_params),
            _ => (&[], Range::default()),
        }
    }

    /// `is_all_of_inverse` means that, apart from whitespace, this block is the whole `{{else}}` part of the enclosing
    /// block. Then `{{else if a}}` and `{{else}}{{#if a}}..{{/if}}` are equivalent. And when two tags have nothing
    /// between them, the first one's right `~` and the second one's left `~` strip nothing, so they're ignored.
    #[optimize(size)]
    fn block(&mut self, node: Node, is_all_of_inverse: bool) {
        let Kind::BlockStatement {
            call,
            program,
            inverse,
            strip,
        } = node.kind
        else {
            return;
        };
        if !self.stack.has_room() {
            return;
        }
        let (body, block_params) = self.body_of(program);
        let (inverse_body, _) = self.body_of(inverse);
        let mut significant = inverse_body
            .iter()
            .filter(|id| self.pre_depth > 0 || !self.is_white_space(std::slice::from_ref(*id)));
        let only = match (significant.next(), significant.next()) {
            (Some(only), None) => Some(self.tree.node(*only))
                .filter(|it| matches!(it.kind, Kind::BlockStatement { .. }) && !it.is_verbatim),
            _ => None,
        };
        let mut strip = strip & !ast::CHAINED;
        if only.is_some() {
            strip &= !(ast::INVERSE_CLOSE | ast::CLOSE_OPEN);
        }
        if is_all_of_inverse {
            strip &= !(ast::OPEN_OPEN | ast::CLOSE_CLOSE);
        }
        self.out.extend([b'#', strip]);
        self.call(call);
        self.names(block_params);
        self.out.push(b'>');
        self.children(body, false);
        if inverse != NOTHING {
            self.out.push(b'^');
            match only {
                Some(only) => self.block(only, true),
                None => self.children(inverse_body, false),
            }
        }
        self.out.push(b'/');
    }

    #[optimize(size)]
    fn mustache(&mut self, node: Node) {
        match node.kind {
            _ if node.is_verbatim => self.write_verbatim(node),
            Kind::Mustache {
                call,
                is_trusting,
                strip,
            } => {
                self.out.extend([b'{', u8::from(is_trusting), strip]);
                self.call(call);
            }
            _ => {}
        }
    }

    #[optimize(size)]
    fn call(&mut self, call: Call) {
        self.expression(call.path);
        let (outer, params) = (self.touches, self.list(call.params));
        let is_concat = matches!(self.tree.kind(call.path), Kind::Path { name, tail, .. }
            if tail.is_empty() && self.text(name) == b"concat");
        for (index, &param) in params.iter().enumerate() {
            self.out.push(b',');
            if is_concat {
                self.touches = outer.map(|outer| self.touches_of(params, index, outer));
            }
            self.expression(param);
        }
        self.touches = outer;
        for &pair in self.list(call.pairs) {
            if let Kind::HashPair { key, value } = self.tree.kind(pair) {
                self.field(b'=', self.text(key));
                self.expression(value);
            }
        }
        self.out.push(b'}');
    }

    #[optimize(size)]
    fn expression(&mut self, id: NodeId) {
        let node = self.tree.node(id);
        match node.kind {
            _ if node.is_verbatim => self.write_verbatim(node),
            Kind::SubExpression { .. } if !self.stack.has_room() => {}
            Kind::SubExpression { call } => {
                self.out.push(b'(');
                self.call(call);
            }
            Kind::Path { head, name, tail } => {
                self.out.push(head as u8);
                self.field(b'p', self.text(name));
                self.names(tail);
            }
            Kind::String { value } => match self.touches {
                Some(touches) => self.classes(self.text(value), touches),
                None => self.field(b's', self.text(value)),
            },
            Kind::Number { token } => {
                let value = std::str::from_utf8(self.text(token)).ok();
                let value = value
                    .and_then(|it| it.parse::<f64>().ok())
                    .unwrap_or(f64::NAN);
                self.field(b'n', &value.to_bits().to_le_bytes());
            }
            Kind::Boolean(value) => self.out.extend([b'b', u8::from(value)]),
            Kind::Undefined => self.out.push(b'u'),
            Kind::Null => self.out.push(b'0'),
            _ => {}
        }
    }
}
