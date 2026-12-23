//! An element's children: Prettier's `printJsxChildren`, plus what `printJsxElementInternal` does with the result.

use super::FormatJsxChild;
use crate::cursor::with_jsx_children_marks;
use crate::ir::element::{Group as GroupTag, GroupMode};
use crate::js::utils::jsx::{
    JsxRawSpace, JsxSpace, ends_with_edge_whitespace, has_line_break, is_all_edge_whitespace,
    is_jsx_whitespace, is_meaningful_jsx_text, is_whitespace_jsx_expression,
    starts_with_edge_whitespace,
};
use crate::js::utils::suppressed::FormatSuppressedNode;
use crate::prelude::*;
use crate::{format_args, write};
use smallvec::SmallVec;

/// The separators that can appear between two children.
#[derive(Copy, Clone, Eq, PartialEq, Debug)]
pub(crate) enum Separator {
    /// A space. At the end of a line it has to be printed as `{" "}`.
    JsxWhitespace,
    /// A space before a word that [`starts_with_edge_whitespace`]. If the line is full, the line break is before the
    /// space, which is `{" "}` then: after it, the word would be first on its line.
    JsxWhitespaceBeforeEdge,
    Line,
    SoftLine,
    HardLine,
    /// The line break that the source has next to a word that [`starts_with_edge_whitespace`] or ends with it. It's
    /// never merged with another separator.
    PinnedLine,
}

impl Separator {
    fn is_hard_line(self) -> bool {
        matches!(self, Separator::HardLine | Separator::PinnedLine)
    }
}

impl<'a> Format<'a> for Separator {
    fn fmt(&self, f: &mut Formatter<'a>) {
        match self {
            Separator::JsxWhitespace => JsxSpace.fmt(f),
            Separator::JsxWhitespaceBeforeEdge => write!(
                f,
                [
                    if_group_breaks(&format_args!(soft_line_break(), JsxRawSpace)),
                    if_group_fits_on_line(&space())
                ]
            ),
            Separator::Line => soft_line_break_or_space().fmt(f),
            Separator::SoftLine => soft_line_break().fmt(f),
            Separator::HardLine | Separator::PinnedLine => hard_line_break().fmt(f),
        }
    }
}

#[derive(Copy, Clone)]
pub(crate) enum Item<'a, N> {
    /// One word of a text. With [`ChildrenMeta::has_edge_whitespace`] it can be [`GLUE_SPACE`].
    Word(&'a [u8]),
    /// An element, or something in braces.
    Node(N),
}

/// The space between a word that [`starts_with_edge_whitespace`], or ends with it, and what the source has next to it
/// on its line. It's an [`Item::Word`], which is otherwise never a space, so the line doesn't break at it.
const GLUE_SPACE: &[u8] = b" ";

// `Children` holds both inline, 32 and 16 of them.
const _: () = assert!(size_of::<Part>() == 12 && size_of::<Item<'static, Expr<'static>>>() == 24);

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

/// A child as ESTree has it.
#[derive(Copy, Clone)]
pub(crate) enum Child<'a, N> {
    Text(&'a [u8]),
    Node(N),
    /// `{" "}`, which Prettier turns into the text ` `.
    Space(N),
}

impl<'a, N: ChildNode> Child<'a, N> {
    fn is_self_closing_element(self) -> bool {
        matches!(self, Child::Node(node) if node.is_self_closing_element())
    }

