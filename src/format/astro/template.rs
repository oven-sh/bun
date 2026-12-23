//! Rewrites a component's template as one TSX expression for the JSX printer, the way `prettier-plugin-astro` hands
//! its tree to Prettier's. What JSX can't express is replaced by a stand-in and recorded in [`Marks`], which the
//! printer consults: comments, raw elements, scripts, style sheets, shorthand attributes.
//!
//! Two texts of the same length come out. `code` is parsed. `display` is what the printer reads names and text from:
//! it differs only where the real text isn't valid JSX, as in `@click` or a `>` in text.

use super::ast::{Attribute, Code, Element, Expression, Node, Span, Tree, Value};
use crate::options::HtmlWhitespaceSensitivity;
use std::collections::HashMap;

/// What the printer writes in place of a node of the lowered template.
#[derive(Debug)]
pub enum Mark {
    /// An element or a `{}` child that stands for this text, which is printed as it is: a comment, a doctype, or a
    /// node after `<!-- prettier-ignore -->`.
    Verbatim(Box<[u8]>),
    /// An element whose content is this text, printed as it is between the tags.
    Raw(Box<[u8]>),
    /// A `<script>` with this content, which is at this span of the component.
    Script(Box<[u8]>, ScriptParser, Span),
    /// A `<style>` with this content, already dedented.
    Style(Box<[u8]>, crate::css::Parser, Span),
    /// An attribute that's written `{name}`.
    Shorthand,
    /// An attribute whose value is a template literal without braces.
    Backtick,
    /// An attribute whose value is a string that keeps its text, where the JSX printer would write `&quot;` as a
    /// quote. See [`Element::gives_value_to_astro`].
    AsWritten,
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ScriptParser {
    Babel,
    BabelTs,
    Json,
}

/// The marks of one template, by offset in its lowered text: an element's `<`, a child's `{`, the start of an
/// attribute's name.
#[derive(Debug, Default)]
pub struct Marks {
    map: HashMap<u32, Mark>,
    /// `astroAllowShorthand`
    pub allow_shorthand: Option<bool>,
    /// The first script or style sheet with a syntax error, which means the component can't be formatted: where its
    /// content is, and the parser if it's a style sheet.
    failure: std::sync::OnceLock<(Span, Option<crate::css::Parser>)>,
}

impl Marks {
    pub fn get(&self, at: u32) -> Option<&Mark> {
        self.map.get(&at)
    }

    pub fn fail(&self, content: Span, style: Option<crate::css::Parser>) {
        let _ = self.failure.set((content, style));
    }

    pub fn failure(&self) -> Option<(Span, Option<crate::css::Parser>)> {
        self.failure.get().copied()
    }
}

pub struct Template {
    pub code: Vec<u8>,
    pub display: Vec<u8>,
    pub marks: Marks,
    /// The template has no children left, so nothing is printed for it, not even the empty line after the component
    /// script.
    pub is_empty: bool,
}

/// `xml:space` and whether text is being laid out, for an element inside `<svg>`.
#[derive(Copy, Clone)]
pub(super) struct Svg {
    is_text: bool,
    preserves: bool,
}

#[derive(Copy, Clone)]
struct Context<'e> {
    container: Option<&'e Element>,
    is_root: bool,
    svg: Option<Svg>,
    /// False inside an expression, where whitespace follows JSX's rules already.
    normalizes: bool,
}

enum Item<'t, 'e> {
    Text(std::borrow::Cow<'t, [u8]>),
    Node(&'e Node, bool),
}

#[derive(Copy, Clone)]
enum Side<'e> {
    /// The edge of the container.
    Edge,
    Text,
    Node(&'e Node),
}

struct Boundary<'e, 's> {
    prev: Side<'e>,
    next: Side<'e>,
    sides: &'s [Side<'e>],
    lone_child: bool,
}

#[derive(PartialEq, Eq)]
enum Decision {
    Keep,
    Drop,
    Space,
}

struct Lowering<'t> {
    text: &'t [u8],
    code: Vec<u8>,
    display: Vec<u8>,
    marks: HashMap<u32, Mark>,
    sensitivity: HtmlWhitespaceSensitivity,
}

