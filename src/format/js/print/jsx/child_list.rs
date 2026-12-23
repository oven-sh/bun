//! An element's children: Prettier's `printJsxChildren`, plus what `printJsxElementInternal` does with the result.

use super::FormatJsxChild;
use crate::cursor::with_jsx_children_marks;
use crate::ir::element::{Group as GroupTag, GroupMode};
use crate::js::utils::jsx::{
    JsxRawSpace, JsxSpace, has_line_break, is_jsx_whitespace, is_meaningful_jsx_text,
    is_whitespace_jsx_expression,
};
use crate::js::utils::suppressed::FormatSuppressedNode;
use crate::prelude::*;
use crate::write;
use smallvec::SmallVec;

/// The separators that can appear between two children.
#[derive(Copy, Clone, Eq, PartialEq, Debug)]
pub(crate) enum Separator {
    /// A space. At the end of a line it has to be printed as `{" "}`.
    JsxWhitespace,
    Line,
    SoftLine,
    HardLine,
}

impl<'a> Format<'a> for Separator {
    fn fmt(&self, f: &mut Formatter<'a>) {
        match self {
            Separator::JsxWhitespace => JsxSpace.fmt(f),
            Separator::Line => soft_line_break_or_space().fmt(f),
            Separator::SoftLine => soft_line_break().fmt(f),
            Separator::HardLine => hard_line_break().fmt(f),
        }
    }
}

#[derive(Copy, Clone)]
pub(crate) enum Item<'a, N> {
    /// One word of a text.
    Word(&'a [u8]),
    /// An element, or something in braces.
    Node(N),
}

/// A child that isn't text.
pub(crate) trait ChildNode: Copy {
    /// An element or a fragment.
    fn is_tag(self) -> bool;
    /// `<a />`
    fn is_self_closing_element(self) -> bool;
    /// `{e}`
    fn is_expression_container(self) -> bool;
}

impl ChildNode for Expr<'_> {
    fn is_tag(self) -> bool {
        self.jsx_container_span().is_none()
    }

    fn is_self_closing_element(self) -> bool {
        self.is_tag() && matches!(self.kind(), ExprKind::Jsx(jsx) if jsx.is_self_closing())
    }

    fn is_expression_container(self) -> bool {
        !self.is_tag() && !matches!(self.kind(), ExprKind::Spread(_))
    }
}

/// An entry of Prettier's `children`. Contents and separators alternate, as in a fill.
#[derive(Copy, Clone, Eq, PartialEq, Debug)]
pub(crate) enum Part {
    /// `items[start..end]`. An empty range is Prettier's `""`.
    Content {
        start: u32,
        end: u32,
    },
    Separator(Separator),
}

impl Part {
    pub(crate) fn is_empty_content(self) -> bool {
        matches!(self, Part::Content { start, end } if start == end)
    }

    /// Prettier's `isEmptyStringOrAnyLine`.
    fn is_empty_content_or_any_line(self, is_mdx_block: bool) -> bool {
        match self {
            Part::Content { start, end } => start == end,
            Part::Separator(separator) => is_mdx_block || separator != Separator::JsxWhitespace,
        }
    }
}

/// A child as ESTree has it, after `{" "}` has been turned into text.
#[derive(Copy, Clone)]
pub(crate) enum Child<'a, N> {
    Text(&'a [u8]),
    Node(N),
}

impl<N: ChildNode> Child<'_, N> {
    fn is_self_closing_element(self) -> bool {
        matches!(self, Child::Node(node) if node.is_self_closing_element())
    }
}

/// Returns `word`'s character if it has exactly one.
fn single_character(word: &[u8]) -> Option<char> {
    let mut chars = bstr::ByteSlice::chars(word);
    chars.next().filter(|_| chars.next().is_none())
}

/// oxfmt's version of [`Children::push_separator_with_whitespace`] before `text`, which starts with a word. A single
/// letter followed by more words starts a sentence, like `A dog`, and stays on its line. The node after the text only
/// matters if the text is that one word.
fn is_joined_to_previous_child(text: &[u8], is_before_self_closing_element: bool) -> bool {
    let (word, after_word) = split_first_word(text);
    let (whitespace, rest) = split_leading_whitespace(after_word);
    single_character(word).is_some_and(|c| match rest.is_empty() {
        true => {
            !(is_before_self_closing_element
                && (whitespace.is_empty() || has_line_break(whitespace)))
        }
        false => !c.is_alphabetic(),
    })
}

