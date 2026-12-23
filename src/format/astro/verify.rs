//! Checks that formatting didn't lose or invent anything. Used by `bun fmt --debug-check`.
//!
//! The output is parsed and compared with the input:
//!
//! - The elements, expressions, comments and doctypes are the same, in the same order and with the same nesting, and
//!   the elements have the same attributes in the same order. `{name}` equals `name={name}`.
//! - The template's text has the same words in the same order, with whitespace between the same words, and between
//!   words and their neighbours. Whitespace counts the way Astro's compiler counts it, which is JSX's way: a line
//!   break and the whitespace around it is nothing, anything else is one space, and `{" "}` is a space. Whitespace
//!   doesn't count next to an element that isn't laid out inline or at the ends of one, unless
//!   `htmlWhitespaceSensitivity` is `strict`, and with `ignore` it doesn't count next to any tag. In `<pre>` and the
//!   like every byte counts.
//! - A fragment without attributes is the same as its content: `{a && <b /><i />}` gets one.
//! - A quoted attribute value is the same byte for byte, and `class` word for word. Where the browser reads the
//!   value, `&quot;` is the same as `"` and `&apos;` as `'`.
//! - Everything that's code has each letter the same number of times: the component script, expressions, scripts and
//!   style sheets. See `html/verify.rs`.

use super::ast::{Attribute, Code, Content, Element, Node, Value};
use super::template::{Svg, is_inline, keeps_text_of, svg_of, swallows_edges};
use super::{parser, prepared};
use crate::html::verify::{Reader, Signature};
use crate::options::HtmlWhitespaceSensitivity;

struct Check<'t> {
    text: &'t [u8],
    reader: Reader,
    sensitivity: HtmlWhitespaceSensitivity,
}

/// What the siblings being read are in.
#[derive(Copy, Clone)]
struct Within {
    /// Every byte of text counts.
    keeps_text: bool,
    /// Whitespace at the ends doesn't count.
    has_free_ends: bool,
    svg: Option<Svg>,
}

/// Stands for a node that isn't text, in the text of its siblings.
const NODE: u8 = 0;
/// The same, where the whitespace next to it doesn't count.
const NODE_WITH_FREE_SIDES: u8 = 1;

/// Whitespace in JSX.
fn is_space(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t' | b'\n' | b'\r')
}

/// `value` with `&quot;` and `&apos;` as the quotes they stand for.
fn without_quote_entities(value: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(value.len());
    let mut rest = value;
    while let Some((&byte, tail)) = rest.split_first() {
        let (decoded, len) = match byte {
            b'&' if rest.starts_with(b"&quot;") => (b'"', 6),
            b'&' if rest.starts_with(b"&apos;") => (b'\'', 6),
            _ => (byte, 1),
        };
        out.push(decoded);
        rest = if len == 1 { tail } else { &rest[len..] };
    }
    out
}

/// Appends `text` the way JSX reads it: lines are trimmed where they meet a line break, and the ones left are
/// joined with a space.
fn push_jsx_text(text: &[u8], out: &mut Vec<u8>) {
    let lines = text.split(|&it| it == b'\n');
    let last = lines.clone().count() - 1;
    let mut is_first_written = true;
    for (index, mut line) in lines.enumerate() {
        if index > 0 {
            line = line.trim_ascii_start();
        }
        if index < last {
            line = line.trim_ascii_end();
        }
        if line.is_empty() {
            continue;
        }
        if !std::mem::take(&mut is_first_written) {
            out.push(b' ');
        }
        out.extend_from_slice(line);
    }
}