/// Lowers the template of `tree`, which has no errors. `text` has no `\r\n`.
pub fn lower(
    text: &[u8],
    tree: &Tree,
    sensitivity: HtmlWhitespaceSensitivity,
    allow_shorthand: Option<bool>,
) -> Template {
    let mut lowering = Lowering {
        text,
        code: Vec::with_capacity(text.len() + 16),
        display: Vec::with_capacity(text.len() + 16),
        marks: HashMap::new(),
        sensitivity,
    };
    let context = Context {
        container: None,
        is_root: true,
        svg: None,
        normalizes: true,
    };
    // The compiler skips one line break after the closing fence.
    let mut children = &tree.children[..];
    let mut first = None;
    if let (Some(_), Some(Node::Text(span))) = (&tree.frontmatter, children.first())
        && span.of(text).starts_with(b"\n")
    {
        let rest = Span {
            start: span.start + 1,
            end: span.end,
        };
        children = &children[1..];
        if !rest.is_empty() {
            first = Some(Node::Text(rest));
        }
    }
    let mut all: Vec<&Node> = Vec::with_capacity(children.len() + 1);
    all.extend(first.as_ref());
    all.extend(children);
    let items = lowering.items(&all, context);
    let is_empty = items.is_empty();
    lowering.push(b"(<>");
    lowering.write_items(&items, context);
    lowering.push(b"</>\n)");
    Template {
        code: lowering.code,
        display: lowering.display,
        marks: Marks {
            map: lowering.marks,
            allow_shorthand,
            failure: Default::default(),
        },
        is_empty,
    }
}

fn is_space(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t' | b'\n' | b'\r' | 0x0c)
}

fn is_blank(text: &[u8]) -> bool {
    text.iter().all(|&it| is_space(it))
}

fn has_newline(text: &[u8]) -> bool {
    text.iter().any(|&it| matches!(it, b'\n' | b'\r'))
}

/// The plugin's `tagNameOf`: nothing for a fragment, `a.b` or `a:b`.
fn tag_of<'t>(element: &Element, text: &'t [u8]) -> Option<&'t [u8]> {
    let name = element.name.of(text);
    (!name.is_empty() && !name.iter().any(|it| matches!(it, b'.' | b':'))).then_some(name)
}

fn is_component_name(tag: &[u8]) -> bool {
    tag.first().is_some_and(u8::is_ascii_uppercase)
}

/// A tag that HTML defines, or a custom element.
fn html_tag_of<'t>(element: &Element, text: &'t [u8]) -> Option<&'t [u8]> {
    tag_of(element, text).filter(|tag| !is_component_name(tag))
}

fn has_attribute(element: &Element, text: &[u8], name: &[u8]) -> bool {
    element.attribute(text, name).is_some()
}

/// The value of an attribute that's a string.
fn string_value<'t>(element: &Element, text: &'t [u8], name: &[u8]) -> Option<&'t [u8]> {
    match element.attribute(text, name)?.value {
        Value::Quoted(span) => {
            let quoted = span.of(text);
            quoted.get(1..quoted.len().saturating_sub(1))
        }
        Value::Unquoted(span) => Some(span.of(text)),
        _ => None,
    }
}

fn has_set_directive(element: &Element, text: &[u8]) -> bool {
    has_attribute(element, text, b"set:html") || has_attribute(element, text, b"set:text")
}

const RAW_TEXT_ELEMENTS: &[&[u8]] = &[
    b"pre",
    b"listing",
    b"iframe",
    b"noembed",
    b"noframes",
    b"math",
    b"plaintext",
    b"script",
    b"style",
    b"textarea",
    b"title",
    b"xmp",
];

/// True if every byte of the text in `element` counts.
pub(super) fn keeps_text_of(element: &Element, text: &[u8]) -> bool {
    html_tag_of(element, text).is_some_and(|tag| RAW_TEXT_ELEMENTS.contains(&tag))
        || has_attribute(element, text, b"is:raw")
}

/// The plugin's list, which has more than HTML's.
const VOID_ELEMENTS: &[&[u8]] = &[
    b"area",
    b"base",
    b"basefont",
    b"bgsound",
    b"br",
    b"col",
    b"command",
    b"embed",
    b"frame",
    b"hr",
    b"image",
    b"img",
    b"input",
    b"isindex",
    b"keygen",
    b"link",
    b"menuitem",
    b"meta",
    b"nextid",
    b"param",
    b"source",
    b"track",
    b"wbr",
];

#[derive(Copy, Clone, PartialEq, Eq)]
enum Display {
    Inline,
    InlineBlock,
    /// `ruby`, `ruby-text`, `contents`: laid out inline.
    OtherInline,
    Block,
    /// `table-row` and the like, but not `table-cell`.
    Table,
    /// `none`, `list-item`, `table-cell`: neither inline nor broken up like a table.
    Other,
}