fn split_leading_whitespace(text: &[u8]) -> (&[u8], &[u8]) {
    text.split_at(text.iter().take_while(|b| is_jsx_whitespace(**b)).count())
}

fn split_first_word(text: &[u8]) -> (&[u8], &[u8]) {
    text.split_at(text.iter().take_while(|b| !is_jsx_whitespace(**b)).count())
}

#[derive(Copy, Clone, Default)]
pub(crate) struct ChildrenMeta {
    /// Has an element or a fragment.
    pub(crate) contains_tag: bool,
    /// Has more than one `{e}`.
    pub(crate) contains_multiple_expressions: bool,
    /// Has `{" "}`, or text that isn't just whitespace with a line break.
    pub(crate) contains_text: bool,
}

/// Prettier's `printJsxChildren`, before anything is formatted.
pub(crate) struct Children<'a, N> {
    items: SmallVec<[Item<'a, N>; 16]>,
    pub(crate) parts: SmallVec<[Part; 32]>,
    /// `<fbt>`: Facebook's translation tag, which preserves whitespace.
    is_facebook_translation_tag: bool,
    /// See [`MdxBlock::Jsx`]. Prettier then uses `line` for the whitespace, the same as between two words.
    /// Here both are [`Separator::JsxWhitespace`], which is printed as a line.
    is_mdx_block: bool,
    flavor: Flavor,
    pub(crate) meta: ChildrenMeta,
}

impl<'a, N: ChildNode> Children<'a, N> {
    fn push(&mut self, item: Item<'a, N>) {
        self.items.push(item);
        if let Some(Part::Content { end, .. }) = self.parts.last_mut() {
            *end = self.items.len() as u32;
        }
    }

    fn push_line(&mut self, separator: Separator) {
        let at = self.items.len() as u32;
        let separator = match separator {
            Separator::Line if self.is_mdx_block => Separator::JsxWhitespace,
            _ => separator,
        };
        self.parts.push(Part::Separator(separator));
        self.parts.push(Part::Content { start: at, end: at });
    }

    /// Prettier checks `word.length === 1`, which counts UTF-16 units. oxfmt also counts an emoji as one character.
    fn is_single_character(&self, word: &[u8]) -> bool {
        single_character(word).is_some_and(|c| self.flavor == Flavor::Oxfmt || c.len_utf16() == 1)
    }

    /// Prettier's `separatorNoWhitespace`. `word` is the word next to the separator.
    fn push_separator_no_whitespace(&mut self, word: &[u8], is_next_to_self_closing_element: bool) {
        if self.is_facebook_translation_tag {
            return;
        }
        self.push_line(
            match is_next_to_self_closing_element && !self.is_single_character(word) {
                true => Separator::HardLine,
                false => Separator::SoftLine,
            },
        );
    }

    /// Prettier's `separatorWithWhitespace`. `word` is the word next to the separator.
    fn push_separator_with_whitespace(
        &mut self,
        word: &[u8],
        is_next_to_self_closing_element: bool,
    ) {
        let is_soft = !self.is_facebook_translation_tag
            && self.is_single_character(word)
            && !is_next_to_self_closing_element;
        self.push_line(if is_soft {
            Separator::SoftLine
        } else {
            Separator::HardLine
        });
    }