impl Check<'_> {
    #[optimize(size)]
    fn code(&mut self, code: &Code) {
        self.reader.mark(1);
        let mut start = code.span.start as usize;
        for node in &code.markup {
            let span = node.span();
            self.reader.count(
                self.text
                    .get(start..span.start as usize)
                    .unwrap_or_default(),
            );
            start = span.end as usize;
        }
        self.reader.count(
            self.text
                .get(start..code.span.end as usize)
                .unwrap_or_default(),
        );
        let within = Within {
            keeps_text: false,
            has_free_ends: false,
            svg: None,
        };
        self.children(&code.markup, within);
        self.reader.mark(0);
    }

    #[optimize(size)]
    fn attribute(&mut self, attribute: &Attribute, is_for_astro: bool) {
        let text = self.text;
        let name = attribute.name.of(text);
        self.reader.mark(2);
        match &attribute.value {
            Value::None => self.reader.exact(name),
            Value::Quoted(value) | Value::Unquoted(value) => {
                self.reader.exact(name);
                self.reader.mark(3);
                let value = value.of(text);
                let value = match (value.first(), value.last()) {
                    (Some(b'"'), Some(b'"')) | (Some(b'\''), Some(b'\'')) if value.len() > 1 => {
                        &value[1..value.len() - 1]
                    }
                    _ => value,
                };
                let decoded;
                let value = match is_for_astro || !value.contains(&b'&') {
                    true => value,
                    false => {
                        decoded = without_quote_entities(value);
                        &decoded[..]
                    }
                };
                match name == b"class" {
                    true => value
                        .split(|&it| is_space(it))
                        .filter(|it| !it.is_empty())
                        .for_each(|it| self.reader.exact(it)),
                    false => self.reader.exact(value),
                }
            }
            Value::Template(value) => {
                self.reader.exact(name);
                self.reader.mark(4);
                self.reader.count(value.of(text));
            }
            Value::Expression(expression) => {
                self.reader.exact(name);
                self.code(&expression.code);
            }
            Value::Shorthand(expression) => {
                self.reader
                    .exact(expression.code.span.of(text).trim_ascii());
                self.code(&expression.code);
            }
            Value::Spread(expression) => {
                self.reader.mark(5);
                self.code(&expression.code);
            }
        }
    }

    #[optimize(size)]
    fn is_free_around(&self, element: &Element, svg: Option<Svg>) -> bool {
        match self.sensitivity {
            HtmlWhitespaceSensitivity::Strict => false,
            HtmlWhitespaceSensitivity::Ignore => true,
            HtmlWhitespaceSensitivity::Css => {
                !element.is_fragment() && !is_inline(element, self.text, svg)
            }
        }
    }

    /// True if whitespace at the ends of `element`'s content may come and go.
    fn has_free_ends(&self, element: &Element, svg: Option<Svg>) -> bool {
        match self.sensitivity {
            HtmlWhitespaceSensitivity::Css => {
                !element.is_fragment() && swallows_edges(element, self.text, svg)
            }
            _ => self.is_free_around(element, svg),
        }
    }

    #[optimize(size)]
    fn element(&mut self, element: &Element, within: Within) {
        let text = self.text;
        self.reader.mark(6);
        self.reader.exact(element.name.of(text));
        for attribute in &element.attributes {
            let name = attribute.name.of(text);
            self.attribute(attribute, element.gives_value_to_astro(text, name));
        }
        self.reader.mark(7);
        match element.content {
            Content::Children => {
                let svg = svg_of(element, text, within.svg);
                let within = Within {
                    keeps_text: within.keeps_text || keeps_text_of(element, text),
                    has_free_ends: self.has_free_ends(element, svg),
                    svg,
                };
                self.children(&element.children, within);
            }
            Content::Raw => self.reader.exact(element.inner.of(text)),
            Content::Script | Content::Data | Content::Style => {
                self.reader.count(element.inner.of(text))
            }
        }
        self.reader.mark(0);
    }

    /// Appends `nodes` to `flat`, with a fragment's content in its place.
    fn flatten<'n>(&self, nodes: &'n [Node], flat: &mut Vec<&'n Node>) {
        for node in nodes {
            match node {
                Node::Element(it) if it.is_fragment() && it.attributes.is_empty() => {
                    self.flatten(&it.children, flat)
                }
                _ => flat.push(node),
            }
        }
    }

    /// Reads `nodes`, which are siblings. Their text is read first, with a byte for each node that isn't text. The
    /// parser has bounded their depth.
    #[optimize(size)]
    fn children(&mut self, nodes: &[Node], within: Within) {
        let text = self.text;
        let mut flat = Vec::with_capacity(nodes.len());
        self.flatten(nodes, &mut flat);
        let is_space_string = |node: &Node| match node {
            Node::Expression(it) if !within.keeps_text => {
                matches!(
                    it.code.span.of(text).trim_ascii(),
                    b"\" \"" | b"' '" | b"` `"
                )
            }
            _ => false,
        };
        let mut words = Vec::new();
        for &node in &flat {
            match node {
                Node::Text(span) if within.keeps_text => words.extend_from_slice(span.of(text)),
                Node::Text(span) => push_jsx_text(span.of(text), &mut words),
                _ if is_space_string(node) => words.push(b' '),
                Node::Element(it) if self.is_free_around(it, svg_of(it, text, within.svg)) => {
                    words.push(NODE_WITH_FREE_SIDES)
                }
                _ => words.push(NODE),
            }
        }
        if !within.keeps_text {
            let mut kept = Vec::with_capacity(words.len());
            for (at, &byte) in words.iter().enumerate() {
                let is_next_free = || {
                    let rest = words[at..].iter().find(|it| !is_space(**it));
                    matches!(rest, Some(&NODE_WITH_FREE_SIDES))
                        || (rest.is_none() && within.has_free_ends)
                };
                match (is_space(byte), kept.last()) {
                    (false, _) => kept.push(byte),
                    (true, None) if within.has_free_ends => {}
                    (true, Some(&(b' ' | NODE_WITH_FREE_SIDES))) => {}
                    (true, _) if is_next_free() => {}
                    (true, _) => kept.push(b' '),
                }
            }
            words = kept;
        }
        self.reader.exact(&words);
        for node in flat {
            match node {
                Node::Text(_) => {}
                Node::Comment(span) => {
                    self.reader.mark(9);
                    self.reader.count(span.of(text));
                }
                Node::Doctype(_) => self.reader.mark(10),
                Node::StrayEndTag(span) => self.reader.exact(span.of(text)),
                Node::Element(element) => self.element(element, within),
                Node::Expression(_) if is_space_string(node) => {}
                Node::Expression(expression) => self.code(&expression.code),
            }
        }
    }
}

#[optimize(size)]
fn signature(text: &[u8], sensitivity: HtmlWhitespaceSensitivity) -> Option<Signature> {
    let (tree, errors) = parser::parse(text).ok()?;
    if !errors.is_empty() {
        return None;
    }
    let mut check = Check {
        text,
        reader: Reader::default(),
        sensitivity,
    };
    if let Some(frontmatter) = &tree.frontmatter
        && !frontmatter.code.span.of(text).trim_ascii().is_empty()
    {
        check.code(&frontmatter.code);
    }
    let within = Within {
        keeps_text: false,
        has_free_ends: true,
        svg: None,
    };
    check.children(&tree.children, within);
    Some(check.reader.finish())
}

/// True if `after`, the formatted form of `before`, has the same content as `before`.
#[optimize(size)]
pub(super) fn has_same_content(
    before: &[u8],
    after: &[u8],
    sensitivity: HtmlWhitespaceSensitivity,
) -> bool {
    match (
        signature(&prepared(before), sensitivity),
        signature(&prepared(after), sensitivity),
    ) {
        (Some(before), Some(after)) => before == after,
        _ => false,
    }
}
