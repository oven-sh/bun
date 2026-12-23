//! Writes a component as one TSX program, for `bun lint`: the component script, then the template as a JSX fragment.
//! What a `<script>` contains is not part of it, because the browser runs that, as a module of its own.
//!
//! The program keeps the component's own bytes wherever JSX reads them as Astro does, so a position in it is a
//! position in the component. Where the two differ, the program gets what JSX needs: `<br>` becomes `<br/>`,
//! `<a href=x>` becomes `<a href="x">`, `{name}` among the attributes becomes `name={name}`, `<!-- -->` becomes
//! `{/* */}`, a `>` in text becomes a `_`, and `onclick` on an HTML element becomes `onClick`.

use super::ast::{Attribute, Code, Content, Element, Expression, Node, Span, Tree, Value};

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
enum Kind {
    /// The component's own bytes.
    Copied,
    /// As many bytes as in the component, but different ones.
    Changed,
    /// Bytes that stand for something at one position in the component.
    At,
    /// Bytes that stand for a range of the component of another length: `onClick` for `onclick`.
    Named,
    /// Bytes that stand for nothing in the component.
    Added,
}

#[derive(Copy, Clone, Debug)]
struct Segment {
    /// Where it starts in the program.
    at: u32,
    /// Where it starts in the component.
    source: u32,
    len: u32,
    /// How long it is in the component, if it is [`Kind::Named`].
    source_len: u32,
    kind: Kind,
}

/// The attributes that `eslint-plugin-jsx-a11y` only knows by the name React gives them. HTML's names are not
/// case-sensitive, so `onclick` is all of `onClick`, `ONCLICK` and `onclick`.
const REACT_NAMES: [&[u8]; 30] = [
    b"autoFocus",
    b"contentEditable",
    b"onBlur",
    b"onClick",
    b"onContextMenu",
    b"onDblClick",
    b"onDrag",
    b"onDragEnd",
    b"onDragEnter",
    b"onDragExit",
    b"onDragLeave",
    b"onDragOver",
    b"onDragStart",
    b"onDrop",
    b"onError",
    b"onFocus",
    b"onKeyDown",
    b"onKeyPress",
    b"onKeyUp",
    b"onLoad",
    b"onMouseDown",
    b"onMouseEnter",
    b"onMouseLeave",
    b"onMouseMove",
    b"onMouseOut",
    b"onMouseOver",
    b"onMouseUp",
    b"onTouchEnd",
    b"onTouchStart",
    b"tabIndex",
];

/// A `<script>` that Astro reads as JavaScript or TypeScript.
#[derive(Copy, Clone, Debug)]
pub struct Script {
    /// Its code.
    pub inner: Span,
    /// True if the browser runs it as a classic script, whose top level is the page's global scope. Astro makes a
    /// module of a script that has no attribute other than `src`, and leaves any other as it is. Of those, one with
    /// `type="module"` is a module too, and Astro puts the code of one with `define:vars` in a function.
    pub is_classic: bool,
    /// True if it has `define:vars`, whose names Astro declares at the start of the script.
    pub defines_vars: bool,
}

#[derive(Default)]
pub struct Lowered {
    /// The program.
    pub text: Vec<u8>,
    segments: Vec<Segment>,
    pub scripts: Vec<Script>,
}

impl Lowered {
    fn segment(&self, offset: u32) -> Option<&Segment> {
        let after = self.segments.partition_point(|it| it.at <= offset);
        self.segments[..after]
            .last()
            .filter(|it| offset < it.at + it.len)
    }

    /// Where in the component the program's byte at `offset` is. `None` if nothing in the component stands for it.
    pub fn start(&self, offset: u32) -> Option<u32> {
        if offset as usize >= self.text.len() {
            return self.end(offset);
        }
        let segment = self.segment(offset)?;
        match segment.kind {
            Kind::Copied | Kind::Changed => Some(segment.source + (offset - segment.at)),
            Kind::At | Kind::Named => Some(segment.source),
            Kind::Added => None,
        }
    }