    fn push_text(&mut self, text: &'a [u8], next: Option<Child<'a, N>>) {
        if !is_meaningful_jsx_text(text) {
            // Keep at most one empty line between two children.
            if bun_core::strings::split_crlf_lines(text).count() > 2 {
                self.push_line(Separator::HardLine);
            }
            return;
        }
        self.meta.contains_text = true;
        let is_before_self_closing_element = next.is_some_and(Child::is_self_closing_element);

        let (leading_whitespace, mut rest) = split_leading_whitespace(text);
        if !leading_whitespace.is_empty() {
            match has_line_break(leading_whitespace) {
                true if self.flavor == Flavor::Oxfmt && !self.is_facebook_translation_tag => self
                    .push_line(
                        match is_joined_to_previous_child(rest, is_before_self_closing_element) {
                            true => Separator::SoftLine,
                            false => Separator::HardLine,
                        },
                    ),
                true => self.push_separator_with_whitespace(
                    split_first_word(rest).0,
                    is_before_self_closing_element,
                ),
                false => self.push_line(Separator::JsxWhitespace),
            }
        }

        while !rest.is_empty() {
            let (word, after_word) = split_first_word(rest);
            let (whitespace, after_whitespace) = split_leading_whitespace(after_word);
            self.push(Item::Word(word));
            rest = after_whitespace;
            if !rest.is_empty() {
                self.push_line(Separator::Line);
            } else if whitespace.is_empty() {
                self.push_separator_no_whitespace(word, is_before_self_closing_element);
            } else if has_line_break(whitespace) {
                self.push_separator_with_whitespace(word, is_before_self_closing_element);
            } else {
                self.push_line(Separator::JsxWhitespace);
            }
        }
    }

    fn push_node(&mut self, node: N, next: Option<Child<'a, N>>) {
        if node.is_tag() {
            self.meta.contains_tag = true;
        }
        self.push(Item::Node(node));
        match next {
            Some(Child::Text(text)) if is_meaningful_jsx_text(text) => {
                let first_word = split_first_word(split_leading_whitespace(text).1).0;
                self.push_separator_no_whitespace(first_word, node.is_self_closing_element());
            }
            _ => self.push_line(Separator::HardLine),
        }
    }

    pub(crate) fn new(
        iter: impl Iterator<Item = Child<'a, N>>,
        is_facebook_translation_tag: bool,
        is_mdx_block: bool,
        flavor: Flavor,
    ) -> Self {
        let mut children = Children {
            is_mdx_block,
            flavor,
            items: SmallVec::new(),
            parts: SmallVec::new(),
            is_facebook_translation_tag,
            meta: ChildrenMeta::default(),
        };
        children.parts.push(Part::Content { start: 0, end: 0 });

        let mut expression_count = 0;
        let mut iter = iter.peekable();
        while let Some(child) = iter.next() {
            let next = iter.peek().copied();
            match child {
                Child::Text(text) => children.push_text(text, next),
                Child::Node(node) => {
                    expression_count += usize::from(node.is_expression_container());
                    children.push_node(node, next);
                }
            }
        }
        children.meta.contains_multiple_expressions = expression_count > 1;
        children.parts =
            without_redundant_separators(&children.parts, children.meta, children.is_mdx_block);
        children
    }

    pub(crate) fn items_of(&self, part: Part) -> &[Item<'a, N>] {
        match part {
            Part::Content { start, end } => self
                .items
                .get(start as usize..end as usize)
                .unwrap_or_default(),
            Part::Separator(_) => &[],
        }
    }
}

/// Merges consecutive separators with nothing between them into one, and removes leading and trailing ones.
///
/// Prettier walks from the end to the start and splices. Here the kept parts go on a stack, whose top is the part
/// after the current one.
fn without_redundant_separators(
    parts: &[Part],
    meta: ChildrenMeta,
    is_mdx_block: bool,
) -> SmallVec<[Part; 32]> {
    use Separator::{HardLine, JsxWhitespace, SoftLine};
    let contains_text = meta.contains_text;
    let mut kept: SmallVec<[Part; 32]> = SmallVec::with_capacity(parts.len());

    for &part in parts.iter().rev() {
        let (next, after_next) = match kept[..] {
            [.., after_next, next] => (Some(next), Some(after_next)),
            [next] => (Some(next), None),
            [] => (None, None),
        };
        let (Part::Separator(separator), Some(next), Some(Part::Separator(after_next))) =
            (part, next, after_next)
        else {
            kept.push(part);
            continue;
        };
        if !next.is_empty_content() {
            kept.push(part);
            continue;
        }
        match (separator, after_next) {
            (HardLine, HardLine) if !contains_text => kept.push(part),
            (HardLine, HardLine)
            | (SoftLine | HardLine, JsxWhitespace)
            | (JsxWhitespace, JsxWhitespace)
            | (SoftLine, HardLine)
            | (HardLine, SoftLine) => {
                kept.pop();
            }
            (JsxWhitespace, SoftLine | HardLine) => {
                kept.pop();
                kept.pop();
                kept.push(part);
            }
            _ => kept.push(part),
        }
    }
    kept.reverse();

    let mut parts = &kept[..];
    while let [rest @ .., last] = parts
        && last.is_empty_content_or_any_line(is_mdx_block)
    {
        parts = rest;
    }
    while let [first, second, rest @ ..] = parts
        && first.is_empty_content_or_any_line(is_mdx_block)
        && second.is_empty_content_or_any_line(is_mdx_block)
    {
        parts = rest;
    }
    SmallVec::from_slice(parts)
}

