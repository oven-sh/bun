//! The syntax tree of an Astro component, for the formatter and for `bun lint`. JavaScript is stored only as spans.

#[derive(Debug, Copy, Clone, Default, PartialEq, Eq)]
pub struct Span {
    pub start: u32,
    pub end: u32,
}

impl Span {
    pub fn new(start: usize, end: usize) -> Span {
        Span {
            start: start as u32,
            end: end as u32,
        }
    }

    pub fn of(self, text: &[u8]) -> &[u8] {
        text.get(self.start as usize..self.end as usize)
            .unwrap_or_default()
    }

    pub fn is_empty(self) -> bool {
        self.start >= self.end
    }
}

/// A component.
#[derive(Debug, Default)]
pub struct Tree {
    pub frontmatter: Option<Frontmatter>,
    /// The template: everything after the frontmatter.
    pub children: Vec<Node>,
}

/// The component script between the two `---` fences.
#[derive(Debug)]
pub struct Frontmatter {
    /// From the first `-` of the opening fence to the last `-` of the closing one.
    pub span: Span,
    /// The code between the fences. Markup in it is in `code.markup`.
    pub code: Code,
}

/// JavaScript or TypeScript that can contain markup: `{items.map((item) => <li>{item}</li>)}`.
#[derive(Debug, Default)]
pub struct Code {
    /// The code, without the braces or fences around it.
    pub span: Span,
    /// The elements and comments in the code, in source order and not nested in each other. Everything between
    /// them is JavaScript.
    pub markup: Vec<Node>,
}

#[derive(Debug)]
pub enum Node {
    /// Text, as it is written: character references aren't decoded.
    Text(Span),
    /// `<!-- .. -->`
    Comment(Span),
    /// `<!doctype html>`, or another `<!..>` that isn't a comment.
    Doctype(Span),
    Element(Box<Element>),
    /// `{..}` between tags.
    Expression(Box<Expression>),
    /// An end tag that matches no open element. Astro reports it and carries on.
    StrayEndTag(Span),
}

impl Node {
    pub fn span(&self) -> Span {
        match self {
            Node::Text(span)
            | Node::Comment(span)
            | Node::Doctype(span)
            | Node::StrayEndTag(span) => *span,
            Node::Element(it) => it.span,
            Node::Expression(it) => it.span,
        }
    }
}

/// `{..}` as a child or as an attribute's value.
#[derive(Debug)]
pub struct Expression {
    /// Includes the braces.
    pub span: Span,
    pub code: Code,
}

/// How an element's content is read.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum Content {
    /// Markup.
    Children,
    /// A `<script>` that Astro reads as JavaScript or TypeScript: it has no `type`, or one that names JavaScript.
    Script,
    /// A `<script>` in another language, such as JSON.
    Data,
    /// A `<style>`.
    Style,
    /// The element has `is:raw`: its content is text.
    Raw,
}

#[derive(Debug)]
pub struct Element {
    /// From the `<` of the start tag to the `>` of the end tag, or of the start tag if there is no end tag.
    pub span: Span,
    /// Empty for a fragment, `<>`.
    pub name: Span,
    pub attributes: Vec<Attribute>,
    /// The start tag ends with `/>`.
    pub is_self_closing: bool,
    /// One of HTML's void elements, which have neither content nor an end tag.
    pub is_void: bool,
    pub content: Content,
    /// What is between the start tag and the end tag.
    pub inner: Span,
    /// Empty unless `content` is [`Content::Children`].
    pub children: Vec<Node>,
    /// `</name>`. `None` for a void or self-closing element, and for one that an ancestor's end tag closes.
    pub end_tag: Option<Span>,
}

impl Element {
    /// The end of the start tag, after its `>`.
    pub fn start_tag_end(&self) -> u32 {
        match self.end_tag.is_some() || !self.inner.is_empty() || self.is_unclosed() {
            true => self.inner.start,
            false => self.span.end,
        }
    }

    /// True if the element has content but its end tag is missing.
    pub fn is_unclosed(&self) -> bool {
        self.end_tag.is_none() && !self.is_void && !self.is_self_closing
    }

    pub fn is_fragment(&self) -> bool {
        self.name.is_empty()
    }

    /// A component or a fragment rather than an HTML element: Astro looks the name up as a variable.
    pub fn is_component(&self, text: &[u8]) -> bool {
        let name = self.name.of(text);
        name.first().is_some_and(|it| !it.is_ascii_lowercase()) || name.contains(&b'.')
    }

    /// True if Astro reads the value of this element's attribute `name`, rather than leaving it to the browser:
    /// what a component is given, including a custom element, which Astro renders as one, and what a directive or a
    /// slot is named. A browser reads `&quot;` in a value as a quote. Astro's compilers don't agree on it, so there
    /// the value only means the same if its text is the same.
    pub fn gives_value_to_astro(&self, text: &[u8], name: &[u8]) -> bool {
        let tag = self.name.of(text);
        self.is_component(text)
            || tag.contains(&b'-')
            || tag == b"slot"
            || name == b"slot"
            || name.contains(&b':')
    }

    pub fn attribute<'e>(&'e self, text: &[u8], name: &[u8]) -> Option<&'e Attribute> {
        (self.attributes.iter()).find(|it| {
            !matches!(it.value, Value::Shorthand(_) | Value::Spread(_)) && it.name.of(text) == name
        })
    }
}

#[derive(Debug)]
pub struct Attribute {
    pub span: Span,
    /// Empty for a shorthand and for a spread.
    pub name: Span,
    pub value: Value,
}

#[derive(Debug)]
pub enum Value {
    /// `<a download>`
    None,
    /// `a="b"` or `a='b'`. The span includes the quotes.
    Quoted(Span),
    /// `a=b`
    Unquoted(Span),
    /// `` a=`b ${c}` ``, which is an expression. The span includes the backticks.
    Template(Span),
    /// `a={b}`
    Expression(Expression),
    /// `{a}`, which is `a={a}`.
    Shorthand(Expression),
    /// `{...a}`. The code starts after the dots.
    Spread(Expression),
}

/// Why a component can't be parsed.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct Error {
    pub kind: ErrorKind,
    /// Byte offset in the text.
    pub at: u32,
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ErrorKind {
    UnclosedFrontmatter,
    UnclosedExpression,
    UnclosedTag,
    UnclosedElement,
    UnclosedComment,
    StrayEndTag,
    NestedTooDeeply,
}

impl ErrorKind {
    pub fn message(self) -> &'static str {
        match self {
            ErrorKind::UnclosedFrontmatter => "The component script has no closing \"---\"",
            ErrorKind::UnclosedExpression => "This expression has no closing \"}\"",
            ErrorKind::UnclosedTag => "This tag has no closing \">\"",
            ErrorKind::UnclosedElement => "This element has no end tag",
            ErrorKind::UnclosedComment => "This comment has no closing \"-->\"",
            ErrorKind::StrayEndTag => "This end tag has no element to close",
            ErrorKind::NestedTooDeeply => "This is nested too deeply",
        }
    }
}
