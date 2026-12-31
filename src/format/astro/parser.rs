//! The parser for Astro components. It reads what Astro's compiler reads (the `astro` module of `oxc_parser` in
//! <https://github.com/withastro/oxc>): the template is JSX with HTML's void elements, comments, unquoted attribute
//! values and raw text.
//!
//! JavaScript is not parsed here. It is scanned, token by token, for the two things that the markup around it depends
//! on: where it ends, and where an element starts in it. A `<` starts an element where an expression can start and a
//! name, a `>` or a whole comment follows, which is the rule of Astro's parser. If no element can be read there,
//! the `<` is an operator after all.
//!
//! That second reading scans the same text again, so it is paid for: an element that could not be read is not tried
//! twice, and a file gets only so much text read in vain before the element's error is the file's.

use rustc_hash::FxHashSet;

use super::ast::{
    Attribute, Code, Content, Element, Error, ErrorKind, Expression, Frontmatter, Node, Span, Tree,
    Value,
};

/// Elements, expressions and template literals nested deeper than this are an error rather than a stack overflow. The
/// code that walks the tree afterwards recurses once for each level too.
const MAX_DEPTH: u32 = 512;

/// How much text may be read in vain, for each byte of the file and on top of that. Each `<` in code that turns out to
/// be an operator costs what was read to find that out, which is the rest of the file.
const WASTE_PER_BYTE: usize = 32;
const WASTE_ALLOWANCE: usize = 1 << 20;

const VOID_ELEMENTS: [&[u8]; 14] = [
    b"area", b"base", b"br", b"col", b"embed", b"hr", b"img", b"input", b"link", b"meta", b"param",
    b"source", b"track", b"wbr",
];

/// The values of `type` with which Astro reads a `<script>` as JavaScript.
const SCRIPT_TYPES: [&[u8]; 6] = [
    b"text/javascript",
    b"text/ecmascript",
    b"application/javascript",
    b"application/ecmascript",
    b"application/x-javascript",
    b"module",
];

/// Keywords after which an expression starts, so that a `/` is a regular expression and a `<` an element.
const BEFORE_EXPRESSION: [&[u8]; 16] = [
    b"return",
    b"typeof",
    b"case",
    b"do",
    b"else",
    b"in",
    b"of",
    b"instanceof",
    b"new",
    b"delete",
    b"void",
    b"throw",
    b"yield",
    b"await",
    b"default",
    b"extends",
];

type Result<T> = std::result::Result<T, Error>;

/// What the token before the current one says about the current one.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Before {
    /// An expression can start here.
    Start,
    /// An expression has just ended: a name, a literal, a `)` or a `]`.
    Operand,
    /// An element has just ended. Another one can follow it.
    Markup,
}

/// Where a piece of code ends.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Until {
    /// At the `}` that closes the `{` before the code.
    Brace,
    /// At the `---` that closes the frontmatter.
    Fence,
}

struct Parser<'t> {
    text: &'t [u8],
    depth: u32,
    /// Says no before the stack runs out, on a thread whose stack is too small for `MAX_DEPTH`.
    stack: bun_core::StackCheck,
    /// Where in code a `<` was read as an element in vain. It is one at every reading, as the elements around the
    /// code don't count inside it.
    operators: FxHashSet<u32>,
    /// The text read in vain so far, in bytes.
    waste: usize,
    /// The part of a line in which a regular expression was looked for and not found.
    without_regular_expression: (usize, usize),
    /// The names of the open elements, innermost last.
    open: Vec<Span>,
    /// The number of open `<math>` elements. In one, `{` is text.
    foreign: u32,
    errors: Vec<Error>,
}