/// `{/* prettier-ignore */}`. `empty_expression` is the content of the braces.
fn has_ignore_comment<'a>(empty_expression: Expr<'a>, f: &Formatter<'a>) -> bool {
    let comments = f.comments();
    (comments
        .of_node(AstNodes::JSXEmptyExpression(empty_expression))
        .dangling
        .iter())
    .any(|comment| comments.is_suppression_comment(comment))
}

/// ```jsx
/// {/* prettier-ignore */}
///
/// <b   c />
/// ```
///
/// Prettier copies the element. oxfmt formats it.
fn empty_line_ends_ignore_comment(f: &Formatter<'_>) -> bool {
    f.options().flavor.is_oxfmt()
}

/// Formats `jsx`'s children. `forced_break` means they're already known to go on their own lines.
pub(super) fn format_children<'a>(
    jsx: Jsx<'a>,
    forced_break: bool,
    is_mdx_block: bool,
    is_astro_root: bool,
    f: &mut Formatter<'a>,
) -> FormatChildrenResult<'a> {
    let (comments, source) = (f.comments(), f.source_text());
    // The text of an Astro template can have characters that JSX doesn't allow.
    let is_astro = f.options().astro_template.is_some();
    let children = Children::new(
        jsx.children_with_whitespace().map(|child| match child {
            JsxChild::Whitespace(span) => Child::Text(source.text_for(&span)),
            JsxChild::Expr(e) if e.is_jsx_text() && is_astro => {
                Child::Text(source.text_for(&e.span()))
            }
            JsxChild::Expr(e) if e.is_jsx_text() => Child::Text(e.text()),
            JsxChild::Expr(e) if is_whitespace_jsx_expression(e, comments) => Child::Text(b" "),
            JsxChild::Expr(e) => Child::Node(e),
        }),
        jsx.tag().is_some_and(|tag| tag.text() == b"fbt"),
        is_mdx_block,
        f.options().flavor,
    );
    let meta = children.meta;
    let mut forced_break = forced_break || meta.contains_tag || meta.contains_multiple_expressions;

    if let [part] = children.parts[..]
        && let [item] = *children.items_of(part)
        && !is_mdx_block
        && !is_astro_root
    {
        return FormatChildrenResult::SingleChild(FormatSingleChild {
            item,
            forced_break,
            element: jsx.opening_span().start,
        });
    }

    let mut flat = FlatBuilder {
        result: f.take_vec(),
        disabled: forced_break,
    };
    let layout = match meta.contains_text {
        true => MultilineLayout::Fill,
        false => MultilineLayout::OnePerLine,
    };
    let mut multiline = MultilineBuilder::new(layout, f);
    // True if the last child that isn't whitespace with a line break is `{/* prettier-ignore */}`.
    let mut is_after_ignore_comment = false;

    let parts = &children.parts[..];
    for (index, &part) in parts.iter().enumerate() {
        let separator = match part {
            Part::Separator(separator) => separator,
            Part::Content { .. } => {
                for item in children.items_of(part) {
                    let node = match *item {
                        Item::Word(word) => {
                            is_after_ignore_comment = false;
                            let word = text_without_whitespace(word);
                            flat.write(&word, f);
                            multiline.write_content(&word, f);
                            continue;
                        }
                        Item::Node(node) => FormatJsxChild(node),
                    };
                    // Prettier applies it to an element or a fragment only. oxfmt also applies it to `{e}`.
                    // In an Astro template the element is already marked to be copied from the component.
                    let is_suppressed = is_after_ignore_comment
                        && !is_astro
                        && (matches!(node.0.kind(), ExprKind::Jsx(_))
                            || children.flavor == Flavor::Oxfmt);
                    is_after_ignore_comment =
                        matches!(node.0.kind(), ExprKind::Missing) && has_ignore_comment(node.0, f);
                    let format_node = format_with(|f| match is_suppressed {
                        true => FormatSuppressedNode(node.span()).fmt(f),
                        false => node.fmt(f),
                    });

                    if forced_break {
                        multiline.write_content(&format_node, f);
                    } else if let Some(element) = f.intern(&format_node) {
                        forced_break = element.will_break(f);
                        let element = format_with(|f| f.write_element(element));
                        flat.disabled = forced_break;
                        flat.write(&element, f);
                        multiline.write_content(&element, f);
                    }
                }
                continue;
            }
        };

        flat.write(&separator, f);
        let previous = |n: usize| index.checked_sub(n).and_then(|at| parts.get(at)).copied();
        let is_after_line_break = previous(1).is_some_and(Part::is_empty_content)
            && previous(2) == Some(Part::Separator(Separator::HardLine));
        if separator == Separator::JsxWhitespace {
            is_after_ignore_comment = false;
            if index == 1 && previous(1).is_some_and(Part::is_empty_content) {
                match parts.len() {
                    // The whitespace is the only child.
                    2 => multiline.write_content(&JsxRawSpace, f),
                    _ => multiline.write_separator(
                        &format_with(|f| write!(f, [JsxRawSpace, hard_line_break()])),
                        f,
                    ),
                }
                continue;
            }
            let is_last = index + 1 == parts.len();
            if is_last || is_after_line_break {
                multiline.write_content(&JsxRawSpace, f);
                continue;
            }
        }
        if separator == Separator::HardLine {
            forced_break = true;
            flat.disabled = true;
        }
        match separator == Separator::HardLine && is_after_line_break {
            // The printer collapses two line breaks in a row into one, so print an empty line.
            true => {
                is_after_ignore_comment &= !empty_line_ends_ignore_comment(f);
                multiline.write_separator(&empty_line(), f);
            }
            false if is_mdx_block && separator == Separator::JsxWhitespace => {
                multiline.write_separator(&Separator::Line, f)
            }
            false => multiline.write_separator(&separator, f),
        }
    }

    let flat_children = flat.finish(f);
    let expanded_children = multiline.finish(jsx.opening_span().start, f);
    match forced_break {
        true => FormatChildrenResult::ForceMultiline(expanded_children),
        false => FormatChildrenResult::BestFitting {
            flat_children,
            expanded_children,
        },
    }
}