impl Display {
    fn is_inline(self) -> bool {
        matches!(
            self,
            Display::Inline | Display::InlineBlock | Display::OtherInline
        )
    }
}

/// The table in Prettier's HTML printer.
fn display_of_tag(tag: &[u8]) -> Display {
    match tag {
        b"area" | b"base" | b"basefont" | b"datalist" | b"head" | b"link" | b"meta"
        | b"noembed" | b"noframes" | b"rp" | b"style" | b"title" | b"li" | b"td" | b"th" => {
            Display::Other
        }
        b"param" | b"script" | b"html" | b"body" | b"address" | b"blockquote" | b"center"
        | b"dialog" | b"div" | b"figure" | b"figcaption" | b"footer" | b"form" | b"header"
        | b"hr" | b"legend" | b"listing" | b"main" | b"p" | b"plaintext" | b"pre" | b"search"
        | b"xmp" | b"article" | b"aside" | b"h1" | b"h2" | b"h3" | b"h4" | b"h5" | b"h6"
        | b"hgroup" | b"nav" | b"section" | b"dir" | b"dd" | b"dl" | b"dt" | b"menu" | b"ol"
        | b"ul" | b"fieldset" | b"details" | b"summary" | b"source" | b"track" | b"option"
        | b"optgroup" => Display::Block,
        b"slot" | b"ruby" | b"rt" => Display::OtherInline,
        b"table" | b"caption" | b"colgroup" | b"col" | b"thead" | b"tbody" | b"tfoot" | b"tr" => {
            Display::Table
        }
        b"input" | b"button" | b"marquee" | b"meter" | b"progress" | b"object" | b"video"
        | b"audio" | b"select" => Display::InlineBlock,
        _ => Display::Inline,
    }
}

/// The plugin's `displayOf`.
fn display_of(element: &Element, text: &[u8], svg: Option<Svg>) -> Display {
    let Some(tag) = html_tag_of(element, text).filter(|tag| !tag.contains(&b'-')) else {
        return Display::Inline;
    };
    match svg {
        Some(_) if tag == b"svg" => Display::InlineBlock,
        Some(svg) if svg.is_text => Display::Inline,
        Some(_) => Display::Block,
        None => display_of_tag(tag),
    }
}

/// True if whitespace next to `element`, and at the ends of its content, shows up on the page.
pub(super) fn is_inline(element: &Element, text: &[u8], svg: Option<Svg>) -> bool {
    display_of(element, text, svg).is_inline()
}

/// True if whitespace at the ends of `element`'s content doesn't show up on the page. The plugin's
/// `swallowsEdgeWhitespace`.
pub(super) fn swallows_edges(element: &Element, text: &[u8], svg: Option<Svg>) -> bool {
    let display = display_of(element, text, svg);
    display == Display::InlineBlock || !display.is_inline()
}

/// The plugin's `markSvgNamespace` for a child of an element whose own state is `parent`.
pub(super) fn svg_of(element: &Element, text: &[u8], parent: Option<Svg>) -> Option<Svg> {
    let tag = tag_of(element, text);
    let (in_text, inherited) = match (tag, parent) {
        (Some(b"svg"), _) => (false, false),
        (Some(b"foreignObject"), _) | (_, None) => return None,
        (_, Some(parent)) => (parent.is_text, parent.preserves),
    };
    let is_text = in_text || matches!(tag, Some(b"text" | b"textPath" | b"tspan"));
    let space = string_value(element, text, b"xml:space");
    Some(Svg {
        is_text,
        preserves: space == Some(b"preserve") || (inherited && space != Some(b"default")),
    })
}

/// The plugin's `printClassNames`: each line keeps its indentation, and the spaces within it collapse.
fn class_names(value: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(value.len());
    let trimmed = value.trim_ascii();
    for (index, row) in trimmed
        .split(|it| matches!(it, b'\n' | b'\r'))
        .filter(|row| !row.is_empty())
        .enumerate()
    {
        if index > 0 {
            out.push(b'\n');
        }
        let words = row.trim_ascii_start();
        out.extend_from_slice(&row[..row.len() - words.len()]);
        for (index, word) in words
            .split(|&it| is_space(it))
            .filter(|word| !word.is_empty())
            .enumerate()
        {
            if index > 0 {
                out.push(b' ');
            }
            out.extend_from_slice(word);
        }
    }
    out
}