    /// Where in the component a range of the program that ends before `offset` ends.
    pub fn end(&self, offset: u32) -> Option<u32> {
        let segment = self.segment(offset.checked_sub(1)?)?;
        match segment.kind {
            Kind::Copied | Kind::Changed => Some(segment.source + (offset - segment.at)),
            Kind::At => Some(segment.source),
            Kind::Named if offset == segment.at + segment.len => {
                Some(segment.source + segment.source_len)
            }
            Kind::Named => Some(segment.source),
            Kind::Added => None,
        }
    }

    /// The range of the component that a range of the program is a copy of. `None` if any of it is not a copy: then
    /// text written for the program can't replace it.
    pub fn copied(&self, start: u32, end: u32) -> Option<(u32, u32)> {
        let is_copied = |it: &&Segment| it.kind == Kind::Copied;
        if start == end {
            let at = match self.segment(start).filter(is_copied) {
                Some(_) => self.start(start)?,
                None => {
                    self.segment(start.checked_sub(1)?).filter(is_copied)?;
                    self.end(start)?
                }
            };
            return Some((at, at));
        }
        let first = self.segments.partition_point(|it| it.at + it.len <= start);
        let mut segments = self.segments[first..].iter().take_while(|it| it.at < end);
        match segments.all(|it| it.kind == Kind::Copied) {
            true => Some((self.start(start)?, self.end(end)?)),
            false => None,
        }
    }
}

struct Lowering<'t> {
    text: &'t [u8],
    out: Lowered,
    /// The number of open `<math>` elements.
    foreign: u32,
}

fn is_space(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t' | b'\n' | b'\r' | 0x0c)
}

fn is_name(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$' | b'-') || byte >= 0x80
}

/// Writes `tree`, which is the tree of `text`, as a program.
pub fn lower(text: &[u8], tree: &Tree) -> Lowered {
    let mut lowering = Lowering {
        text,
        out: Lowered::default(),
        foreign: 0,
    };
    lowering.out.text.reserve(text.len() + text.len() / 8 + 64);
    if let Some(frontmatter) = &tree.frontmatter {
        lowering.code(&frontmatter.code);
        lowering.add(b"\n");
    }
    let is_blank =
        |it: &Node| matches!(it, Node::Text(span) if span.of(text).iter().all(|&it| is_space(it)));
    if !tree.children.iter().all(is_blank) {
        lowering.add(b";<>");
        lowering.nodes(&tree.children);
        lowering.add(b"</>;\n");
    }
    // Astro reads the type of the component's props from a type of this name, so it is used.
    let code = tree
        .frontmatter
        .as_ref()
        .map_or(&b""[..], |it| it.code.span.of(text));
    if code.windows(5).any(|it| it == b"Props") {
        lowering.add(b"type __Props = Props;\n");
    }
    lowering.out
}