    fn text(self) -> Option<&'a [u8]> {
        match self {
            Child::Text(text) => Some(text),
            Child::Space(_) => Some(b" "),
            Child::Node(_) => None,
        }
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

/// What the child after a text has to know about it.
#[derive(Copy, Clone, Eq, PartialEq)]
enum TextEnd {
    Free,
    /// The last word [`ends_with_edge_whitespace`] and has no line break after it. The next child, or the closing tag,
    /// follows directly. `keeps_space`: see [`keeps_space_at_end`].
    Glued {
        keeps_space: bool,
    },
}

/// True if a space at the end of `text` is part of the child for every JSX transform. If the last of several lines
/// is nothing but what one of them takes for whitespace, it drops the line.
fn keeps_space_at_end(text: &[u8]) -> bool {
    let mut lines = bun_core::strings::js_lines(text);
    lines.next();
    lines
        .last()
        .is_none_or(|last| !is_all_edge_whitespace(last))
}

/// The same for a space before `text` and its first line.
fn keeps_space_at_start(text: &[u8]) -> bool {
    let mut lines = bun_core::strings::js_lines(text);
    let first = lines.next().unwrap_or_default();
    lines.next().is_none() || !is_all_edge_whitespace(first)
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
    /// A word [`starts_with_edge_whitespace`] or ends with it. What the source has next to that end of the word, the
    /// output has there too: nothing, spaces and tabs, or a line break.
    pub(crate) has_edge_whitespace: bool,
    /// What is between the opening tag and the first child.
    pub(crate) start: TagEdge,
    /// What is between the last child and the closing tag.
    pub(crate) end: TagEdge,
}

/// What is between a tag and the child next to it.
#[derive(Copy, Clone, Default, Eq, PartialEq, Debug)]
pub(crate) enum TagEdge {
    /// Whatever fits.
    #[default]
    Free,
    /// Nothing: the child is a word that [`starts_with_edge_whitespace`] or ends with it at this end, and the source
    /// has no line break there.
    Glued,
    /// A line break: the source has one next to such a word.
    Pinned,
}

/// The line break of `block_indent`, or of `soft_block_indent` if `is_soft`, at one end of the children.
struct LineAtTagEdge(TagEdge, bool);

impl<'a> Format<'a> for LineAtTagEdge {
    fn fmt(&self, f: &mut Formatter<'a>) {
        match *self {
            LineAtTagEdge(TagEdge::Glued, _) => {}
            LineAtTagEdge(TagEdge::Free, true) => soft_line_break().fmt(f),
            LineAtTagEdge(TagEdge::Free | TagEdge::Pinned, _) => hard_line_break().fmt(f),
        }
    }
}

/// `content` between the tags of an element: `block_indent`, or `soft_block_indent` if `is_soft`, without the line
/// break at an end that is [`TagEdge::Glued`]. Prettier breaks the line there, after which a transform other than
/// Babel's drops the character at that end of the text.
#[cold]
fn write_between_tags<'a>(
    content: &dyn Format<'a>,
    (start, end): (TagEdge, TagEdge),
    is_soft: bool,
    f: &mut Formatter<'a>,
) {
    write!(
        f,
        [
            indent(&format_args!(LineAtTagEdge(start, is_soft), content)),
            LineAtTagEdge(end, is_soft)
        ]
    );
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
    /// The children of an element in an MDX block, or of the block. MDX reads their text as Markdown, which drops no
    /// character at the end of a line that [`starts_with_edge_whitespace`] is about, and wants the tags of an element
    /// either both on the lines of the text or both on lines of their own. So Prettier's layout stays.
    is_in_mdx: bool,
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

    /// True if a line break may neither be added nor removed before `word`: see [`starts_with_edge_whitespace`].
    #[inline]
    fn is_pinned_at_start(&self, word: &[u8]) -> bool {
        starts_with_edge_whitespace(word) && !self.is_in_mdx
    }

    /// The same for what follows `word`.
    #[inline]
    fn is_pinned_at_end(&self, word: &[u8]) -> bool {
        ends_with_edge_whitespace(word) && !self.is_in_mdx
    }

    /// True if `text` starts with a word that [`Self::is_pinned_at_start`], with no line break before it. The child
    /// before it then stays where it is.
    fn follows_previous_child(&self, text: &[u8]) -> bool {
        let (whitespace, rest) = split_leading_whitespace(text);
        self.is_pinned_at_start(rest) && !has_line_break(whitespace)
    }

    /// Writes what is between two children of which one is a word that [`starts_with_edge_whitespace`], or ends with
    /// it, at this end: what the source has there. A line break stays a line break, spaces and tabs become a space at
    /// which the line doesn't break, and nothing stays nothing. Returns false for the line break.
    ///
    /// Prettier breaks the line at any whitespace, and between a word and a node. A transform other than Babel's then
    /// drops the character that is first or last on its line, or keeps one that it dropped before.
    fn push_beside_edge_whitespace(&mut self, whitespace: &[u8]) -> bool {
        self.meta.has_edge_whitespace = true;
        if has_line_break(whitespace) {
            self.push_line(Separator::PinnedLine);
            return false;
        }
        if !whitespace.is_empty() {
            self.push(Item::Word(GLUE_SPACE));
        }
        true
    }

    /// Writes `{" "}` that is before a word that [`Self::is_pinned_at_start`], on the line of that word, as a space,
    /// which is what Prettier prints where the line isn't full. False if only `{" "}` can be there.
    fn push_space_before_edge_whitespace(&mut self) -> bool {
        self.meta.has_edge_whitespace = true;
        let is_empty = |part: &Part| part.is_empty_content();
        let is_line = |part: &Part| {
            matches!(
                part,
                Part::Separator(Separator::SoftLine | Separator::HardLine)
            )
        };
        // An empty line before it is one line break, and one after the opening tag is none, as they are once
        // `without_redundant_separators` has run: the next time, that is what the source has.
        while let [rest @ .., before, line, last] = &self.parts[..]
            && is_empty(before)
            && is_line(line)
            && is_empty(last)
            && rest.last().is_none_or(is_line)
        {
            self.parts.truncate(self.parts.len() - 2);
        }
        match &mut self.parts[..] {
            // It's the first child: the tag, the space and the word stay on one line.
            [only] if is_empty(only) => self.meta.start = TagEdge::Glued,
            // So do the child before it, to which nothing but a line break may come between, and the word.
            [.., last] if !is_empty(last) => {}
            [.., before, Part::Separator(line), last]
                if !is_empty(before)
                    && is_empty(last)
                    && matches!(line, Separator::SoftLine | Separator::HardLine) =>
            {
                *line = Separator::JsxWhitespaceBeforeEdge;
                return true;
            }
            _ => return false,
        }
        self.push(Item::Word(GLUE_SPACE));
        true
    }

    fn push_text(&mut self, text: &'a [u8], next: Option<Child<'a, N>>) -> TextEnd {
        if !is_meaningful_jsx_text(text) {
            // Keep at most one empty line between two children.
            if bun_core::strings::split_crlf_lines(text).count() > 2 {
                self.push_line(Separator::HardLine);
            }
            return TextEnd::Free;
        }
        self.meta.contains_text = true;
        let is_before_self_closing_element = next.is_some_and(Child::is_self_closing_element);

        let (leading_whitespace, mut rest) = split_leading_whitespace(text);
        // This comes before every rule of a flavor and of `<fbt>`: all of them add or remove line breaks.
        if self.is_pinned_at_start(rest) {
            let is_first_child = self.items.is_empty() && self.parts.len() == 1;
            if self.push_beside_edge_whitespace(leading_whitespace) && is_first_child {
                self.meta.start = TagEdge::Glued;
            }
        } else if !leading_whitespace.is_empty() {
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
            if self.is_pinned_at_end(word) || self.is_pinned_at_start(rest) {
                if !rest.is_empty() || has_line_break(whitespace) {
                    self.push_beside_edge_whitespace(whitespace);
                    continue;
                }
                // The end of the text. A space that is a child can be Prettier's `{" "}`.
                let keeps_space = keeps_space_at_end(text);
                if keeps_space && !whitespace.is_empty() {
                    self.push_line(Separator::JsxWhitespace);
                    return TextEnd::Free;
                }
                self.push_beside_edge_whitespace(whitespace);
                return TextEnd::Glued { keeps_space };
            }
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
        TextEnd::Free
    }

    fn push_node(&mut self, node: N, next: Option<Child<'a, N>>) {
        if node.is_tag() {
            self.meta.contains_tag = true;
        }
        self.push(Item::Node(node));
        match next.and_then(Child::text) {
            Some(text) if is_meaningful_jsx_text(text) => {
                let first_word = split_first_word(split_leading_whitespace(text).1).0;
                // What the source has between the node and such a word stays there: `push_text`.
                if !self.is_pinned_at_start(first_word) {
                    self.push_separator_no_whitespace(first_word, node.is_self_closing_element());
                }
            }
            _ => self.push_line(Separator::HardLine),
        }
    }

    pub(crate) fn new(
        iter: impl Iterator<Item = Child<'a, N>>,
        is_facebook_translation_tag: bool,
        is_mdx_block: bool,
        is_in_mdx: bool,
        flavor: Flavor,
    ) -> Self {
        let mut children = Children {
            is_mdx_block,
            is_in_mdx,
            flavor,
            items: SmallVec::new(),
            parts: SmallVec::new(),
            is_facebook_translation_tag,
            meta: ChildrenMeta::default(),
        };
        children.parts.push(Part::Content { start: 0, end: 0 });

        let mut expression_count = 0;
        let mut iter = iter.peekable();
        let mut previous = TextEnd::Free;
        while let Some(child) = iter.next() {
            let next = iter.peek().copied();
            previous = match child {
                Child::Text(text) => children.push_text(text, next),
                // Prettier breaks the line after `{" "}`, which is before the word, or prints a space, which is dropped
                // with the whitespace before or after it.
                Child::Space(node)
                    if previous == (TextEnd::Glued { keeps_space: false })
                        || matches!(next, Some(Child::Text(next)) if children.follows_previous_child(next)) =>
                {
                    children.meta.contains_text = true;
                    let keeps_space = previous != (TextEnd::Glued { keeps_space: false })
                        && matches!(next, Some(Child::Text(next)) if keeps_space_at_start(next));
                    if !(keeps_space && children.push_space_before_edge_whitespace()) {
                        children.push(Item::Node(node));
                    }
                    TextEnd::Free
                }
                Child::Space(_) => children.push_text(b" ", next),
                Child::Node(node) => {
                    expression_count += usize::from(node.is_expression_container());
                    children.push_node(node, next);
                    TextEnd::Free
                }
            };
        }
        if previous != TextEnd::Free {
            children.meta.end = TagEdge::Glued;
        }
        children.meta.contains_multiple_expressions = expression_count > 1;
        children.parts = without_redundant_separators(
            &children.parts,
            &mut children.meta,
            children.is_mdx_block,
        );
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
    meta: &mut ChildrenMeta,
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

    // The line break between a tag and the children stands for a `PinnedLine` at that end.
    let pinned = Part::Separator(Separator::PinnedLine);
    let mut parts = &kept[..];
    while let [rest @ .., last] = parts
        && last.is_empty_content_or_any_line(is_mdx_block)
    {
        if *last == pinned {
            meta.end = TagEdge::Pinned;
        }
        parts = rest;
    }
    while let [first, second, rest @ ..] = parts
        && first.is_empty_content_or_any_line(is_mdx_block)
        && second.is_empty_content_or_any_line(is_mdx_block)
    {
        if *first == pinned || *second == pinned {
            meta.start = TagEdge::Pinned;
        }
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
    f: &mut Formatter<'a>,
) -> FormatChildrenResult<'a> {
    let (comments, source) = (f.comments(), f.source_text());
    let children = Children::new(
        jsx.children_with_whitespace().map(|child| match child {
            JsxChild::Whitespace(span) => Child::Text(source.text_for(&span)),
            JsxChild::Expr(e) if e.is_jsx_text() => Child::Text(e.text()),
            JsxChild::Expr(e) if is_whitespace_jsx_expression(e, comments) => Child::Space(e),
            JsxChild::Expr(e) => Child::Node(e),
        }),
        jsx.tag().is_some_and(|tag| tag.text() == b"fbt"),
        is_mdx_block,
        f.options().mdx == Some(MdxBlock::Jsx),
        f.options().flavor,
    );
    let meta = children.meta;
    let edges = (meta.start, meta.end);
    let mut forced_break = forced_break
        || meta.contains_tag
        || meta.contains_multiple_expressions
        || edges.0 == TagEdge::Pinned
        || edges.1 == TagEdge::Pinned;

    if let [part] = children.parts[..]
        && let [item] = *children.items_of(part)
        && !is_mdx_block
    {
        return FormatChildrenResult::SingleChild(FormatSingleChild {
            item,
            forced_break,
            edges,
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
                        Item::Word(word) if meta.has_edge_whitespace && word == GLUE_SPACE => {
                            flat.write(&space(), f);
                            multiline.write_content(&space(), f);
                            continue;
                        }
                        Item::Word(word) => {
                            is_after_ignore_comment = false;
                            let word = text_without_whitespace(word);
                            flat.write(&word, f);
                            multiline.write_content(&word, f);
                            continue;
                        }
                        // `{" "}` that stays next to a word: see `Children::new`.
                        Item::Node(node)
                            if meta.has_edge_whitespace
                                && is_whitespace_jsx_expression(node, f.comments()) =>
                        {
                            is_after_ignore_comment = false;
                            flat.write(&JsxRawSpace, f);
                            multiline.write_content(&JsxRawSpace, f);
                            continue;
                        }
                        Item::Node(node) => FormatJsxChild(node),
                    };
                    // Prettier applies it to an element or a fragment only. oxfmt also applies it to `{e}`.
                    let is_suppressed = is_after_ignore_comment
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
            && matches!(previous(2), Some(Part::Separator(line)) if line.is_hard_line());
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
            let is_before_pinned_line =
                parts.get(index + 1).is_some_and(|it| it.is_empty_content())
                    && parts.get(index + 2) == Some(&Part::Separator(Separator::PinnedLine));
            if is_last || is_after_line_break || is_before_pinned_line {
                multiline.write_content(&JsxRawSpace, f);
                continue;
            }
        }
        if separator.is_hard_line() {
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
    let expanded_children = multiline.finish(jsx.opening_span().start, edges, f);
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

    fn finish(
        mut self,
        element: u32,
        edges: (TagEdge, TagEdge),
        f: &mut Formatter<'_>,
    ) -> FormatMultilineChildren {
        if self.layout == MultilineLayout::Fill {
            self.result.push(FormatElement::Tag(Tag::EndEntry));
        }
        let elements = f.intern_slice(&self.result);
        f.recycle_vec(self.result);
        FormatMultilineChildren {
            layout: self.layout,
            elements,
            element,
            edges,
        }
    }
}

pub(super) struct FormatMultilineChildren {
    layout: MultilineLayout,
    elements: Option<FormatElement>,
    /// The start of the element that owns the children.
    element: u32,
    edges: (TagEdge, TagEdge),
}

impl FormatMultilineChildren {
    /// Prettier's `content`.
    pub(super) fn fmt_content(&self, f: &mut Formatter<'_>) {
        let (start, end) = match (self.layout, self.edges.1) {
            // The closing tag is on the line of the last child.
            (MultilineLayout::Fill, TagEdge::Glued) => (Tag::StartFillBeforeText, Tag::EndFill),
            (MultilineLayout::Fill, _) => (Tag::StartFill, Tag::EndFill),
            (MultilineLayout::OnePerLine, _) => (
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
        match self.edges {
            (TagEdge::Free, TagEdge::Free) => write!(f, block_indent(&format_inner)),
            edges => write_between_tags(&format_inner, edges, false, f),
        }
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
    edges: (TagEdge, TagEdge),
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
        match (self.forced_break, self.edges) {
            (true, (TagEdge::Free, TagEdge::Free)) => write!(f, block_indent(&format_inner)),
            (false, (TagEdge::Free, TagEdge::Free)) => write!(f, soft_block_indent(&format_inner)),
            (forced_break, edges) => write_between_tags(&format_inner, edges, !forced_break, f),
        }
    }
}