/// The plugin's `manualDedent`: strips the indentation that every line has.
fn dedented(source: &[u8]) -> Vec<u8> {
    let mut min = usize::MAX;
    let mut indent_byte = None;
    for row in source.split(|&it| it == b'\n') {
        let Some(&first) = row.first() else {
            continue;
        };
        if !first.is_ascii_whitespace() {
            min = 0;
            break;
        }
        let indent = row.iter().take_while(|it| it.is_ascii_whitespace()).count();
        if indent < row.len() {
            indent_byte.get_or_insert(first);
            min = min.min(indent);
        }
    }
    let (Some(indent_byte), true) = (indent_byte, min > 0 && min != usize::MAX) else {
        return source.to_vec();
    };
    let mut out = Vec::with_capacity(source.len());
    for (index, row) in source.split(|&it| it == b'\n').enumerate() {
        if index > 0 {
            out.push(b'\n');
        }
        let has_indent = row.len() >= min && row[..min].iter().all(|&it| it == indent_byte);
        out.extend_from_slice(if has_indent { &row[min..] } else { row });
    }
    out
}

/// What Prettier infers from a script's `type`.
fn script_parser(element: &Element, text: &[u8]) -> Option<ScriptParser> {
    // Astro only processes a script with no attribute other than `src`, and that's TypeScript.
    let is_processed = element.attributes.iter().all(|it| {
        !matches!(it.value, Value::Shorthand(_) | Value::Spread(_)) && it.name.of(text) == b"src"
    });
    if is_processed {
        return Some(ScriptParser::BabelTs);
    }
    let Some(kind) = string_value(element, text, b"type") else {
        return Some(ScriptParser::Babel);
    };
    match kind {
        b"module" | b"text/javascript" | b"text/babel" | b"application/javascript" | b"jsx" => {
            Some(ScriptParser::Babel)
        }
        b"application/x-typescript" | b"ts" | b"tsx" => Some(ScriptParser::BabelTs),
        b"text/markdown" | b"text/html" | b"text/x-handlebars-template" => None,
        b"importmap" | b"speculationrules" => Some(ScriptParser::Json),
        _ if kind.ends_with(b"json") => Some(ScriptParser::Json),
        _ => Some(ScriptParser::BabelTs),
    }
}

impl<'t> Lowering<'t> {
    fn push(&mut self, bytes: &[u8]) {
        self.code.extend_from_slice(bytes);
        self.display.extend_from_slice(bytes);
    }

    fn copy(&mut self, start: u32, end: u32) {
        let text = self.text;
        self.push(Span { start, end }.of(text));
    }

    fn at(&self) -> u32 {
        self.code.len() as u32
    }

    fn mark(&mut self, mark: Mark) {
        self.marks.insert(self.at(), mark);
    }

    /// Text between tags. JSX has no `>` or `<` there.
    fn push_text(&mut self, text: &[u8]) {
        self.display.extend_from_slice(text);
        self.code.extend(text.iter().map(|&it| match it {
            b'>' | b'<' => b'_',
            it => it,
        }));
    }

    /// A tag's or an attribute's name. `is_valid` says which bytes JSX allows at which index.
    fn push_name(&mut self, name: &[u8], is_tag: bool) {
        self.display.extend_from_slice(name);
        let last = name.len().saturating_sub(1);
        let mut has_colon = false;
        self.code
            .extend(name.iter().enumerate().map(|(index, &it)| match it {
                b'-' if index > 0 => it,
                b'.' if is_tag && index > 0 && index < last => it,
                b':' if !has_colon && index > 0 && index < last => {
                    has_colon = true;
                    it
                }
                _ if it.is_ascii_alphabetic() || matches!(it, b'_' | b'$') || it >= 0x80 => it,
                _ if it.is_ascii_digit() && index > 0 => it,
                _ => b'_',
            }));
    }

    /// A stand-in for a child that isn't an element, which prints `text`.
    fn placeholder(&mut self, text: &[u8]) {
        self.mark(Mark::Verbatim(text.into()));
        // A spread child is neither a tag nor an expression where Prettier counts them.
        self.push(b"{...a}");
    }

    fn side_display(&self, node: &Node, container_svg: Option<Svg>) -> Display {
        let Node::Element(element) = node else {
            return Display::Inline;
        };
        self.display_of(element, svg_of(element, self.text, container_svg))
    }