/// Parses a component. `Err` is what leaves no tree to work with. `Ok` also has the errors that Astro reports and
/// that the tree gets past: an element without an end tag, an end tag without an element.
pub fn parse(text: &[u8]) -> Result<(Tree, Vec<Error>)> {
    let mut parser = Parser {
        text,
        depth: 0,
        stack: bun_core::StackCheck::init()
            .with_at_most(bun_threading::thread_pool::DEFAULT_THREAD_STACK_SIZE as usize / 4),
        operators: FxHashSet::default(),
        waste: 0,
        without_regular_expression: (0, 0),
        open: Vec::new(),
        foreign: 0,
        errors: Vec::new(),
    };
    let mut tree = Tree::default();
    let mut at = 0;
    if let Some(open) = opening_fence(text) {
        let mut code = Code::default();
        let end = parser.code(open + 3, Until::Fence, &mut code.markup)?;
        code.span = Span::new(open + 3, end);
        tree.frontmatter = Some(Frontmatter {
            span: Span::new(open, end + 3),
            code,
        });
        at = end + 3;
    }
    let (children, end) = parser.children(at)?;
    debug_assert_eq!(end, text.len());
    tree.children = children;
    Ok((tree, parser.errors))
}

/// The offset of the `---` that opens the frontmatter. Anything but markup can come before it.
fn opening_fence(text: &[u8]) -> Option<usize> {
    let mut dashes = 0;
    for (index, &byte) in text.iter().enumerate() {
        match byte {
            b'-' => {
                dashes += 1;
                if dashes == 3 {
                    return Some(index - 2);
                }
            }
            b'<' | b'{' | b'}' => return None,
            _ => dashes = 0,
        }
    }
    None
}

fn is_name_start(byte: u8) -> bool {
    byte.is_ascii_alphabetic()
}

fn is_word(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'$' || byte >= 0x80
}

fn is_space(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t' | b'\n' | b'\r' | 0x0c)
}

fn find(text: &[u8], from: usize, needle: &[u8]) -> Option<usize> {
    let rest = text.get(from..)?;
    rest.windows(needle.len())
        .position(|it| it == needle)
        .map(|it| from + it)
}

fn find_ignoring_case(text: &[u8], from: usize, needle: &[u8]) -> Option<usize> {
    let rest = text.get(from..)?;
    rest.windows(needle.len())
        .position(|it| it.eq_ignore_ascii_case(needle))
        .map(|it| from + it)
}