pub(super) enum FormatChildrenResult<'a> {
    /// The children go on their own lines.
    ForceMultiline(FormatMultilineChildren),
    /// The children go on the tags' line if that fits.
    BestFitting {
        flat_children: FormatFlatChildren,
        expanded_children: FormatMultilineChildren,
    },
    /// Exactly one child and nothing else. It isn't formatted yet.
    SingleChild(FormatSingleChild<'a>),
}

/// How children that are on their own lines are laid out.
#[derive(Clone, Copy, PartialEq, Eq)]
enum MultilineLayout {
    /// Without text, each child is on its own line.
    OnePerLine,
    /// With text, each line gets as many children as fit.
    Fill,
}

/// The children's layout when they're on their own lines: Prettier's `multilineChildren`.
struct MultilineBuilder {
    layout: MultilineLayout,
    result: Vec<FormatElement>,
}

impl MultilineBuilder {
    fn new(layout: MultilineLayout, f: &mut Formatter<'_>) -> Self {
        let mut result = f.take_vec();
        if layout == MultilineLayout::Fill {
            result.push(FormatElement::Tag(Tag::StartEntry));
        }
        Self { layout, result }
    }

    /// Appends to the content after the last separator.
    fn write_content<'a>(&mut self, content: &dyn Format<'a>, f: &mut Formatter<'a>) {
        f.write_into(&mut self.result, content);
    }

    fn write_separator<'a>(&mut self, separator: &dyn Format<'a>, f: &mut Formatter<'a>) {
        if self.layout == MultilineLayout::Fill {
            self.result.extend([
                FormatElement::Tag(Tag::EndEntry),
                FormatElement::Tag(Tag::StartEntry),
            ]);
        }
        f.write_into(&mut self.result, separator);
        if self.layout == MultilineLayout::Fill {
            self.result.extend([
                FormatElement::Tag(Tag::EndEntry),
                FormatElement::Tag(Tag::StartEntry),
            ]);
        }
    }

    fn finish(mut self, element: u32, f: &mut Formatter<'_>) -> FormatMultilineChildren {
        if self.layout == MultilineLayout::Fill {
            self.result.push(FormatElement::Tag(Tag::EndEntry));
        }
        let elements = f.intern_slice(&self.result);
        f.recycle_vec(self.result);
        FormatMultilineChildren {
            layout: self.layout,
            elements,
            element,
        }
    }
}