    fn display_of(&self, element: &Element, svg: Option<Svg>) -> Display {
        display_of(element, self.text, svg)
    }

    fn is_extracted_style(&self, side: Side<'_>) -> bool {
        matches!(side, Side::Node(Node::Element(it))
            if tag_of(it, self.text) == Some(b"style") && !has_attribute(it, self.text, b"is:inline"))
    }

    /// The plugin's `canRenderEmpty`: a slot with no fallback renders nothing, so its container can be `:empty`.
    fn can_render_empty(&self, context: Context<'_>, children: &[&Node]) -> bool {
        let text = self.text;
        if !context
            .container
            .is_some_and(|it| html_tag_of(it, text).is_some())
        {
            return false;
        }
        let is_empty_slot = |node: &Node| matches!(node, Node::Element(it) if tag_of(it, text) == Some(b"slot") && it.children.is_empty());
        let is_content = |node: &&&Node| match node {
            Node::Text(span) => !is_blank(span.of(text)),
            Node::Comment(_) => false,
            _ => true,
        };
        children
            .iter()
            .any(|it| matches!(it, Node::Comment(_)) || is_empty_slot(it))
            && children
                .iter()
                .filter(is_content)
                .all(|it| is_empty_slot(it))
    }

    /// The plugin's `decide` for `compressHTML: 'jsx'`.
    fn decide(
        &self,
        run: &[u8],
        context: Context<'_>,
        children: &[&Node],
        boundary: Boundary<'_, '_>,
    ) -> Decision {
        use HtmlWhitespaceSensitivity::{Ignore, Strict};
        if run.is_empty() {
            return Decision::Keep;
        }
        let text = self.text;
        let container = context.container;
        let tag = container.and_then(|it| tag_of(it, text));
        if tag == Some(b"slot") && boundary.lone_child {
            return Decision::Space;
        }
        if self.sensitivity != Ignore && self.can_render_empty(context, children) {
            return Decision::Keep;
        }
        let at_edge = matches!(boundary.prev, Side::Edge) || matches!(boundary.next, Side::Edge);
        let breaks_children = || {
            let Some(tag) = container.and_then(|it| html_tag_of(it, text)) else {
                return false;
            };
            matches!(tag, b"html" | b"head" | b"ul" | b"ol" | b"select")
                || display_of_tag(tag) == Display::Table
        };
        let is_free = (context.is_root && at_edge)
            || container.is_some_and(|it| has_set_directive(it, text))
            || self.is_extracted_style(boundary.prev)
            || self.is_extracted_style(boundary.next)
            || (boundary.lone_child && tag.is_some_and(is_component_name))
            || (self.sensitivity != Strict && breaks_children());
        if is_free {
            return Decision::Drop;
        }
        let may_alter = match self.sensitivity {
            Ignore => true,
            Strict => false,
            _ => boundary.sides.iter().any(|side| match side {
                Side::Edge => container.is_some_and(|it| {
                    let display = self.display_of(it, context.svg);
                    display == Display::InlineBlock || !display.is_inline()
                }),
                Side::Text => false,
                Side::Node(node) => !self.side_display(node, context.svg).is_inline(),
            }),
        };
        if may_alter {
            return Decision::Drop;
        }
        match has_newline(run) {
            true => Decision::Keep,
            false => Decision::Space,
        }
    }

