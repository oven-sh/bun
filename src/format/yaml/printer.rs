//! Prettier's `language-yaml`: `printer-yaml.js`, `print/*.js` and `utilities.js`.

use super::ast::{Chomping, Id, Kind, List, Node, Tree};
use super::scalar::scalar_source;
use crate::css::doc::{Alignment, Elements, Group, IndentCommand, Line};
use crate::options::{Flavor, ProseWrap, QuoteStyle};
use crate::stack::Stack;
use crate::text::{self, has_newline_backwards, is_previous_line_empty};
use bun_core::strings;
use std::borrow::Cow;

pub(crate) struct Printer<'t, 'a> {
    pub(crate) tree: &'t Tree<'a>,
    /// `options.originalText`
    pub(crate) text: &'a [u8],
    pub(crate) prose_wrap: ProseWrap,
    pub(crate) quote_style: QuoteStyle,
    pub(crate) bracket_spacing: bool,
    /// `trailingComma` isn't `"none"`.
    pub(crate) trailing_comma: bool,
    pub(crate) tab_width: u32,
    pub(crate) flavor: Flavor,
    /// True if the document being printed is the last one.
    pub(crate) is_last_document: bool,
    /// Where the text goes on after the last scalar that keeps its line breaks. An empty line there is in its value.
    pub(crate) after_kept_scalar: usize,
    /// A comment that's printed after the `[` or `{` at the given position instead of after the key before it.
    pub(crate) comment_in_brackets: Option<(Id, u32)>,
    /// `printedEmptyLineCache`: for each offset, true if the line after a node that ends there was already checked.
    pub(crate) printed_empty_lines: Vec<bool>,
    pub(crate) last_group_id: u32,
    /// Number of keys that enclose the node being printed.
    pub(crate) key_depth: u32,
    /// True once a `{{ a }}` has been printed.
    pub(crate) has_placeholder: bool,
    /// Offset of the first non-whitespace character in the text.
    pub(crate) start_of_content: u32,
    /// The output doc.
    pub(crate) out: &'t mut Elements,
    pub(crate) stack: &'t Stack,
}

/// `isInlineNode`
fn is_inline_node(node: Option<&Node<'_>>) -> bool {
    node.is_none_or(|node| {
        matches!(
            node.kind,
            Kind::Plain
                | Kind::QuoteDouble
                | Kind::QuoteSingle
                | Kind::Alias
                | Kind::FlowMapping
                | Kind::FlowSequence
        )
    })
}

fn has_comments(node: &Node<'_>) -> bool {
    !node.leading_comments.is_empty()
        || !node.middle_comments.is_empty()
        || node.indicator_comment.is_some()
        || node.trailing_comment.is_some()
        || !node.end_comments.is_empty()
}

/// True if `print_node`'s output is all that's printed for it.
fn is_bare(node: &Node<'_>) -> bool {
    !has_comments(node) && node.tag.is_none() && node.anchor.is_none()
}

/// `isEmptyNode`
fn is_empty_node(node: &Node<'_>) -> bool {
    node.children.is_empty() && !has_comments(node)
}

/// `shouldPrintEndComments`
fn should_print_end_comments(node: &Node<'_>) -> bool {
    !node.end_comments.is_empty()
        && !matches!(
            node.kind,
            Kind::DocumentHead | Kind::DocumentBody | Kind::FlowMapping | Kind::FlowSequence
        )
}

fn has_one_line(source: &[u8]) -> bool {
    strings::split_once_char(source, b'\n').is_none_or(|it| it.1.iter().all(|byte| *byte == b' '))
}

/// `splitWithSingleSpace`: `" a   b c   d e   f "` becomes `[" a   b", "c   d", "e   f "]`.
fn split_with_single_space(text: &[u8], kind: Kind) -> Vec<&[u8]> {
    let mut words = Vec::new();
    if text.is_empty() {
        return words;
    }
    let mut start = 0;
    for i in 1..text.len().saturating_sub(1) {
        if text[i] == b' '
            // A tab next to a line break is no longer part of the text, or stops the folding. Prettier breaks there.
            && !matches!(text[i - 1], b' ' | b'\t')
            && !matches!(text[i + 1], b' ' | b'\t')
            && !is_escaped_blank(text, i, kind)
        {
            words.push(&text[start..i]);
            start = i + 1;
        }
    }
    words.push(&text[start..]);
    words
}

/// True if `line[at]` is a space or a tab after a backslash in double quotes. Prettier breaks the line there or trims
/// it, and the backslash then escapes the line break.
fn is_escaped_blank(line: &[u8], at: usize, kind: Kind) -> bool {
    let Some((before, [b' ' | b'\t', ..])) = line.split_at_checked(at) else {
        return false;
    };
    kind == Kind::QuoteDouble && before.iter().rev().take_while(|&&b| b == b'\\').count() % 2 == 1
}

/// One line of a scalar, either split into words or whole.
enum Words<'c> {
    None,
    One(&'c [u8]),
    Slices(Vec<&'c [u8]>),
    Joined(Vec<u8>),
}

impl<'c> Words<'c> {
    /// A whole line.
    fn line(line: &'c [u8]) -> Self {
        if line.is_empty() {
            Words::None
        } else {
            Words::One(line)
        }
    }

    fn is_empty(&self) -> bool {
        matches!(self, Words::None) || matches!(self, Words::Slices(words) if words.is_empty())
    }

    fn ends_with_space_or_tab(&self) -> bool {
        let last = match self {
            Words::None => None,
            Words::One(word) => Some(*word),
            Words::Slices(words) => words.last().copied(),
            Words::Joined(text) => Some(&text[..]),
        };
        last.is_some_and(|word| matches!(word.last(), Some(b' ' | b'\t')))
    }

    /// `fill(join(line, words))`
    fn write_fill(&self, out: &mut Elements) {
        let words = match self {
            Words::None => return,
            // A single word doesn't need a fill.
            Words::One(word) => return out.text(word),
            Words::Slices(words) => &words[..],
            Words::Joined(text) => &[&text[..]],
        };
        out.start_fill();
        for (index, word) in words.iter().enumerate() {
            if index > 0 {
                out.start_item();
                out.line(Line::Space);
                out.end_item();
            }
            out.start_item();
            out.text(word);
            out.end_item();
        }
        out.end_fill();
    }
}

fn join_words(lines: Vec<Vec<&[u8]>>, prose_wrap: ProseWrap) -> Vec<Words<'_>> {
    lines
        .into_iter()
        .map(|words| match prose_wrap {
            ProseWrap::Never => Words::Joined(words.join(&b" "[..])),
            ProseWrap::Always | ProseWrap::Preserve => Words::Slices(words),
        })
        .collect()
}