pub(super) struct FormatMultilineChildren {
    layout: MultilineLayout,
    elements: Option<FormatElement>,
    /// The start of the element that owns the children.
    element: u32,
}

impl FormatMultilineChildren {
    /// Prettier's `content`.
    pub(super) fn fmt_content(&self, f: &mut Formatter<'_>) {
        let (start, end) = match self.layout {
            MultilineLayout::Fill => (Tag::StartFill, Tag::EndFill),
            MultilineLayout::OnePerLine => (
                Tag::StartGroup(GroupTag::new().with_mode(GroupMode::Expand)),
                Tag::EndGroup,
            ),
        };
        f.write_element(FormatElement::Tag(start));
        if let Some(elements) = self.elements {
            f.write_element(elements);
        }
        f.write_element(FormatElement::Tag(end));
    }
}

impl<'a> Format<'a> for FormatMultilineChildren {
    fn fmt(&self, f: &mut Formatter<'a>) {
        if self.elements.is_none() {
            // The line break after the opening tag and the one before the closing tag.
            return write!(f, [hard_line_break(), empty_line()]);
        }
        let format_inner = format_with(|f| self.fmt_content(f));
        let format_inner = format_with(|f| {
            with_jsx_children_marks(self.element, false, f, |f| format_inner.fmt(f))
        });
        write!(f, block_indent(&format_inner));
    }
}

/// The children's layout when they're on the tags' line.
struct FlatBuilder {
    result: Vec<FormatElement>,
    /// This layout is already ruled out.
    disabled: bool,
}

impl FlatBuilder {
    fn write<'a>(&mut self, content: &dyn Format<'a>, f: &mut Formatter<'a>) {
        if !self.disabled {
            f.write_into(&mut self.result, content);
        }
    }

    fn finish(self, f: &mut Formatter<'_>) -> FormatFlatChildren {
        let elements = if self.disabled {
            None
        } else {
            f.intern_slice(&self.result)
        };
        f.recycle_vec(self.result);
        FormatFlatChildren { elements }
    }
}

pub(super) struct FormatFlatChildren {
    elements: Option<FormatElement>,
}

impl<'a> Format<'a> for FormatFlatChildren {
    fn fmt(&self, f: &mut Formatter<'a>) {
        if let Some(elements) = self.elements {
            f.write_element(elements);
        }
    }
}

/// With only one child, a group with line breaks around the child has the same effect as Prettier's choice between the
/// two layouts.
pub(super) struct FormatSingleChild<'a> {
    item: Item<'a, Expr<'a>>,
    forced_break: bool,
    /// The start of the element that owns the child.
    element: u32,
}

impl<'a> Format<'a> for FormatSingleChild<'a> {
    fn fmt(&self, f: &mut Formatter<'a>) {
        let format_inner = format_with(|f| {
            with_jsx_children_marks(self.element, !self.forced_break, f, |f| match self.item {
                Item::Word(word) => text_without_whitespace(word).fmt(f),
                Item::Node(node) => FormatJsxChild(node).fmt(f),
            });
        });
        match self.forced_break {
            true => write!(f, block_indent(&format_inner)),
            false => write!(f, soft_block_indent(&format_inner)),
        }
    }
}