    /// The children as they are printed: which follow `<!-- prettier-ignore -->`, and, outside expressions, the
    /// plugin's `collapseRuns`.
    fn items<'e>(&self, children: &[&'e Node], context: Context<'_>) -> Vec<Item<'t, 'e>> {
        let text = self.text;
        let mut ignored = vec![false; children.len()];
        for (index, child) in children.iter().enumerate() {
            let is_ignore = |value: Option<&[u8]>| {
                value.is_some_and(|it| it.trim_ascii() == b"prettier-ignore")
            };
            let target = match child {
                Node::Comment(span) => {
                    let comment = span.of(text);
                    is_ignore(comment.get(4..comment.len().saturating_sub(3)))
                        .then(|| {
                            (index + 1..children.len())
                                .find(|&at| !matches!(children[at], Node::Text(_)))
                        })
                        .flatten()
                }
                // `{/* prettier-ignore */}`, which Prettier applies to an element that follows on another line.
                Node::Expression(expression) if expression.code.markup.is_empty() => {
                    let code = expression.code.span.of(text).trim_ascii();
                    let is_comment = code.starts_with(b"/*") && code.ends_with(b"*/");
                    let value = code.get(2..code.len().saturating_sub(2));
                    let is_one = value.is_some_and(|it| !it.windows(2).any(|pair| pair == b"*/"));
                    let after_line_break = |at: usize| match children.get(at) {
                        Some(Node::Text(span)) => {
                            let run = span.of(text);
                            (is_blank(run) && run.contains(&b'\n')).then_some(at + 1)
                        }
                        _ => Some(at),
                    };
                    (is_comment && is_one && is_ignore(value))
                        .then(|| after_line_break(index + 1))
                        .flatten()
                        .filter(|&at| matches!(children.get(at), Some(Node::Element(_))))
                }
                _ => None,
            };
            if let Some(target) = target {
                ignored[target] = true;
            }
        }
        let side = |index: Option<usize>| match index.and_then(|at| children.get(at)) {
            None => Side::Edge,
            Some(Node::Text(_)) => Side::Text,
            Some(node) => Side::Node(node),
        };
        let resolve = |run: &'t [u8], decision: Decision| -> &'t [u8] {
            match decision {
                Decision::Drop if has_newline(run) => run,
                Decision::Drop => b"",
                Decision::Space => b" ",
                Decision::Keep => run,
            }
        };
        let mut items = Vec::with_capacity(children.len());
        for (index, child) in children.iter().enumerate() {
            let Node::Text(span) = child else {
                items.push(Item::Node(child, ignored[index]));
                continue;
            };
            let raw = span.of(text);
            if !context.normalizes {
                items.push(Item::Text(raw.into()));
                continue;
            }
            let (prev, next) = (side(index.checked_sub(1)), side(Some(index + 1)));
            if is_blank(raw) {
                let boundary = Boundary {
                    prev,
                    next,
                    sides: &[prev, next],
                    lone_child: children.len() == 1,
                };
                let kept = resolve(raw, self.decide(raw, context, children, boundary));
                if !kept.is_empty() {
                    items.push(Item::Text(kept.into()));
                }
                continue;
            }
            let lead = raw.len() - raw.trim_ascii_start().len();
            let trail = raw.len() - raw.trim_ascii_end().len();
            let (lead, body, trail) = (
                &raw[..lead],
                &raw[lead..raw.len() - trail],
                &raw[raw.len() - trail..],
            );
            let before = Boundary {
                prev,
                next: Side::Text,
                sides: &[prev],
                lone_child: false,
            };
            let after = Boundary {
                prev: Side::Text,
                next,
                sides: &[next],
                lone_child: false,
            };
            let lead = resolve(lead, self.decide(lead, context, children, before));
            let trail = resolve(trail, self.decide(trail, context, children, after));
            if lead.len() + body.len() + trail.len() == raw.len() {
                items.push(Item::Text(raw.into()));
            } else {
                items.push(Item::Text([lead, body, trail].concat().into()));
            }
        }
        items
    }

    fn write_items(&mut self, items: &[Item<'_, '_>], context: Context<'_>) {
        let text = self.text;
        for item in items {
            let (node, is_ignored) = match item {
                Item::Text(text) => {
                    self.push_text(text);
                    continue;
                }
                Item::Node(node, is_ignored) => (*node, *is_ignored),
            };
            match node {
                Node::Text(span) => self.push_text(span.of(text)),
                Node::Comment(span) | Node::StrayEndTag(span) => self.placeholder(span.of(text)),
                Node::Doctype(span) => {
                    // `<!DOCTYPE html>`
                    let source = span.of(text);
                    let value = source.get(2..source.len().saturating_sub(1)).unwrap_or(b"");
                    let value = match value.get(..7) {
                        Some(word) if word.eq_ignore_ascii_case(b"doctype") => &value[7..],
                        _ => value,
                    }
                    .trim_ascii();
                    let name_len = value
                        .iter()
                        .take_while(|it| !it.is_ascii_whitespace())
                        .count();
                    let mut printed = b"<!doctype ".to_vec();
                    printed.extend(value[..name_len].iter().map(u8::to_ascii_lowercase));
                    printed.extend_from_slice(&value[name_len..]);
                    printed.push(b'>');
                    self.placeholder(&printed);
                }
                Node::Element(element) if is_ignored => {
                    self.mark(Mark::Verbatim(element.span.of(text).into()));
                    // Whether it has an end tag decides how the text next to it breaks.
                    self.push(match element.end_tag {
                        Some(_) => b"<a></a>",
                        None => b"<a />",
                    });
                }
                Node::Element(element) => {
                    let svg = svg_of(element, text, context.svg);
                    self.element(element, svg, context.normalizes);
                }
                Node::Expression(expression) if is_ignored => {
                    self.mark(Mark::Verbatim(expression.span.of(text).into()));
                    self.push(b"{a}");
                }
                Node::Expression(expression) => self.expression(expression),
            }
        }
    }

    fn expression(&mut self, expression: &Expression) {
        self.push(b"{");
        self.code_of(&expression.code);
        self.push(b"}");
    }

    /// JavaScript with markup in it.
    fn code_of(&mut self, code: &Code) {
        let text = self.text;
        let mut at = code.span.start;
        let mut rest = &code.markup[..];
        let context = Context {
            container: None,
            is_root: false,
            svg: None,
            normalizes: false,
        };
        while let Some(first) = rest.first() {
            // Elements with nothing but whitespace between them are one expression, which the compiler wraps in a
            // fragment.
            let mut len = 1;
            while let Some(next) = rest.get(len) {
                let (start, end) = (rest[len - 1].span().end, next.span().start);
                if !is_blank(Span { start, end }.of(text)) {
                    break;
                }
                len += 1;
            }
            let (group, after) = rest.split_at(len);
            let (start, end) = (first.span().start, group[len - 1].span().end);
            self.copy(at, start);
            match group {
                [Node::Element(element)] => {
                    self.element(element, svg_of(element, text, None), false)
                }
                // A comment where JavaScript is expected is an error in the plugin too.
                [_] => self.copy(start, end),
                _ => {
                    self.push(b"<>");
                    let mut nodes = Vec::with_capacity(group.len() * 2);
                    let mut gaps = Vec::with_capacity(group.len());
                    for pair in group.windows(2) {
                        let (start, end) = (pair[0].span().end, pair[1].span().start);
                        gaps.push(Node::Text(Span { start, end }));
                    }
                    for (index, node) in group.iter().enumerate() {
                        nodes.push(node);
                        if let Some(gap) = gaps.get(index).filter(|it| !it.span().is_empty()) {
                            nodes.push(gap);
                        }
                    }
                    let items = self.items(&nodes, context);
                    self.write_items(&items, context);
                    self.push(b"</>");
                }
            }
            (at, rest) = (end, after);
        }
        self.copy(at, code.span.end);
    }

    fn element(&mut self, element: &Element, svg: Option<Svg>, normalizes: bool) {
        let text = self.text;
        let start = self.at();
        let name = element.name.of(text);
        self.push(b"<");
        self.push_name(name, true);
        let mut end_of_last = None;
        for attribute in &element.attributes {
            // The JSX printer keeps an empty line between two attributes.
            let between = end_of_last
                .and_then(|end: u32| text.get(end as usize..attribute.span.start as usize))
                .unwrap_or(b"");
            let has_empty_line = between.iter().filter(|it| **it == b'\n').count() > 1
                && between.iter().all(|it| it.is_ascii_whitespace());
            self.push(match has_empty_line {
                true => b"\n\n",
                false => b" ",
            });
            let name = attribute.name.of(text);
            self.attribute(attribute, element.gives_value_to_astro(text, name));
            end_of_last = Some(attribute.span.end);
        }
        if element.end_tag.is_none() {
            self.push(match element.is_fragment() {
                true => b"></>",
                false => b" />",
            });
            return;
        }
        let tag = tag_of(element, text);
        let html_tag = html_tag_of(element, text);
        let inner = element.inner.of(text);
        let mut mark = None;
        let mut is_closed_here = false;
        match html_tag {
            Some(b"script") if is_blank(inner) => is_closed_here = true,
            Some(b"script") => {
                mark = Some(match script_parser(element, text) {
                    Some(parser) => Mark::Script(inner.into(), parser, element.inner),
                    None => Mark::Raw(inner.into()),
                });
            }
            Some(b"style") if is_blank(inner) => is_closed_here = true,
            Some(b"style") => {
                let lang = string_value(element, text, b"lang").map(<[u8]>::to_ascii_lowercase);
                let parser = match lang.as_deref() {
                    None | Some(b"css") => Some(crate::css::Parser::Css),
                    Some(b"scss") => Some(crate::css::Parser::Scss),
                    Some(b"less") => Some(crate::css::Parser::Less),
                    Some(_) => None,
                };
                mark = Some(match parser {
                    Some(parser) => Mark::Style(dedented(inner).into(), parser, element.inner),
                    None => Mark::Raw(inner.into()),
                });
            }
            _ => {
                let is_raw = html_tag.is_some_and(|tag| RAW_TEXT_ELEMENTS.contains(&tag))
                    || has_attribute(element, text, b"is:raw")
                    || svg.is_some_and(|it| it.is_text && it.preserves);
                if is_raw {
                    mark = Some(Mark::Raw(inner.into()));
                }
            }
        }
        if let Some(mark) = mark {
            self.marks.insert(start, mark);
            is_closed_here = true;
        }
        if is_closed_here {
            self.push(b"></");
            self.push_name(name, true);
            self.push(b">");
            return;
        }
        let context = Context {
            container: Some(element),
            is_root: false,
            svg,
            normalizes,
        };
        let children: Vec<&Node> = element.children.iter().collect();
        let items = self.items(&children, context);
        // The plugin's `normalizeTagPairs`.
        let is_self_closable = tag.is_some_and(|tag| {
            is_component_name(tag)
                || VOID_ELEMENTS.contains(&tag)
                || tag == b"slot"
                || has_set_directive(element, text)
        });
        let prints_nothing = |item: &Item<'_, '_>| match item {
            Item::Text(text) => is_blank(text) && has_newline(text),
            Item::Node(..) => false,
        };
        if is_self_closable && items.iter().all(prints_nothing) {
            self.push(b" />");
            return;
        }
        self.push(b">");
        self.write_items(&items, context);
        self.push(b"</");
        self.push_name(name, true);
        self.push(b">");
    }

    fn attribute(&mut self, attribute: &Attribute, is_for_astro: bool) {
        let text = self.text;
        let name = attribute.name.of(text);
        let has_entity = |value: &[u8]| {
            let has = |entity: &[u8]| value.windows(entity.len()).any(|it| it == entity);
            has(b"&quot;") || has(b"&apos;")
        };
        match &attribute.value {
            Value::None => self.push_name(name, false),
            Value::Quoted(value) => {
                let quoted = value.of(text);
                let inside = quoted.get(1..quoted.len().saturating_sub(1)).unwrap_or(b"");
                if is_for_astro && has_entity(inside) {
                    self.mark(Mark::AsWritten);
                }
                self.push_name(name, false);
                self.push(b"=");
                match name == b"class" {
                    true => {
                        let classes = class_names(inside);
                        match classes == inside {
                            true => self.push(quoted),
                            // The same quote, which the value doesn't have in it.
                            false => {
                                self.push(&quoted[..1]);
                                self.push(&classes);
                                self.push(&quoted[..1]);
                            }
                        }
                    }
                    false => self.push(quoted),
                }
            }
            Value::Unquoted(value) => {
                let value = value.of(text);
                let has_double = value.contains(&b'"');
                if is_for_astro && has_entity(value) {
                    self.mark(Mark::AsWritten);
                }
                self.push_name(name, false);
                self.push(b"=");
                match is_for_astro && has_double && !value.contains(&b'\'') {
                    true => {
                        self.push(b"'");
                        self.push(value);
                        self.push(b"'");
                    }
                    false => self.quoted(value),
                }
            }
            Value::Template(value) => {
                self.mark(Mark::Backtick);
                self.push_name(name, false);
                self.push(b"={");
                self.copy(value.start, value.end);
                self.push(b"}");
            }
            Value::Expression(expression) => {
                self.push_name(name, false);
                self.push(b"=");
                self.expression(expression);
            }
            Value::Shorthand(expression) => {
                self.mark(Mark::Shorthand);
                let name = expression.code.span.of(text).trim_ascii();
                let is_name = !name.is_empty()
                    && !name[0].is_ascii_digit()
                    && (name.iter())
                        .all(|it| it.is_ascii_alphanumeric() || matches!(it, b'_' | b'$'));
                self.push(if is_name { name } else { b"__astro" });
                self.push(b"=");
                self.expression(expression);
            }
            Value::Spread(expression) => {
                self.push(b"{...");
                self.code_of(&expression.code);
                self.push(b"}");
            }
        }
    }

    /// `"value"`, the way the plugin quotes a value that had no quotes.
    fn quoted(&mut self, value: &[u8]) {
        self.push(b"\"");
        for &byte in value {
            match byte {
                b'"' => self.push(b"&quot;"),
                _ => self.push(&[byte]),
            }
        }
        self.push(b"\"");
    }
}