impl Lowering<'_> {
    fn push(&mut self, kind: Kind, source: usize, bytes: &[u8]) {
        if bytes.is_empty() {
            return;
        }
        let at = self.out.text.len() as u32;
        self.out.text.extend_from_slice(bytes);
        if let Some(last) = self.out.segments.last_mut()
            && last.kind == kind
            && matches!(kind, Kind::Copied | Kind::Changed)
            && last.source + last.len == source as u32
        {
            last.len += bytes.len() as u32;
            return;
        }
        self.out.segments.push(Segment {
            at,
            source: source as u32,
            len: bytes.len() as u32,
            source_len: 0,
            kind,
        });
    }

    /// Writes `bytes` for a range of the component.
    fn name(&mut self, bytes: &[u8], span: Span) {
        self.push(Kind::Named, span.start as usize, bytes);
        if let Some(last) = self.out.segments.last_mut() {
            last.source_len = span.end - span.start;
        }
    }

    fn copy(&mut self, from: u32, to: u32) {
        let text = self.text;
        if from < to {
            self.push(
                Kind::Copied,
                from as usize,
                &text[from as usize..to as usize],
            );
        }
    }

    fn at(&mut self, bytes: &[u8], source: u32) {
        self.push(Kind::At, source as usize, bytes);
    }

    fn add(&mut self, bytes: &[u8]) {
        self.push(Kind::Added, 0, bytes);
    }

    /// Copies a range, with `change` deciding what each byte becomes.
    fn change(&mut self, span: Span, change: impl Fn(usize, u8) -> u8) {
        let text = self.text;
        for (index, &byte) in span.of(text).iter().enumerate() {
            let changed = change(index, byte);
            let kind = match changed == byte {
                true => Kind::Copied,
                false => Kind::Changed,
            };
            self.push(kind, span.start as usize + index, &[changed]);
        }
    }

    /// Text. JSX has no text with these characters in it.
    fn text(&mut self, span: Span) {
        self.change(span, |_, byte| match byte {
            b'{' | b'}' | b'<' | b'>' => b'_',
            _ => byte,
        });
    }

    fn nodes(&mut self, nodes: &[Node]) {
        let Some(first) = nodes.first() else { return };
        let mut at = first.span().start;
        for node in nodes {
            let span = node.span();
            // Only between elements in an expression, where it is whitespace.
            self.copy(at, span.start);
            at = span.end;
            match node {
                Node::Text(span) => self.text(*span),
                Node::Comment(span) => {
                    let inner = Span {
                        start: span.start + 4,
                        end: span.end - 3,
                    };
                    self.at(b"{/*", span.start);
                    let text = self.text;
                    self.change(inner, |index, byte| {
                        match byte == b'/'
                            && index > 0
                            && text[inner.start as usize + index - 1] == b'*'
                        {
                            true => b'_',
                            false => byte,
                        }
                    });
                    self.at(b"*/}", inner.end);
                }
                Node::Doctype(_) | Node::StrayEndTag(_) => {}
                Node::Element(element) => self.element(element),
                Node::Expression(expression) => self.expression(expression),
            }
        }
    }

    fn expression(&mut self, expression: &Expression) {
        self.copy(expression.span.start, expression.code.span.start);
        self.code(&expression.code);
        self.copy(expression.code.span.end, expression.span.end);
    }

    fn code(&mut self, code: &Code) {
        let text = self.text;
        let mut at = code.span.start;
        let mut rest = &code.markup[..];
        while let Some(first) = rest.first() {
            // Elements with nothing between them are one expression.
            let mut len = 1;
            while let Some(next) = rest.get(len) {
                let between = Span {
                    start: rest[len - 1].span().end,
                    end: next.span().start,
                };
                if !between.of(text).iter().all(|&it| is_space(it)) {
                    break;
                }
                len += 1;
            }
            let (group, after) = rest.split_at(len);
            let (start, end) = (first.span().start, group[len - 1].span().end);
            self.copy(at, start);
            let foreign = std::mem::take(&mut self.foreign);
            match group {
                [Node::Element(element)] => self.element(element),
                _ => {
                    self.at(b"<>", start);
                    self.nodes(group);
                    self.at(b"</>", end);
                }
            }
            self.foreign = foreign;
            (at, rest) = (end, after);
        }
        self.copy(at, code.span.end);
    }

    fn element(&mut self, element: &Element) {
        let text = self.text;
        let name = element.name.of(text);
        self.copy(element.span.start, element.name.end);
        let is_html = !element.is_component(text) && !name.contains(&b'-');
        for attribute in &element.attributes {
            self.at(b" ", attribute.span.start);
            self.attribute(attribute, is_html);
        }
        let tag_end = element.start_tag_end();
        let has_children = match element.content {
            Content::Children => !element.is_void && !element.is_self_closing,
            Content::Raw => true,
            Content::Script | Content::Data | Content::Style => false,
        };
        if element.content == Content::Script {
            let is_src = |it: &Attribute| it.name.of(text) == b"src";
            let is_vars = |it: &Attribute| it.name.of(text) == b"define:vars";
            let is_module = element.attribute(text, b"type").is_some_and(|it| {
                let value = match it.value {
                    Value::Quoted(span) => &text[span.start as usize + 1..span.end as usize - 1],
                    Value::Unquoted(span) => span.of(text),
                    _ => return false,
                };
                value.trim_ascii().eq_ignore_ascii_case(b"module")
            });
            let defines_vars = element.attributes.iter().any(is_vars);
            self.out.scripts.push(Script {
                inner: element.inner,
                is_classic: !element.attributes.iter().all(is_src) && !is_module && !defines_vars,
                defines_vars,
            });
        }
        if !has_children {
            return self.at(b"/>", tag_end.saturating_sub(1));
        }
        self.at(b">", tag_end.saturating_sub(1));
        match element.content {
            Content::Raw => self.text(element.inner),
            _ => {
                self.foreign += u32::from(name == b"math");
                self.nodes(&element.children);
                self.foreign -= u32::from(name == b"math");
            }
        }
        let end = element.end_tag.map_or(element.span.end, |it| it.start);
        self.at(b"</", end);
        self.at(name, end);
        self.at(b">", end);
    }

    /// An attribute's name. JSX allows one `:` in it, and no `@` or `.`.
    fn attribute_name(&mut self, name: Span, is_html: bool) {
        let text = name.of(self.text);
        if is_html
            && let Some(react) = REACT_NAMES.iter().find(|it| it.eq_ignore_ascii_case(text))
            && *react != text
        {
            return self.name(react, name);
        }
        // The other names that React has for something in HTML or in Astro. `set:html` and `set:text` are the
        // element's content, on a component too.
        let other: Option<&[u8]> = match text {
            b"set:html" => Some(b"dangerouslySetInnerHTML"),
            b"set:text" => Some(b"children"),
            _ if is_html && text.eq_ignore_ascii_case(b"for") => Some(b"htmlFor"),
            _ => None,
        };
        if let Some(other) = other {
            return self.name(other, name);
        }
        let colon = text.iter().position(|&it| it == b':');
        self.change(name, |index, byte| {
            let is_start = index == 0 || Some(index - 1) == colon;
            let is_colon = Some(index) == colon && index > 0 && index + 1 < text.len();
            match is_colon
                || (is_name(byte) && !(is_start && (byte == b'-' || byte.is_ascii_digit())))
            {
                true => byte,
                false => b'_',
            }
        });
    }

    fn attribute(&mut self, attribute: &Attribute, is_html: bool) {
        let text = self.text;
        let equals = |this: &mut Self, value: Span| {
            this.attribute_name(attribute.name, is_html);
            this.copy(attribute.name.end, value.start);
        };
        match &attribute.value {
            Value::None => self.attribute_name(attribute.name, is_html),
            Value::Quoted(value) => {
                equals(self, *value);
                self.copy(value.start, value.end);
            }
            Value::Unquoted(value) => {
                equals(self, *value);
                let quote = match value.of(text).contains(&b'"') {
                    true => b"'",
                    false => b"\"",
                };
                self.at(quote, value.start);
                self.change(*value, |_, byte| match byte == b'\'' && quote == b"'" {
                    true => b'_',
                    false => byte,
                });
                self.at(quote, value.end);
            }
            Value::Template(value) => {
                equals(self, *value);
                self.at(b"{", value.start);
                self.copy(value.start, value.end);
                self.at(b"}", value.end);
            }
            Value::Expression(expression) => {
                equals(self, expression.span);
                let code = expression.code.span;
                match code.of(text).iter().all(|&it| is_space(it)) {
                    true => self.at(b"{undefined}", expression.span.start),
                    false => self.expression(expression),
                }
            }
            Value::Shorthand(expression) => {
                let name = expression.code.span.of(text).trim_ascii();
                let is_name = !name.is_empty() && name.iter().all(|&it| is_name(it) && it != b'-');
                let start = expression.span.start;
                self.at(if is_name { name } else { b"__astro" }, start);
                self.at(b"=", start);
                self.expression(expression);
            }
            Value::Spread(expression) => self.expression(expression),
        }
    }
}