impl<'t, 'a: 't> Printer<'t, 'a> {
    fn node(&self, id: Id) -> &'t Node<'a> {
        &self.tree[id]
    }

    /// `node.content`, `node.key`, `node.head`: the first child.
    fn first_child(&self, node: &Node<'a>) -> Option<&'t Node<'a>> {
        node.children.first().map(|id| self.node(id))
    }

    fn source(&self, node: &Node<'a>) -> &'a [u8] {
        self.text
            .get(node.position.start.offset as usize..node.position.end.offset as usize)
            .unwrap_or_default()
    }

    fn parent(&self, node: &Node<'a>) -> Option<&'t Node<'a>> {
        node.parent.map(|id| self.node(id))
    }

    /// `getLastDescendantNode`
    fn last_descendant(&self, mut node: &'t Node<'a>) -> &'t Node<'a> {
        while let Some(last) = node.children.last() {
            node = self.node(last);
        }
        node
    }

    /// True if a comment follows the last scalar that keeps its line breaks. The last of those is written with it.
    fn has_comment_after_kept_scalar(&self) -> bool {
        self.text.get(self.after_kept_scalar) == Some(&b'#')
    }

    /// Call it when `node` is printed. True if it's a scalar that has to write the last line break of the file.
    fn ends_file(&mut self, node: &Node<'a>, is_last_descendant: bool) -> bool {
        if node.chomping != Chomping::Keep {
            return false;
        }
        let rest = &self.text[node.position.end.offset as usize..];
        self.after_kept_scalar = self.text.len() - rest.trim_ascii_start().len();
        is_last_descendant
            && self.is_last_document
            && self.key_depth == 0
            && !self.has_comment_after_kept_scalar()
    }

    fn start_align(&mut self, width: u32) {
        self.out
            .start_indent(IndentCommand::Align(Alignment::Spaces(width)));
    }

    /// Makes `printNextEmptyLine` print nothing after `id`.
    fn suppress_next_empty_line(&mut self, id: Id) {
        let end = self.node(id).position.end.offset as usize;
        if let Some(it) = self.printed_empty_lines.get_mut(end) {
            *it = true;
        }
    }

    /// oxfmt's single rule for empty lines between the parts of a stream: a line break, plus an empty line if the
    /// source has one before `next`.
    fn print_line_break_before(&mut self, next: u32) {
        self.out.hard_line();
        if next as usize != self.after_kept_scalar
            && is_previous_line_empty(self.text, next as usize)
        {
            self.out.hard_line();
        }
    }

    /// `join(hardline, path.map(print, ..))`, for comments.
    fn print_comments(&mut self, comments: List) {
        let tree = self.tree;
        for (index, comment) in tree.items(comments).enumerate() {
            if index > 0 {
                self.out.hard_line();
            }
            // `is_last_descendant` is never read for a comment.
            self.print(comment, false);
        }
    }

    /// `join(hardline, path.map(print, "children"))`
    fn print_children(&mut self, node: &Node<'a>, is_last_descendant: bool) {
        let tree = self.tree;
        for (index, child) in tree.items(node.children).enumerate() {
            if index > 0 {
                self.out.hard_line();
            }
            self.print(
                child,
                is_last_descendant && node.children.last() == Some(child),
            );
        }
    }

    /// `isNextLineEmpty`
    fn is_next_line_empty(&self, node: &Node<'a>) -> bool {
        let from = (node.position.end.offset as usize).saturating_sub(1);
        let rest = self.text.get(from..).unwrap_or_default();
        // Skip the rest of the line, whatever it is. It's usually one character.
        let line_len = rest.iter().take_while(|byte| **byte != b'\n').count();
        let mut rest = rest.get(line_len + 1..).unwrap_or_default();
        loop {
            rest = &rest[rest.iter().take_while(|byte| **byte == b' ').count()..];
            match strings::js_whitespace_len(rest) {
                0 => return false,
                _ if rest[0] == b'\n' => return true,
                len => rest = &rest[len..],
            }
        }
    }

    /// `printNextEmptyLine`: true if it returns a `softline`.
    fn has_next_empty_line(&mut self, node: &Node<'a>) -> bool {
        self.printed_empty_lines
            .get_mut(node.position.end.offset as usize)
            .is_some_and(|it| !std::mem::replace(it, true))
            && self.is_next_line_empty(node)
            && !self.parent(node).is_some_and(should_print_end_comments)
    }

    /// `hasPrettierIgnore`
    fn has_prettier_ignore(&self, node: &Node<'a>) -> bool {
        let comments = match node.kind {
            Kind::DocumentBody => match self
                .parent(node)
                .and_then(|document| self.first_child(document))
            {
                Some(head) => head.end_comments,
                None => return false,
            },
            _ => node.leading_comments,
        };
        comments.last().is_some_and(|comment| {
            match strings::trim_js_whitespace(self.node(comment).value) {
                b"prettier-ignore" => true,
                b"oxfmt-ignore" => self.flavor == Flavor::Oxfmt,
                _ => false,
            }
        })
    }

    /// The fast path of `print`, which covers most nodes: a one-line scalar or an alias, or a key or value that holds
    /// nothing else. Each prints as a group with one text in it. For any other node it returns false without writing
    /// anything.
    fn try_print_text(&mut self, node: &'t Node<'a>) -> bool {
        if !is_bare(node) {
            return false;
        }
        let scalar = match node.kind {
            Kind::MappingKey | Kind::MappingValue | Kind::FlowSequenceItem => {
                match self.first_child(node) {
                    Some(content) if is_bare(content) => content,
                    _ => return false,
                }
            }
            _ => node,
        };
        match scalar.kind {
            Kind::Alias => {}
            Kind::Plain | Kind::QuoteDouble | Kind::QuoteSingle
                if self.prose_wrap == ProseWrap::Preserve
                    && scalar.position.start.line == scalar.position.end.line => {}
            _ => return false,
        }
        self.out.text_group();
        self.print_node(scalar, false);
        true
    }

    /// `genericPrint`. `is_last_descendant` is `isLastDescendantNode(path)`. It only matters for a node that isn't a
    /// comment, a tag or an anchor.
    pub(crate) fn print(&mut self, id: Id, is_last_descendant: bool) {
        let node = self.node(id);
        if self.try_print_text(node) || !self.stack.has_room() {
            return;
        }
        if node.kind != Kind::MappingValue && !node.leading_comments.is_empty() {
            self.print_comments(node.leading_comments);
            self.out.hard_line();
        }
        let mut properties = [node.tag, node.anchor];
        if self.flavor == Flavor::Oxfmt
            && let [Some(tag), Some(anchor)] = properties
            && self.node(anchor).position.start.offset < self.node(tag).position.start.offset
        {
            properties.swap(0, 1);
        }
        for (index, property) in properties.into_iter().flatten().enumerate() {
            if index > 0 {
                self.out.token(" ");
            }
            self.print(property, false);
        }

        let has_next_empty_line = matches!(
            node.kind,
            Kind::Mapping
                | Kind::Sequence
                | Kind::Comment
                | Kind::Directive
                | Kind::MappingItem
                | Kind::SequenceItem
        ) && !(is_last_descendant && node.kind != Kind::Comment)
            && self.has_next_empty_line(node);

        if node.tag.is_some() || node.anchor.is_some() {
            match matches!(node.kind, Kind::Sequence | Kind::Mapping)
                && node.middle_comments.is_empty()
            {
                true => self.out.hard_line(),
                false => self.out.token(" "),
            }
        }
        if !node.middle_comments.is_empty() {
            if node.middle_comments.len() != 1 {
                self.out.hard_line();
            }
            self.print_comments(node.middle_comments);
            self.out.hard_line();
        }

        let is_ignored = match (self.flavor, node.kind) {
            // In oxfmt the comment applies to a single node. Before a mapping or a sequence, that's its first item.
            (Flavor::Oxfmt, Kind::Mapping | Kind::Sequence) => false,
            (Flavor::Oxfmt, Kind::MappingItem | Kind::SequenceItem) => {
                self.has_prettier_ignore(node)
                    || self.parent(node).is_some_and(|parent| {
                        parent.children.first() == Some(id) && self.has_prettier_ignore(parent)
                    })
            }
            _ => self.has_prettier_ignore(node),
        };
        if is_ignored {
            // `replaceEndOfLine`
            let (source, last) = (self.source(node), self.last_descendant(node));
            // The body of a document goes on below its last value.
            let len = (last.position.end.offset).saturating_sub(node.position.start.offset);
            let (value, below) = source.split_at(source.len().min(len as usize));
            // Prettier also trims the end of a block scalar, which is in its value.
            let source = match last.kind {
                _ if self.ends_file(last, is_last_descendant)
                    && !has_one_line(self.source(last)) =>
                {
                    source
                }
                Kind::BlockLiteral | Kind::BlockFolded
                    if below.trim_ascii().is_empty()
                        && (last.chomping == Chomping::Keep
                            || !has_one_line(self.source(last).trim_ascii_end())) =>
                {
                    value.strip_suffix(b"\n").unwrap_or(value)
                }
                _ => strings::trim_js_whitespace_end(source),
            };
            for (index, line) in strings::split(source, b"\n").enumerate() {
                if index > 0 {
                    self.out.line(Line::Literal);
                    self.out.break_parent();
                }
                self.out.text(line);
            }
            if let Some(b' ' | b'\t') = source.last() {
                self.out.keep_trailing_whitespace();
            }
        } else {
            self.out.start_group(Group::default());
            self.print_node(node, is_last_descendant);
            self.out.end_group();
        }

        if let Some(comment) = node.trailing_comment
            && !matches!(node.kind, Kind::Document | Kind::DocumentHead)
            && self.comment_in_brackets.is_none_or(|(it, _)| it != comment)
        {
            let parent = self.parent(node);
            let is_key_of_mapping = parent.is_some_and(|parent| {
                parent.kind == Kind::MappingKey
                    && self
                        .parent(parent)
                        .and_then(|item| self.parent(item))
                        .is_some_and(|it| it.kind == Kind::Mapping || self.flavor == Flavor::Oxfmt)
            });
            self.out.start_line_suffix();
            if !(node.kind == Kind::MappingValue && node.children.is_empty()) {
                self.out.token(" ");
            }
            if !(is_key_of_mapping && is_inline_node(Some(node))) {
                self.out.break_parent();
            }
            if self.flavor == Flavor::Oxfmt {
                self.suppress_next_empty_line(comment);
            }
            self.print(comment, false);
            self.out.end_line_suffix();
        }

        if should_print_end_comments(node) {
            let is_aligned = node.kind == Kind::SequenceItem;
            if is_aligned {
                self.start_align(2);
            }
            let tree = self.tree;
            for comment in tree.items(node.end_comments) {
                self.print_line_break_before(self.node(comment).position.start.offset);
                self.print(comment, false);
            }
            if is_aligned {
                self.out.end_indent();
            }
        }
        if has_next_empty_line {
            self.out.line(Line::Soft);
        }
    }

    fn print_node(&mut self, node: &'t Node<'a>, is_last_descendant: bool) {
        let tree = self.tree;
        match node.kind {
            Kind::Root => {
                let last = self.last_descendant(node);
                let has_kept_none = has_one_line(self.source(last));
                let should_print_hardline = !(matches!(last.kind, Kind::BlockLiteral | Kind::BlockFolded)
                        && last.chomping == Chomping::Keep)
                        // In oxfmt a file always ends with a line break, and here the scalar kept none.
                        || (self.flavor == Flavor::Oxfmt && has_kept_none);
                let mut keeps_line_breaks = false;
                for (index, child) in tree.items(node.children).enumerate() {
                    let document = self.node(child);
                    if index > 0 {
                        match self.flavor == Flavor::Oxfmt && !keeps_line_breaks {
                            true => self.print_line_break_before(self.start_of_document(document)),
                            false => self.out.hard_line(),
                        }
                    }
                    self.is_last_document = document.next.is_none();
                    // In oxfmt, the spacing between two documents doesn't depend on their content.
                    self.print(child, self.is_last_document || self.flavor == Flavor::Oxfmt);
                    let last = self.last_descendant(document);
                    keeps_line_breaks = matches!(last.kind, Kind::BlockLiteral | Kind::BlockFolded)
                        && last.chomping == Chomping::Keep;
                    if self.should_print_document_end_marker(
                        document,
                        document.next.map(|next| self.node(next)),
                    ) {
                        keeps_line_breaks = false;
                        // Prettier only looks at how the file ends, and makes the marker part of the value.
                        let is_line_open = should_print_hardline
                            || has_kept_none
                            || !self.is_last_document
                            || self.has_comment_after_kept_scalar();
                        if match self.is_empty(document) {
                            true => should_print_hardline && self.flavor != Flavor::Oxfmt,
                            false => is_line_open,
                        } {
                            self.out.hard_line();
                        }
                        self.out.token("...");
                        if let Some(comment) = document.trailing_comment {
                            self.out.token(" ");
                            self.print(comment, false);
                        }
                    }
                }
                if should_print_hardline {
                    self.out.hard_line();
                }
            }
            Kind::Document => {
                let (Some(head_id), Some(body_id), 2) = (
                    node.children.first(),
                    node.children.last(),
                    node.children.len(),
                ) else {
                    return;
                };
                let (head, body) = (self.node(head_id), self.node(body_id));
                let mut has_head = false;
                // Prettier puts it at the start of a line, where it would be read as a marker.
                let looks_like_marker = self.first_child(body).is_some_and(|it| {
                    it.kind == Kind::Plain
                        && it.tag.is_none()
                        && it.anchor.is_none()
                        && it.leading_comments.is_empty()
                        && matches!(self.source(it), [b'-', b'-', b'-', rest @ ..] | [b'.', b'.', b'.', rest @ ..]
                            if rest.first().is_none_or(u8::is_ascii_whitespace))
                });
                // `shouldPrintDocumentHeadEndMarker`
                if node.directives_end_marker
                    || looks_like_marker
                    || !head.children.is_empty()
                    || !head.end_comments.is_empty()
                    || head.trailing_comment.is_some()
                {
                    if !head.children.is_empty() || !head.end_comments.is_empty() {
                        self.print(head_id, is_last_descendant);
                        self.out.hard_line();
                    }
                    self.out.token("---");
                    if let Some(comment) = head.trailing_comment {
                        self.out.token(" ");
                        self.print(comment, false);
                    }
                    has_head = true;
                }
                if !body.children.is_empty() || !body.end_comments.is_empty() {
                    if has_head && (!looks_like_marker || head.trailing_comment.is_some()) {
                        self.out.hard_line();
                    }
                    if looks_like_marker {
                        self.out.token(" ");
                    }
                    self.print(body_id, is_last_descendant);
                }
            }
            Kind::DocumentHead => {
                self.print_children(node, is_last_descendant);
                if !node.children.is_empty() && !node.end_comments.is_empty() {
                    self.out.hard_line();
                }
                self.print_comments(node.end_comments);
            }
            Kind::DocumentBody => {
                let last = self.last_descendant(node);
                let is_block = matches!(last.kind, Kind::BlockFolded | Kind::BlockLiteral);
                let is_kept = is_block && last.chomping == Chomping::Keep;
                self.print_children(
                    node,
                    is_last_descendant || (is_kept && !node.end_comments.is_empty()),
                );
                if let (Some(last_child), Some(first_comment)) =
                    (node.children.last(), node.end_comments.first())
                {
                    let start = self.node(first_comment).position.start.offset as usize;
                    let hard_lines = if start == self.after_kept_scalar {
                        1
                    } else if self.flavor == Flavor::Oxfmt
                        && !has_newline_backwards(self.text, start)
                    {
                        // It stays on its line. A tag or anchor with nothing after it has already printed a space.
                        if !self.source(last).is_empty() {
                            self.out.token(" ");
                        }
                        0
                    } else if self.flavor == Flavor::Oxfmt {
                        1 + usize::from(is_previous_line_empty(self.text, start))
                    } else if is_block {
                        if is_kept { 1 } else { 2 }
                    } else {
                        let keeps_empty_line = self.node(last_child).kind == Kind::Mapping
                            && is_previous_line_empty(self.text, start);
                        if keeps_empty_line { 2 } else { 1 }
                    };
                    for _ in 0..hard_lines {
                        self.out.hard_line();
                    }
                }
                if self.flavor == Flavor::Oxfmt
                    && let Some(last) = node.end_comments.last()
                {
                    self.suppress_next_empty_line(last);
                }
                self.print_comments(node.end_comments);
            }
            Kind::Directive => {
                // The name without the `%`, and the parameters.
                self.out.token("%");
                let parts = strings::split_any(strings::trim_js_whitespace(node.value), b" \t")
                    .filter(|part| !part.is_empty());
                for (index, part) in parts.enumerate() {
                    if index > 0 {
                        self.out.token(" ");
                    }
                    self.out.text(if index == 0 {
                        part.strip_prefix(b"%").unwrap_or(part)
                    } else {
                        part
                    });
                }
            }
            Kind::Comment => {
                self.out.token("#");
                self.out.text(node.value);
            }
            Kind::Alias => {
                self.out.token("*");
                self.out.text(node.value);
            }
            Kind::Tag => self.out.text(self.source(node)),
            Kind::Anchor => {
                self.out.token("&");
                self.out.text(node.value);
            }
            Kind::Plain => self.print_flow_scalar_content(node, self.source(node)),
            Kind::QuoteDouble | Kind::QuoteSingle => self.print_quoted(node),
            Kind::BlockFolded | Kind::BlockLiteral => self.print_block(node, is_last_descendant),
            Kind::Mapping | Kind::Sequence => self.print_children(node, is_last_descendant),
            Kind::SequenceItem => {
                self.out.token("- ");
                self.start_align(2);
                if let Some(content) = node.children.first() {
                    self.print(content, is_last_descendant);
                }
                self.out.end_indent();
            }
            Kind::MappingKey | Kind::MappingValue | Kind::FlowSequenceItem => {
                if let Some(content) = node.children.first() {
                    self.print(content, is_last_descendant);
                }
            }
            Kind::MappingItem | Kind::FlowMappingItem => {
                self.print_mapping_item(node, is_last_descendant)
            }
            Kind::FlowMapping | Kind::FlowSequence => {
                self.print_flow_mapping(node, is_last_descendant)
            }
        }
    }

    /// Source offset of the first thing that's printed for a document.
    fn start_of_document(&self, document: &Node<'a>) -> u32 {
        let start = document.position.start.offset;
        let Some(head) = self.first_child(document) else {
            return start;
        };
        [head.children.first(), head.end_comments.first()]
            .into_iter()
            .flatten()
            .map(|id| self.node(id).position.start.offset)
            .fold(start, u32::min)
    }

    /// True if nothing is printed for it except its end marker.
    fn is_empty(&self, document: &Node<'a>) -> bool {
        !document.directives_end_marker
            && self.tree.items(document.children).all(|id| {
                let part = self.node(id);
                part.children.is_empty()
                    && part.end_comments.is_empty()
                    && part.trailing_comment.is_none()
            })
    }

    /// `shouldPrintDocumentEndMarker`
    fn should_print_document_end_marker(
        &self,
        document: &Node<'a>,
        next: Option<&'t Node<'a>>,
    ) -> bool {
        if document.document_end_marker || document.trailing_comment.is_some() {
            return true;
        }
        // In oxfmt, comments between two documents don't justify adding a `...`.
        next.and_then(|next| self.first_child(next))
            .is_some_and(|head| {
                !head.children.is_empty()
                    || (self.flavor == Flavor::Prettier && !head.end_comments.is_empty())
            })
    }

    fn print_quoted(&mut self, node: &Node<'a>) {
        let source = self.source(node);
        let raw = source
            .get(1..source.len().saturating_sub(1))
            .unwrap_or_default();
        let style = if node.kind == Kind::QuoteDouble {
            QuoteStyle::Double
        } else {
            QuoteStyle::Single
        };
        // `/\\[^"]/`
        let has_escape = |raw: &[u8]| (1..raw.len()).any(|i| raw[i - 1] == b'\\' && raw[i] != b'"');
        let (quote, content): (&[u8], Cow<'_, [u8]>) = if (style == QuoteStyle::Single
            && strings::contains_char(raw, b'\\'))
            || (style == QuoteStyle::Double && has_escape(raw))
        {
            // Only double quotes support escapes, and a backslash in single quotes doesn't need one.
            (
                match style {
                    QuoteStyle::Double => b"\"",
                    QuoteStyle::Single => b"'",
                },
                Cow::Borrowed(raw),
            )
        } else if strings::contains_char(raw, b'"') {
            let content = match style {
                QuoteStyle::Single => Cow::Borrowed(raw),
                QuoteStyle::Double => {
                    // `.replaceAll('\\"', '"').replaceAll("'", "''")`
                    let mut content = Vec::with_capacity(raw.len());
                    let mut i = 0;
                    while let Some(&byte) = raw.get(i) {
                        match byte {
                            b'\\' if raw.get(i + 1) == Some(&b'"') => {
                                content.push(b'"');
                                i += 1;
                            }
                            b'\'' => content.extend_from_slice(b"''"),
                            _ => content.push(byte),
                        }
                        i += 1;
                    }
                    Cow::Owned(content)
                }
            };
            (b"'", content)
        } else if strings::contains_char(raw, b'\'') {
            let content = match style {
                QuoteStyle::Double => Cow::Borrowed(raw),
                QuoteStyle::Single => {
                    // `.replaceAll("''", "'")`
                    let mut content = Vec::with_capacity(raw.len());
                    let mut i = 0;
                    while let Some(&byte) = raw.get(i) {
                        content.push(byte);
                        i += if byte == b'\'' && raw.get(i + 1) == Some(&b'\'') {
                            2
                        } else {
                            1
                        };
                    }
                    Cow::Owned(content)
                }
            };
            (b"\"", content)
        } else {
            (self.quote_style.as_str().as_bytes(), Cow::Borrowed(raw))
        };
        self.out.text(quote);
        self.print_flow_scalar_content(node, &content);
        self.out.text(quote);
    }

    /// `printFlowScalarContent`
    fn print_flow_scalar_content(&mut self, node: &Node<'a>, content: &[u8]) {
        // Fast path: most scalars are a single line that's printed unchanged.
        if self.prose_wrap == ProseWrap::Preserve
            && node.position.start.line == node.position.end.line
        {
            return Words::line(content).write_fill(self.out);
        }
        let lines = self.flow_scalar_line_contents(node.kind, content);
        for (index, words) in lines.iter().enumerate() {
            if index > 0 {
                self.out.hard_line();
            }
            words.write_fill(self.out);
            // See [`is_escaped_blank`].
            if index + 1 < lines.len() && words.ends_with_space_or_tab() {
                self.out.keep_trailing_whitespace();
            }
        }
    }

    /// `getFlowScalarLineContents`
    fn flow_scalar_line_contents<'c>(&self, kind: Kind, content: &'c [u8]) -> Vec<Words<'c>> {
        let mut raw_lines: Vec<&'c [u8]> = strings::split(content, b"\n").collect();
        let count = raw_lines.len();
        let trim_end = |line: &'c [u8]| {
            let len = line.trim_ascii_end().len();
            &line[..len + usize::from(is_escaped_blank(line, len, kind))]
        };
        for (index, line) in raw_lines.iter_mut().enumerate() {
            *line = match (index == 0, index + 1 == count) {
                (true, true) => line,
                // Only spaces and tabs are white space in YAML. Prettier also trims U+00A0 and U+3000.
                (false, false) => trim_end(line.trim_ascii_start()),
                (true, false) => trim_end(line),
                (false, true) => line.trim_ascii_start(),
            };
        }
        if self.prose_wrap == ProseWrap::Preserve {
            return raw_lines.into_iter().map(Words::line).collect();
        }
        let mut lines: Vec<Vec<&'c [u8]>> = Vec::new();
        for (index, line) in raw_lines.iter().enumerate() {
            let words = split_with_single_space(line, kind);
            match lines.last_mut() {
                Some(last)
                    if index > 0
                        && !raw_lines[index - 1].is_empty()
                        && !words.is_empty()
                        // A backslash at the end of a line in double quotes stays there, with the blank it escapes.
                        && !(kind == Kind::QuoteDouble && last.last().is_some_and(|word| matches!(word.last(), Some(b'\\' | b' ' | b'\t')))) =>
                {
                    last.extend(words);
                }
                _ => lines.push(words),
            }
        }
        join_words(lines, self.prose_wrap)
    }

    /// `getBlockValueLineContents`. `item_column` is the zero-based column of the item that contains `node`, if any.
    fn block_value_line_contents(
        &self,
        node: &Node<'a>,
        item_column: Option<u32>,
        is_last_descendant: bool,
    ) -> Vec<Words<'a>> {
        if node.position.start.line == node.position.end.line {
            return Vec::new();
        }
        // Skip the line with the `>` or `|`.
        let source = self.source(node);
        let content = match strings::index_of_char_usize(source, b'\n') {
            Some(newline) => &source[newline + 1..],
            None => return Vec::new(),
        };
        if content.is_empty() {
            return Vec::new();
        }
        let leading_space_count = match node.indent {
            // `/^(?<leadingSpace> *)[^\n\r ]/m`
            None => strings::split(content, b"\n")
                .find_map(|line| {
                    let spaces = line.iter().take_while(|&&b| b == b' ').count();
                    (spaces < line.len()).then_some(spaces)
                })
                .unwrap_or(usize::MAX),
            Some(indent) => match item_column {
                Some(column) => column.saturating_add(indent) as usize,
                None => (indent as usize).saturating_sub(1),
            },
        };
        // Only strip spaces. Prettier strips `leading_space_count` characters from every line, spaces or not.
        let raw_lines: Vec<&'a [u8]> = strings::split(content, b"\n")
            .map(|line| {
                let spaces = line.iter().take(leading_space_count);
                &line[spaces.take_while(|&&b| b == b' ').count()..]
            })
            .collect();

        let lines: Vec<Words<'a>> = if self.prose_wrap == ProseWrap::Preserve
            || node.kind == Kind::BlockLiteral
        {
            raw_lines.iter().map(|&line| Words::line(line)).collect()
        } else {
            let mut lines: Vec<Vec<&'a [u8]>> = Vec::new();
            for (index, line) in raw_lines.iter().enumerate() {
                let words =
                    match self.flavor == Flavor::Oxfmt && text::starts_with_white_space(line) {
                        // A more-indented line isn't folded, so oxfmt leaves it unchanged.
                        true => vec![*line],
                        false => split_with_single_space(line, node.kind),
                    };
                // Prettier tests the array, which is coerced to its words joined by commas.
                let is_whitespace_at = |word: Option<&&[u8]>, at_start: bool| {
                    word.is_some_and(|word| match at_start {
                        true => text::starts_with_white_space(word),
                        false => strings::trim_js_whitespace_end(word).len() < word.len(),
                    })
                };
                match lines.last_mut() {
                    Some(last)
                        if index > 0
                            && !words.is_empty()
                            && !raw_lines[index - 1].is_empty()
                            && !is_whitespace_at(words.first(), true)
                            && !is_whitespace_at(last.first(), true)
                            && !is_whitespace_at(last.last(), false) =>
                    {
                        last.extend(words);
                    }
                    _ => lines.push(words),
                }
            }
            // No whitespace at the end of a line: a word that ends with whitespace is merged with the next word.
            let mut merged: Vec<Words<'a>> = Vec::with_capacity(lines.len());
            for words in lines {
                let needs_merging = words
                    .iter()
                    .rev()
                    .skip(1)
                    .any(|word| strings::trim_js_whitespace_end(word).len() < word.len());
                if !needs_merging && self.prose_wrap != ProseWrap::Never {
                    merged.push(Words::Slices(words));
                    continue;
                }
                // In Prettier, the trailing empty lines of a scalar that keeps them are lines with one empty word at
                // this point. So it doesn't recognize the last one as the line break that ends the scalar, and it
                // prints one line too many.
                if words.is_empty() && node.chomping == Chomping::Keep {
                    merged.push(Words::None);
                    continue;
                }
                if self.prose_wrap == ProseWrap::Never {
                    merged.push(Words::Joined(words.join(&b" "[..])));
                    continue;
                }
                // The words are adjacent in the source, separated by one space, so merging them only extends the
                // slice.
                let mut slices: Vec<&'a [u8]> = Vec::with_capacity(words.len());
                for word in words {
                    match slices.last_mut() {
                        Some(last) if strings::trim_js_whitespace_end(last).len() < last.len() => {
                            let start = last.as_ptr().addr() - self.text.as_ptr().addr();
                            *last = &self.text[start..start + last.len() + 1 + word.len()];
                        }
                        _ => slices.push(word),
                    }
                }
                merged.push(Words::Slices(slices));
            }
            merged
        };

        // `removeUnnecessaryTrailingNewlines`
        let mut lines = lines;
        if node.chomping == Chomping::Keep {
            if (content.ends_with(b"\n") || self.flavor == Flavor::Oxfmt)
                && lines.last().is_some_and(Words::is_empty)
            {
                lines.pop();
            }
            return lines;
        }
        // Spaces past the indentation are part of the value. Prettier treats a line of only spaces as empty.
        let has_no_text = |words: &Words<'a>| match words {
            Words::None => true,
            Words::One(word) => word.is_empty(),
            Words::Slices(words) => words.iter().all(|word| word.is_empty()),
            Words::Joined(text) => text.is_empty(),
        };
        let trailing_newline_count = lines
            .iter()
            .rev()
            .take_while(|words| has_no_text(words))
            .count();
        let removed = match trailing_newline_count {
            0 => 0,
            // One stays as the next empty line.
            count if count >= 2 && !is_last_descendant => count - 1,
            count => count,
        };
        lines.truncate(lines.len() - removed);
        lines
    }

    /// `printBlock`
    fn print_block(&mut self, node: &'t Node<'a>, is_last_descendant: bool) {
        let mut item = self.parent(node);
        while let Some(it) =
            item.filter(|it| !matches!(it.kind, Kind::MappingItem | Kind::SequenceItem))
        {
            item = self.parent(it);
        }
        let item_column = item.map(|it| it.position.start.column.saturating_sub(1));
        self.out.text(if node.kind == Kind::BlockFolded {
            b">"
        } else {
            b"|"
        });
        if let Some(indent) = node.indent {
            self.out.text(indent.to_string().as_bytes());
        }
        match node.chomping {
            Chomping::Clip => {}
            Chomping::Keep => self.out.token("+"),
            Chomping::Strip => self.out.token("-"),
        }
        let lines = self.block_value_line_contents(node, item_column, is_last_descendant);
        if let Some(comment) = node.indicator_comment {
            // The empty line after it is content. Prettier prints it twice.
            if !lines.is_empty() {
                self.suppress_next_empty_line(comment);
            }
            // oxfmt doesn't count it when it checks whether the `|` fits after the key.
            if self.flavor == Flavor::Oxfmt {
                self.out.start_line_suffix();
            }
            self.out.token(" ");
            // That line is in the value.
            self.suppress_next_empty_line(comment);
            self.print(comment, false);
            if self.flavor == Flavor::Oxfmt {
                self.out.end_line_suffix();
            }
        }
        match node.indent {
            None => {
                self.out.start_indent(IndentCommand::Dedent);
                self.start_align(self.tab_width);
            }
            // The indentation indicator is relative to the item. Prettier keeps the lines in their original columns, so
            // if the item moves, the value changes or the output isn't valid YAML.
            Some(indent) if item_column.is_some() => {
                self.out.start_indent(IndentCommand::Dedent);
                self.start_align(indent);
            }
            Some(indent) => {
                self.out.start_indent(IndentCommand::DedentToRoot);
                self.start_align(indent.saturating_sub(1));
            }
        }
        let ends_file = self.ends_file(node, is_last_descendant);
        let out = &mut *self.out;
        let literal_line = |out: &mut Elements| {
            out.line(Line::Literal);
            out.break_parent();
        };
        for (index, words) in lines.iter().enumerate() {
            if index == 0 {
                out.hard_line();
            }
            words.write_fill(out);
            // Trailing spaces and tabs are part of the value. Prettier drops them from the last line, because the hard
            // line after the scalar trims them (prettier#19764).
            if words.ends_with_space_or_tab() {
                out.keep_trailing_whitespace();
            }
            if index + 1 != lines.len() {
                match words.is_empty() {
                    true => out.hard_line(),
                    false => {
                        out.start_indent(IndentCommand::MarkAsRoot);
                        literal_line(out);
                        out.end_indent();
                    }
                }
            } else if ends_file {
                out.start_indent(IndentCommand::DedentToRoot);
                match words.is_empty() {
                    true => out.hard_line(),
                    false => literal_line(out),
                }
                out.end_indent();
            }
        }
        out.end_indent();
        out.end_indent();
    }

    /// `printFlowMapping` and `printFlowSequence`
    fn print_flow_mapping(&mut self, node: &'t Node<'a>, is_last_descendant: bool) {
        let is_mapping = node.kind == Kind::FlowMapping;
        // `{{ a }}` is a placeholder of Helm, Jinja or Mustache, and `{ { a } }` isn't.
        let source = self.source(node);
        if source.starts_with(b"{{") && source.ends_with(b"}}") {
            self.has_placeholder = true;
            return self.out.text(source);
        }
        let bracket_spacing = match is_mapping && !node.children.is_empty() && self.bracket_spacing
        {
            true => Line::Space,
            false => Line::Soft,
        };
        let tree = self.tree;
        let is_last_item_empty_mapping_item = node.children.last().is_some_and(|last| {
            let last = self.node(last);
            last.kind == Kind::FlowMappingItem
                && tree
                    .items(last.children)
                    .all(|child| is_empty_node(self.node(child)))
        });
        self.out.text(if is_mapping { b"{" } else { b"[" });
        self.start_align(self.tab_width);
        self.out.line(bracket_spacing);
        if let Some((comment, _)) = self
            .comment_in_brackets
            .take_if(|(_, start)| *start == node.position.start.offset)
        {
            self.suppress_next_empty_line(comment);
            self.print(comment, false);
            self.out.hard_line();
        }
        for id in tree.items(node.children) {
            let child = self.node(id);
            self.print(id, is_last_descendant && child.next.is_none());
            // In oxfmt, the items between the brackets are either all on one line or each on its own line.
            if self.flavor == Flavor::Oxfmt
                && child.kind == Kind::FlowMappingItem
                && self
                    .first_child(child)
                    .and_then(|key| self.first_child(key))
                    .is_some_and(|key| {
                        key.trailing_comment.is_some()
                            || (matches!(
                                key.kind,
                                Kind::Plain | Kind::QuoteDouble | Kind::QuoteSingle
                            ) && key.position.start.line != key.position.end.line)
                    })
            {
                self.out.break_parent();
            }
            let Some(next) = child.next else {
                break;
            };
            self.out.token(",");
            self.out.line(Line::Space);
            if child.position.start.line != self.node(next).position.start.line
                && self.has_next_empty_line(child)
            {
                self.out.line(Line::Soft);
            }
        }
        if self.trailing_comma {
            self.out.start_if_break(0);
            self.out.token(",");
            self.out.otherwise();
            self.out.end_if_break();
        }
        if !node.end_comments.is_empty() {
            self.out.hard_line();
            self.print_comments(node.end_comments);
        }
        self.out.end_indent();
        if !is_last_item_empty_mapping_item {
            self.out.line(bracket_spacing);
        }
        self.out.text(if is_mapping { b"}" } else { b"]" });
    }

    /// `isAbsolutelyPrintedAsSingleLineNode`
    fn is_absolutely_printed_as_single_line(&self, node: Option<&Node<'a>>) -> bool {
        let Some(node) = node else {
            return true;
        };
        match node.kind {
            Kind::Plain | Kind::QuoteSingle | Kind::QuoteDouble => {}
            Kind::Alias => return true,
            _ => return false,
        }
        if self.prose_wrap == ProseWrap::Preserve {
            return node.position.start.line == node.position.end.line;
        }
        // A backslash at the end of a line: `/\\$/m`
        let source = self.source(node);
        if source.ends_with(b"\\") || strings::contains(source, b"\\\n") {
            return false;
        }
        // Some lines in quotes aren't joined. Prettier prints what follows without indentation, which can't be parsed.
        if node.kind != Kind::Plain
            && node.position.start.line != node.position.end.line
            && let [_, content @ .., _] = source
            && self.flow_scalar_line_contents(node.kind, content).len() > 1
        {
            return false;
        }
        let value = scalar_source(node.kind, source);
        match self.prose_wrap {
            ProseWrap::Never => !strings::contains_char(&value, b'\n'),
            _ => strings::index_of_any(&value, b"\n ").is_none(),
        }
    }

    /// Prettier treats a key as the last descendant whenever its pair is. So it ends a scalar in a key that keeps its
    /// line breaks the way it ends one at the end of the file, with an extra line break. `key_depth` prevents that.
    #[inline]
    fn print_key(&mut self, key: Id, is_last_descendant: bool) {
        self.key_depth += 1;
        self.print(key, is_last_descendant);
        self.key_depth -= 1;
    }

    /// True if a scalar inside `node` spans several lines.
    fn has_multiline_scalar(&self, node: Option<&Node<'a>>) -> bool {
        let tree = self.tree;
        let mut pending: Vec<Id> = node.map_or(Vec::new(), |it| tree.items(it.children).collect());
        while let Some(id) = pending.pop() {
            let node = self.node(id);
            if matches!(
                node.kind,
                Kind::Plain | Kind::QuoteDouble | Kind::QuoteSingle
            ) && node.position.start.line != node.position.end.line
            {
                return true;
            }
            pending.extend(tree.items(node.children));
        }
        false
    }

    /// `printMappingItem`
    fn print_mapping_item(&mut self, node: &'t Node<'a>, is_last_descendant: bool) {
        let (Some(key_id), Some(value_id), 2) = (
            node.children.first(),
            node.children.last(),
            node.children.len(),
        ) else {
            return;
        };
        let (key, value) = (self.node(key_id), self.node(value_id));
        let parent = self.parent(node);
        let (is_empty_key, is_empty_value) = (is_empty_node(key), is_empty_node(value));
        if is_empty_key && is_empty_value {
            return self.out.token(": ");
        }
        let (key_content, value_content) = (self.first_child(key), self.first_child(value));
        // In oxfmt a comment after the value's `[` or `{` stays inside the brackets. Prettier treats it as a comment
        // after the key.
        let mut key_comment = key_content.and_then(|it| it.trailing_comment);
        if self.flavor == Flavor::Oxfmt
            && let (Some(comment), Some(value)) = (key_comment, value_content)
            && matches!(value.kind, Kind::FlowMapping | Kind::FlowSequence)
            && !value.children.is_empty()
            && value.position.start.offset < self.node(comment).position.start.offset
        {
            self.comment_in_brackets = Some((comment, value.position.start.offset));
            key_comment = None;
        }
        // `needsSpaceInFrontOfMappingValue`
        let space_before_colon: &[u8] = if key_content.is_some_and(|it| it.kind == Kind::Alias) {
            b" "
        } else {
            b""
        };

        // U+FEFF at the start of the file is a byte order mark, and that's where Prettier puts it.
        let would_be_byte_order_mark = node.position.start.offset == self.start_of_content
            && key_content.is_some_and(|it| self.source(it).starts_with(text::BOM));

        if is_empty_value {
            if node.kind == Kind::FlowMappingItem
                && parent.is_some_and(|it| it.kind == Kind::FlowMapping)
            {
                return self.print_key(key_id, is_last_descendant);
            }
            let is_in_set = parent
                .and_then(|it| it.tag)
                .is_some_and(|tag| self.node(tag).is_set_tag);
            if node.kind == Kind::MappingItem
                && self.is_absolutely_printed_as_single_line(key_content)
                && key_content.is_none_or(|it| it.trailing_comment.is_none())
                && !is_in_set
                && !would_be_byte_order_mark
            {
                self.print_key(key_id, is_last_descendant);
                self.out.text(space_before_colon);
                return self.out.token(":");
            }
            self.out.token("? ");
            self.start_align(2);
            self.print_key(key_id, is_last_descendant);
            return self.out.end_indent();
        }

        if is_empty_key {
            self.out.token(": ");
            self.start_align(2);
            self.print(value_id, is_last_descendant);
            return self.out.end_indent();
        }

        // An explicit key.
        if !value.leading_comments.is_empty()
            || !is_inline_node(key_content)
            || would_be_byte_order_mark
        {
            self.out.token("? ");
            self.start_align(2);
            self.print_key(key_id, is_last_descendant);
            self.out.end_indent();
            self.out.hard_line();
            let tree = self.tree;
            for comment in tree.items(value.leading_comments) {
                self.print(comment, false);
                self.out.hard_line();
            }
            self.out.token(": ");
            self.start_align(2);
            self.print(value_id, is_last_descendant);
            return self.out.end_indent();
        }

        let has_no_comments_before_or_in = |content: Option<&Node<'a>>| {
            content.is_none_or(|it| it.leading_comments.is_empty() && it.middle_comments.is_empty())
        };
        let key_has_no_comments = has_no_comments_before_or_in(key_content)
            && key_comment.is_none()
            && key.end_comments.is_empty();
        // `isSingleLineNode`
        let is_single_line_key = key_content.is_none_or(|it| match it.kind {
            Kind::Plain | Kind::QuoteDouble | Kind::QuoteSingle => {
                it.position.start.line == it.position.end.line
            }
            Kind::Alias => true,
            _ => false,
        });

        // On one line.
        if is_single_line_key
            && key_has_no_comments
            && has_no_comments_before_or_in(value_content)
            // In oxfmt the comments after a value don't affect where it's placed.
            && (value.end_comments.is_empty() || self.flavor == Flavor::Oxfmt)
            && self.is_absolutely_printed_as_single_line(value_content)
            && self.is_absolutely_printed_as_single_line(key_content)
        {
            self.print_key(key_id, is_last_descendant);
            self.out.text(space_before_colon);
            self.out.token(": ");
            if value.end_comments.is_empty() {
                return self.print(value_id, is_last_descendant);
            }
            self.start_align(self.tab_width);
            self.print(value_id, is_last_descendant);
            return self.out.end_indent();
        }

        // Writes the colon and whatever goes between it and the value. Both are printed as part of the value.
        let is_block_collection = |it: &Node<'a>| matches!(it.kind, Kind::Mapping | Kind::Sequence);
        let has_end_comments = !value.end_comments.is_empty();
        let flavor = self.flavor;
        let write_colon = |out: &mut Elements| {
            out.text(space_before_colon);
            out.token(":");
            if has_end_comments
                && value_content.is_some_and(|it| {
                    matches!(it.kind, Kind::FlowMapping | Kind::FlowSequence)
                        && it.children.is_empty()
                })
            {
                out.token(" ");
            } else if value_content.is_some_and(|it| !it.leading_comments.is_empty())
                || (has_end_comments
                    && flavor == Flavor::Prettier
                    && value_content.is_some_and(|it| !is_block_collection(it)))
                || (parent.is_some_and(|it| it.kind == Kind::Mapping || flavor == Flavor::Oxfmt)
                    && key_comment.is_some()
                    && is_inline_node(value_content))
                || value_content.is_some_and(|it| {
                    is_block_collection(it) && it.tag.is_none() && it.anchor.is_none()
                })
            {
                out.hard_line();
            } else if value_content.is_some() {
                out.line(Line::Space);
            } else if value.trailing_comment.is_some() {
                out.token(" ");
            }
        };

        // `conditionalGroup`
        self.out.start_group(Group {
            is_conditional: true,
            ..Group::default()
        });
        // A key that's guaranteed to be on one line is implicit, no matter how long it is.
        if self.is_absolutely_printed_as_single_line(key_content) && key_has_no_comments {
            self.print_key(key_id, is_last_descendant);
            self.start_align(self.tab_width);
            write_colon(self.out);
            self.print(value_id, is_last_descendant);
            self.out.end_indent();
            return self.out.end_group();
        }

        // Explicit if the key breaks, implicit otherwise. A line break in a scalar in a pair in `{ }` doesn't break
        // any group around the pair, so Prettier prints an implicit key that spans several lines, which can't be
        // parsed.
        let should_break = self.has_multiline_scalar(key_content);
        self.last_group_id += 1;
        let group_id = self.last_group_id;
        self.out.start_group(Group {
            should_break,
            ..Group::default()
        });
        self.out.start_if_break(0);
        self.out.token("? ");
        self.out.otherwise();
        self.out.end_if_break();
        self.out.start_group(Group {
            id: group_id,
            should_break,
            ..Group::default()
        });
        self.start_align(2);
        self.print_key(key_id, is_last_descendant);
        self.out.end_indent();
        self.out.end_group();
        self.out.end_group();

        // `ifBreak([hardline, ": ", align(2, value)], align(tabWidth, [colon, value]), { groupId })`. The value is
        // written only once. If it were in both branches, a mapping in a mapping would be written four times, and so
        // on.
        self.out.start_if_break(group_id);
        self.out.hard_line();
        self.out.token(": ");
        self.out.otherwise();
        self.out.end_if_break();
        self.out
            .start_indent(IndentCommand::Align(Alignment::IfBreak {
                group_id,
                broken: 2,
                flat: self.tab_width,
            }));
        self.out.start_if_break(group_id);
        self.out.otherwise();
        write_colon(self.out);
        self.out.end_if_break();
        self.print(value_id, is_last_descendant);
        self.out.end_indent();
        self.out.end_group();
    }
}