impl Parser<'_> {
    fn at(&self, index: usize) -> u8 {
        self.text.get(index).copied().unwrap_or(0)
    }

    fn skip_spaces(&self, mut at: usize) -> usize {
        while at < self.text.len() && is_space(self.text[at]) {
            at += 1;
        }
        at
    }

    fn error<T>(&self, kind: ErrorKind, at: usize) -> Result<T> {
        Err(Error {
            kind,
            at: at as u32,
        })
    }

    /// One level deeper, for what calls itself through what it contains. The caller leaves the level again.
    fn enter(&mut self, at: usize) -> Result<()> {
        if self.depth >= MAX_DEPTH || !self.stack.is_safe_to_recurse() {
            return self.error(ErrorKind::NestedTooDeeply, at);
        }
        self.depth += 1;
        Ok(())
    }

    /// True if a tag, a comment or a doctype starts at this `<`.
    fn is_tag_start(&self, at: usize) -> bool {
        let next = self.at(at + 1);
        is_name_start(next) || matches!(next, b'/' | b'>' | b'!')
    }

    /// Reads nodes up to the end tag of the innermost open element, or to the end of the text. Returns the offset of
    /// that end tag's `<`.
    fn children(&mut self, mut at: usize) -> Result<(Vec<Node>, usize)> {
        let mut children = Vec::new();
        let is_foreign = self.foreign > 0;
        let text = self.text;
        while at < text.len() {
            match text[at] {
                b'<' if self.is_tag_start(at) => match text[at + 1] {
                    b'/' => {
                        let name_start = at + 2;
                        let mut name_end = name_start;
                        while name_end < text.len()
                            && !is_space(text[name_end])
                            && text[name_end] != b'>'
                        {
                            name_end += 1;
                        }
                        let name = &text[name_start..name_end];
                        if self.open.iter().any(|it| it.of(text) == name) {
                            return Ok((children, at));
                        }
                        let Some(end) = find(text, name_end, b">") else {
                            return self.error(ErrorKind::UnclosedTag, at);
                        };
                        self.errors.push(Error {
                            kind: ErrorKind::StrayEndTag,
                            at: at as u32,
                        });
                        children.push(Node::StrayEndTag(Span::new(at, end + 1)));
                        at = end + 1;
                    }
                    b'!' => {
                        let node = self.comment_or_doctype(at)?;
                        at = node.span().end as usize;
                        children.push(node);
                    }
                    _ => {
                        let element = self.element(at)?;
                        at = element.span.end as usize;
                        children.push(Node::Element(element));
                    }
                },
                b'{' if !is_foreign => {
                    let expression = self.expression(at)?;
                    at = expression.span.end as usize;
                    children.push(Node::Expression(Box::new(expression)));
                }
                _ => {
                    let start = at;
                    at += 1;
                    while at < text.len() {
                        match text[at] {
                            b'<' if self.is_tag_start(at) => break,
                            b'{' if !is_foreign => break,
                            _ => at += 1,
                        }
                    }
                    children.push(Node::Text(Span::new(start, at)));
                }
            }
        }
        Ok((children, at))
    }

    fn comment_or_doctype(&mut self, at: usize) -> Result<Node> {
        let text = self.text;
        if text[at..].starts_with(b"<!--") {
            return match find(text, at + 4, b"-->") {
                Some(end) => Ok(Node::Comment(Span::new(at, end + 3))),
                None => self.error(ErrorKind::UnclosedComment, at),
            };
        }
        match find(text, at, b">") {
            Some(end) => Ok(Node::Doctype(Span::new(at, end + 1))),
            None => self.error(ErrorKind::UnclosedTag, at),
        }
    }

    /// `{..}`, with `at` at the `{`.
    fn expression(&mut self, at: usize) -> Result<Expression> {
        let mut code = Code::default();
        let end = match self.code(at + 1, Until::Brace, &mut code.markup) {
            Ok(end) => end,
            Err(error) if error.kind == ErrorKind::UnclosedExpression => {
                return self.error(ErrorKind::UnclosedExpression, at);
            }
            Err(error) => return Err(error),
        };
        code.span = Span::new(at + 1, end);
        Ok(Expression {
            span: Span::new(at, end + 1),
            code,
        })
    }

    /// An element, with `at` at the `<` of its start tag.
    fn element(&mut self, at: usize) -> Result<Box<Element>> {
        self.enter(at)?;
        let element = self.element_at(at);
        self.depth -= 1;
        element
    }

    fn element_at(&mut self, at: usize) -> Result<Box<Element>> {
        let text = self.text;
        let name_start = at + 1;
        let mut index = name_start;
        while index < text.len()
            && (is_word(text[index]) || matches!(text[index], b'-' | b'.' | b':'))
        {
            index += 1;
        }
        let name = Span::new(name_start, index);
        let mut attributes = Vec::new();
        let is_self_closing = loop {
            index = self.skip_spaces(index);
            match self.at(index) {
                _ if index >= text.len() => return self.error(ErrorKind::UnclosedTag, at),
                b'>' => {
                    index += 1;
                    break false;
                }
                b'/' if self.at(index + 1) == b'>' => {
                    index += 2;
                    break true;
                }
                // A stray `/`, as in HTML.
                b'/' => index += 1,
                _ => {
                    let attribute = self.attribute(index)?;
                    index = attribute.span.end as usize;
                    attributes.push(attribute);
                }
            }
        };
        let name_text = name.of(text);
        let is_void = VOID_ELEMENTS.contains(&name_text);
        let mut element = Box::new(Element {
            span: Span::new(at, index),
            name,
            attributes,
            is_self_closing,
            is_void,
            content: Content::Children,
            inner: Span::new(index, index),
            children: Vec::new(),
            end_tag: None,
        });
        if is_self_closing || is_void {
            return Ok(element);
        }
        let has_is_raw = (element.attributes.iter()).any(|it| {
            it.name.of(text) == b"is:raw"
                && !matches!(it.value, Value::Shorthand(_) | Value::Spread(_))
        });
        element.content = match name_text {
            b"style" => Content::Style,
            b"script" => match self.is_code(&element) {
                true => Content::Script,
                false => Content::Data,
            },
            _ if has_is_raw => Content::Raw,
            _ => Content::Children,
        };
        let content_end = if element.content == Content::Children {
            self.open.push(name);
            self.foreign += u32::from(name_text == b"math");
            let children = self.children(index);
            self.foreign -= u32::from(name_text == b"math");
            self.open.pop();
            let (children, end) = children?;
            element.children = children;
            end
        } else {
            let end_tag = [b"</", name_text].concat();
            let Some(end) = find_ignoring_case(text, index, &end_tag) else {
                return self.error(ErrorKind::UnclosedElement, at);
            };
            end
        };
        element.inner = Span::new(index, content_end);
        element.span.end = content_end as u32;
        // The end tag, unless it is an ancestor's.
        let end_name = content_end + 2;
        let is_own = text[content_end.min(text.len())..].starts_with(b"</")
            && text[end_name..].len() >= name_text.len()
            && (text[end_name..end_name + name_text.len()] == *name_text
                || (element.content != Content::Children
                    && text[end_name..end_name + name_text.len()].eq_ignore_ascii_case(name_text)))
            && matches!(
                self.at(end_name + name_text.len()),
                b'>' | b' ' | b'\t' | b'\n' | b'\r'
            );
        if is_own {
            let Some(end) = find(text, end_name, b">") else {
                return self.error(ErrorKind::UnclosedTag, content_end);
            };
            element.end_tag = Some(Span::new(content_end, end + 1));
            element.span.end = end as u32 + 1;
        } else {
            self.errors.push(Error {
                kind: ErrorKind::UnclosedElement,
                at: at as u32,
            });
        }
        Ok(element)
    }

    /// True if Astro reads this `<script>` as JavaScript or TypeScript.
    fn is_code(&self, element: &Element) -> bool {
        match element.attribute(self.text, b"type").map(|it| &it.value) {
            None => true,
            Some(Value::Quoted(span)) => {
                let value = Span::new(span.start as usize + 1, span.end as usize - 1).of(self.text);
                SCRIPT_TYPES.contains(&value)
            }
            Some(Value::Unquoted(span)) => SCRIPT_TYPES.contains(&span.of(self.text)),
            Some(_) => false,
        }
    }

    /// An attribute, with `at` at its first character.
    fn attribute(&mut self, at: usize) -> Result<Attribute> {
        let text = self.text;
        if text[at] == b'{' {
            let dots = self.skip_spaces(at + 1);
            let is_spread = text[dots..].starts_with(b"...");
            let mut expression = self.expression(at)?;
            if is_spread {
                expression.code.span.start = dots as u32 + 3;
            }
            return Ok(Attribute {
                span: expression.span,
                name: Span::default(),
                value: match is_spread {
                    true => Value::Spread(expression),
                    false => Value::Shorthand(expression),
                },
            });
        }
        let mut index = at;
        while index < text.len()
            && !is_space(text[index])
            && !matches!(text[index], b'=' | b'>' | b'/' | b'{' | b'}' | b'<')
        {
            index += 1;
        }
        // A character that can't start a name is one all the same, so that the parser gets past it.
        if index == at {
            index += 1;
        }
        let name = Span::new(at, index);
        let equals = self.skip_spaces(index);
        if self.at(equals) != b'=' {
            return Ok(Attribute {
                span: name,
                name,
                value: Value::None,
            });
        }
        let start = self.skip_spaces(equals + 1);
        let (value, end) = match self.at(start) {
            quote @ (b'"' | b'\'') => {
                let Some(end) = find(text, start + 1, &[quote]) else {
                    return self.error(ErrorKind::UnclosedTag, start);
                };
                (Value::Quoted(Span::new(start, end + 1)), end + 1)
            }
            b'{' => {
                let expression = self.expression(start)?;
                let end = expression.span.end as usize;
                (Value::Expression(expression), end)
            }
            b'`' => {
                let mut markup = Vec::new();
                let end = self.template(start, &mut markup)?;
                (Value::Template(Span::new(start, end)), end)
            }
            _ => {
                let mut end = start;
                while end < text.len()
                    && !is_space(text[end])
                    && !matches!(text[end], b'>' | b'{' | b'}' | b'<')
                {
                    end += 1;
                }
                if end == start {
                    return Ok(Attribute {
                        span: Span::new(at, equals + 1),
                        name,
                        value: Value::None,
                    });
                }
                (Value::Unquoted(Span::new(start, end)), end)
            }
        };
        Ok(Attribute {
            span: Span::new(at, end),
            name,
            value,
        })
    }

    /// A template literal, with `at` at its first backtick. Returns the offset after the last one.
    fn template(&mut self, at: usize, markup: &mut Vec<Node>) -> Result<usize> {
        let text = self.text;
        let mut index = at + 1;
        while index < text.len() {
            match text[index] {
                b'\\' => index += 2,
                b'`' => return Ok(index + 1),
                b'$' if self.at(index + 1) == b'{' => {
                    index = self.code(index + 2, Until::Brace, markup)? + 1;
                }
                _ => index += 1,
            }
        }
        self.error(ErrorKind::UnclosedExpression, at)
    }

    /// True if the `<` at `at` starts type parameters in a `.tsx` file rather than an element: `<T,>`, `<T extends U>`,
    /// `<T = U>`, `<const T>`.
    fn is_type_parameters(&self, at: usize) -> bool {
        let text = self.text;
        let mut index = at + 1;
        while index < text.len() && is_word(text[index]) {
            index += 1;
        }
        let name = &text[at + 1..index];
        let after = self.skip_spaces(index);
        let follows =
            |word: &[u8]| text[after..].starts_with(word) && !is_word(self.at(after + word.len()));
        after > index && (name == b"const" || follows(b"extends"))
            || self.at(after) == b','
            || (self.at(after) == b'=' && self.at(after + 1) != b'>')
    }

    /// Scans code from `at`. Returns the offset of what ends it, and adds the markup in the code to `markup`.
    fn code(&mut self, at: usize, until: Until, markup: &mut Vec<Node>) -> Result<usize> {
        self.enter(at)?;
        let end = self.code_at(at, until, markup);
        self.depth -= 1;
        end
    }

    fn code_at(&mut self, mut at: usize, until: Until, markup: &mut Vec<Node>) -> Result<usize> {
        let text = self.text;
        let start = at;
        let mut before = Before::Start;
        // The brackets that are open.
        let mut brackets = 0u32;
        while at < text.len() {
            let byte = text[at];
            match byte {
                _ if is_space(byte) => {
                    at += 1;
                    continue;
                }
                b'-' if until == Until::Fence && text[at..].starts_with(b"---") => return Ok(at),
                b'/' if self.at(at + 1) == b'/' => {
                    at = find(text, at, b"\n").unwrap_or(text.len());
                    continue;
                }
                b'/' if self.at(at + 1) == b'*' => {
                    at = find(text, at + 2, b"*/").map_or(text.len(), |it| it + 2);
                    continue;
                }
                b'"' | b'\'' => {
                    at += 1;
                    while at < text.len() && text[at] != byte && text[at] != b'\n' {
                        at += if text[at] == b'\\' { 2 } else { 1 };
                    }
                    at += 1;
                    before = Before::Operand;
                    continue;
                }
                b'`' => {
                    at = self.template(at, markup)?;
                    before = Before::Operand;
                    continue;
                }
                b'/' if before != Before::Operand => {
                    if let Some(end) = self.regular_expression(at) {
                        at = end;
                        before = Before::Operand;
                        continue;
                    }
                }
                b'<' if before != Before::Operand => {
                    let next = self.at(at + 1);
                    let is_comment = text[at..].starts_with(b"<!--");
                    if (is_comment
                        || ((is_name_start(next) || next == b'>') && !self.is_type_parameters(at)))
                        && !self.operators.contains(&(at as u32))
                    {
                        let (open, errors) = (self.open.len(), self.errors.len());
                        // Inside this element, an end tag of an element around the code closes nothing.
                        let outer = (
                            std::mem::take(&mut self.open),
                            std::mem::take(&mut self.foreign),
                        );
                        let node = match is_comment {
                            true => self.comment_or_doctype(at),
                            false => self.element(at).map(Node::Element),
                        };
                        (self.open, self.foreign) = outer;
                        let error = match node {
                            // Its content went on to the end of the file.
                            Ok(Node::Element(element)) if element.is_unclosed() => Error {
                                kind: ErrorKind::UnclosedElement,
                                at: at as u32,
                            },
                            Ok(node) => {
                                at = node.span().end as usize;
                                markup.push(node);
                                before = Before::Markup;
                                continue;
                            }
                            Err(error) => error,
                        };
                        // Not an element: a comparison, or type parameters. All that says so is that the file ended
                        // before the element did.
                        self.waste += text.len() - at;
                        if error.kind == ErrorKind::NestedTooDeeply
                            || self.waste > WASTE_ALLOWANCE + WASTE_PER_BYTE * text.len()
                        {
                            return Err(error);
                        }
                        self.open.truncate(open);
                        self.errors.truncate(errors);
                        self.operators.insert(at as u32);
                    }
                }
                b'{' | b'(' | b'[' => brackets += 1,
                b'}' if brackets == 0 && until == Until::Brace => return Ok(at),
                b'}' | b')' | b']' => {
                    brackets = brackets.saturating_sub(1);
                    at += 1;
                    before = match byte {
                        b'}' => Before::Start,
                        _ => Before::Operand,
                    };
                    continue;
                }
                _ if is_word(byte) => {
                    let word = at;
                    while at < text.len() && is_word(text[at]) {
                        at += 1;
                    }
                    // A number's fraction.
                    if text[word].is_ascii_digit()
                        && self.at(at) == b'.'
                        && self.at(at + 1).is_ascii_digit()
                    {
                        at += 1;
                        while at < text.len() && is_word(text[at]) {
                            at += 1;
                        }
                    }
                    let is_property = word > start && text[word - 1] == b'.';
                    before = match !is_property && BEFORE_EXPRESSION.contains(&&text[word..at]) {
                        true => Before::Start,
                        false => Before::Operand,
                    };
                    continue;
                }
                // `a++` and `a--` end an expression, and so does `a!`.
                b'+' | b'-' if before == Before::Operand && self.at(at + 1) == byte => {
                    at += 2;
                    continue;
                }
                b'!' if before == Before::Operand && self.at(at + 1) != b'=' => {
                    at += 1;
                    continue;
                }
                _ => {}
            }
            at += 1;
            before = Before::Start;
        }
        match until {
            Until::Brace => self.error(ErrorKind::UnclosedExpression, start),
            Until::Fence => self.error(ErrorKind::UnclosedFrontmatter, start),
        }
    }

    /// A regular expression literal, with `at` at its first `/`. Returns the offset after its flags, or `None` if the
    /// line ends first: then the `/` is an operator.
    fn regular_expression(&mut self, at: usize) -> Option<usize> {
        let text = self.text;
        let mut index = at + 1;
        let mut is_in_class = false;
        // Where none was found from an earlier `/`, this reading and that one are the same from the first `[` or `]`
        // on, so only a `/` before that can end one here.
        let (from, to) = self.without_regular_expression;
        let is_known = from < at && at < to;
        while index < text.len() {
            match text[index] {
                b'\n' | b'\r' => break,
                b'\\' => index += 1,
                b'[' | b']' if is_known => return None,
                b'[' => is_in_class = true,
                b']' => is_in_class = false,
                b'/' if !is_in_class => {
                    index += 1;
                    while index < text.len() && is_word(text[index]) {
                        index += 1;
                    }
                    return Some(index);
                }
                _ => {}
            }
            index += 1;
        }
        if !is_known {
            self.without_regular_expression = (at, index.min(text.len()));
        }
        None
    }
}
