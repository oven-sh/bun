//! Descriptions are Markdown. They're parsed as Markdown and printed the way prettier-plugin-jsdoc prints them.

use super::embedded::{format_embedded_js, format_embedded_language, is_js_ts_lang};
use super::line_buffer::LineBuffer;
use super::markers::{ListMarker, list_marker};
use super::normalize::{append_trailing_dot, capitalize_first, touches_word};
use super::text::{lines, parse_index, push_number, push_spaces, trim_start_matches};
use super::wrap::{format_table_block, wrap_paragraph, wrap_plain_paragraphs};
use crate::markdown::ast::{Kind, Node, NodeId, ReferenceType, Tree};
use crate::options::{FormatOptions, LineWrappingStyle};
use crate::stack::Stack;
use crate::text::first_char;
use bun_core::strings;
use std::borrow::Cow;

type Bytes<'a> = Cow<'a, [u8]>;

// ───────────────────────────── detecting Markdown ─────────────────────────────

/// True if `text` contains anything other than paragraphs of plain text.
fn needs_markdown_parsing(text: &[u8]) -> bool {
    // A hard line break.
    if strings::contains(text, b"  \n") {
        return true;
    }
    let len = text.len();
    let at = |i: usize| text.get(i).copied();
    for (i, &byte) in text.iter().enumerate() {
        let is_line_start = i == 0 || text[i - 1] == b'\n';
        match byte {
            b'~' | b'\\' | b'<' => return true,
            b'*' | b'_' => {
                let next = at(i + 1).unwrap_or(b' ');
                let prev = if i > 0 { text[i - 1] } else { b' ' };
                // With spaces on both sides it's a multiplication sign, unless it starts a line, where it can start a
                // list item.
                if !next.is_ascii_whitespace()
                    || !prev.is_ascii_whitespace()
                    || (byte == b'*'
                        && is_line_start
                        && list_marker(&text[i..]) == Some(ListMarker::Unordered))
                {
                    return true;
                }
            }
            b'[' => {
                if at(i + 1) == Some(b'^') {
                    return true;
                }
                // `[text](url)` or `[text][ref]` on one line.
                let mut has_content = false;
                for (j, &byte) in text
                    .iter()
                    .enumerate()
                    .skip(i + 1)
                    .take_while(|it| *it.1 != b'\n')
                {
                    if byte == b']' {
                        if has_content && matches!(at(j + 1), Some(b'(' | b'[')) {
                            return true;
                        }
                        break;
                    }
                    has_content |= !byte.is_ascii_whitespace();
                }
            }
            b' ' | b'#' | b'>' | b'-' | b'0'..=b'9' | b'|' | b'+' if is_line_start => {
                // True after an empty line or at the start of the text. Only there can an indented code block start, or
                // a list that starts at a number other than 1.
                let is_block_start = i == 0
                    || (i >= 2 && text[i - 2] == b'\n')
                    || (i >= 3 && text[i - 2] == b' ' && text[i - 3] == b'\n');
                let spaces = text[i..].iter().take_while(|&&byte| byte == b' ').count();
                if spaces >= 4 && is_block_start {
                    return true;
                }
                let start = i + spaces;
                match at(start) {
                    Some(b'#' | b'>') => return true,
                    Some(b'0'..=b'9') => match list_marker(&text[start..]) {
                        Some(ListMarker::LegacyOrdered) => return true,
                        Some(ListMarker::Ordered { starts_at_one })
                            if is_block_start || starts_at_one =>
                        {
                            return true;
                        }
                        _ => {}
                    },
                    Some(b'|') => {
                        // A table row starts and ends with a pipe.
                        let line_end = strings::index_of_char_usize(&text[start..], b'\n')
                            .map_or(len, |at| start + at);
                        let line = text[start + 1..line_end].trim_ascii_end();
                        if line.ends_with(b"|") {
                            return true;
                        }
                    }
                    Some(b'-' | b'+' | b'*')
                        if list_marker(&text[start..]) == Some(ListMarker::Unordered) =>
                    {
                        return true;
                    }
                    _ => {}
                }
            }
            b'`' if text[i..].starts_with(b"```") => return true,
            _ => {}
        }
    }
    false
}

// ───────────────────────────── preprocessing ─────────────────────────────

/// Prefix of the placeholder that replaces a `{@link ...}` while the text is parsed. It looks like a word.
const PLACEHOLDER_PREFIX: &[u8] = b"\x02JDLNK";

/// Replaces the spaces of `[a](<b c>)` while lines are wrapped: with a line break there it's no link.
const UNBREAKABLE_SPACE: u8 = 0x03;

pub(super) fn may_have_fence(text: &[u8]) -> bool {
    strings::contains(text, b"```") || strings::contains(text, b"~~~")
}

/// For each line of `text`, true if it's in a fenced code block, below the opening fence.
fn fenced_lines(text: &[u8]) -> impl Iterator<Item = bool> {
    let mut tree = Tree::default();
    if may_have_fence(text) {
        crate::markdown::parse_plain(text, &mut tree);
    }
    let mut blocks = tree.nodes;
    blocks.retain(|it| {
        // Indented by four spaces, a fence starts other kinds of code.
        matches!(it.kind, Kind::Code | Kind::InlineCode)
            && matches!(
                text[it.start as usize..].trim_ascii_start(),
                [b'`', b'`', b'`', ..] | [b'~', b'~', b'~', ..]
            )
    });
    let mut next_line = 0;
    strings::split(text, b"\n").map(move |line| {
        let start = next_line;
        next_line += line.len() as u32 + 1;
        let opened = &blocks[..blocks.partition_point(|it| it.start < start)];
        opened.last().is_some_and(|it| start < it.end)
    })
}

/// Rewrites `text` line by line. `change` appends a line's replacement and returns true, or returns false to keep the
/// line.
fn map_lines<'a>(
    text: &'a [u8],
    mut change: impl FnMut(usize, &'a [u8], &mut Vec<u8>) -> bool,
) -> Bytes<'a> {
    let mut result = Vec::with_capacity(text.len());
    let mut has_changed = false;
    for (index, line) in lines(text).enumerate() {
        if index > 0 {
            result.push(b'\n');
        }
        match change(index, line, &mut result) {
            true => has_changed = true,
            false => result.extend_from_slice(line),
        }
    }
    if has_changed {
        Cow::Owned(result)
    } else {
        Cow::Borrowed(text)
    }
}

/// True if `test` holds for a line of `text` outside fenced code.
pub(super) fn any_line_outside_fences(text: &[u8], test: impl Fn(&[u8]) -> bool) -> bool {
    (lines(text).zip(fenced_lines(text))).any(|(line, is_fenced)| !is_fenced && test(line))
}

/// [`fenced_lines`], also below a fence that four spaces hide from Markdown. Empty if there's no fence.
pub(super) fn fenced_lines_at_any_indent(text: &[u8]) -> Vec<bool> {
    if !may_have_fence(text) {
        return Vec::new();
    }
    let trimmed = strings::split(text, b"\n").map(strings::trim_unicode_whitespace);
    let trimmed = super::text::join(trimmed, b"\n");
    (fenced_lines(text).zip(fenced_lines(&trimmed)))
        .map(|(as_written, trimmed)| as_written || trimmed)
        .collect()
}

/// `1- foo` becomes `1. foo`.
fn normalize_legacy_ordered_list_markers(text: &[u8]) -> Bytes<'_> {
    map_lines(text, |_, line, out| {
        let trimmed = strings::trim_unicode_whitespace_start(line);
        let digits = trimmed
            .iter()
            .take_while(|byte| byte.is_ascii_digit())
            .count();
        if digits == 0
            || digits >= 5
            || trimmed.get(digits) != Some(&b'-')
            || !matches!(trimmed.get(digits + 1), Some(b' ' | b'\t' | b'|'))
        {
            return false;
        }
        let rest = strings::trim_unicode_whitespace_start(&trimmed[digits + 1..]);
        if rest.is_empty() {
            return false;
        }
        out.extend_from_slice(&line[..line.len() - trimmed.len() + digits]);
        out.extend_from_slice(b". ");
        out.extend_from_slice(rest);
        true
    })
}

/// `* ` at the start of a line becomes `- `, which can't be emphasis.
fn convert_star_list_markers(text: &[u8]) -> Bytes<'_> {
    if !strings::contains(text, b"* ") {
        return Cow::Borrowed(text);
    }
    map_lines(text, |_, line, out| {
        let trimmed = strings::trim_unicode_whitespace_start(line);
        let Some(after_star) = trimmed.strip_prefix(b"* ") else {
            return false;
        };
        out.extend_from_slice(&line[..line.len() - trimmed.len()]);
        out.extend_from_slice(b"- ");
        out.extend_from_slice(after_star);
        true
    })
}

/// Both of the above, except in fenced code.
fn normalize_list_markers(text: &[u8]) -> Bytes<'_> {
    let ordered = normalize_legacy_ordered_list_markers(text);
    let changed = convert_star_list_markers(&ordered);
    if *changed == *text {
        return Cow::Borrowed(text);
    }
    // A fence behind `1- ` only opens a block in the changed text.
    let lines = (lines(text).zip(lines(&changed)).zip(fenced_lines(&changed)))
        .map(|((written, changed), is_fenced)| if is_fenced { written } else { changed });
    Cow::Owned(super::text::join(lines, b"\n"))
}

/// Replaces each `{@link ...}` with a placeholder of the same length. Also returns the links that were replaced.
fn protect_jsdoc_links(text: &[u8]) -> (Bytes<'_>, Vec<&[u8]>) {
    if !strings::contains(text, b"{@") {
        return (Cow::Borrowed(text), Vec::new());
    }
    let mut result = Vec::with_capacity(text.len());
    let mut placeholders = Vec::new();
    let len = text.len();
    let mut i = 0;
    while i < len {
        if !text[i..].starts_with(b"{@") {
            result.push(text[i]);
            i += 1;
            continue;
        }
        let start = i;
        let mut depth = 1;
        i += 2;
        while i < len && depth > 0 {
            match text[i] {
                b'{' => depth += 1,
                b'}' => depth -= 1,
                _ => {}
            }
            i += 1;
        }
        while i < len && matches!(text[i], b'.' | b',' | b';' | b':' | b'!' | b'?') {
            i += 1;
        }
        let placeholder_start = result.len();
        result.extend_from_slice(PLACEHOLDER_PREFIX);
        push_number(&mut result, placeholders.len());
        result.resize(result.len().max(placeholder_start + i - start), 0x01);
        placeholders.push(&text[start..i]);
    }
    (Cow::Owned(result), placeholders)
}

fn restore_placeholders(text: Vec<u8>, placeholders: &[&[u8]]) -> Vec<u8> {
    if placeholders.is_empty() || !strings::contains(&text, PLACEHOLDER_PREFIX) {
        return text;
    }
    let mut result = Vec::with_capacity(text.len());
    let mut rest = &text[..];
    while let Some(at) = strings::index_of(rest, PLACEHOLDER_PREFIX) {
        let after = &rest[at + PLACEHOLDER_PREFIX.len()..];
        let digits = after
            .iter()
            .take_while(|byte| byte.is_ascii_digit())
            .count();
        match parse_index(&after[..digits])
            .filter(|_| digits > 0)
            .and_then(|index| placeholders.get(index))
        {
            Some(original) => {
                result.extend_from_slice(&rest[..at]);
                result.extend_from_slice(original);
                let padding = after[digits..]
                    .iter()
                    .take_while(|&&byte| byte == 0x01)
                    .count();
                rest = &after[digits + padding..];
            }
            None => {
                result.extend_from_slice(&rest[..at + 1]);
                rest = &rest[at + 1..];
            }
        }
    }
    result.extend_from_slice(rest);
    result
}

/// `__text__` becomes `**text**`, `*text*` becomes `_text_`.
pub(super) fn normalize_markdown_emphasis(text: &[u8]) -> Bytes<'_> {
    if !strings::contains(text, b"__") && !strings::contains_char(text, b'*') {
        return Cow::Borrowed(text);
    }
    let (protected, placeholders) = protect_jsdoc_links(text);
    let fenced = fenced_lines_at_any_indent(&protected);
    let mut without_code = protected.to_vec();
    for (line, is_fenced) in without_code.split_mut(|it| *it == b'\n').zip(fenced) {
        let markers = line.iter_mut().filter(|it| matches!(it, b'*' | b'_'));
        markers.filter(|_| is_fenced).for_each(|it| *it = b'x');
    }
    let mut tree = Tree::default();
    if crate::markdown::parse_plain(&without_code, &mut tree).is_none() {
        return Cow::Borrowed(text);
    }
    let mut bytes = protected.into_owned();
    let spans = |kind| {
        let nodes = tree.nodes.iter().filter(move |it| it.kind == kind);
        nodes.map(|it| (it.start as usize, it.end as usize))
    };
    for (start, end) in spans(Kind::Strong) {
        if let Some([a @ b'_', b, .., c, d]) = bytes.get_mut(start..end) {
            (*a, *b, *c, *d) = (b'*', b'*', b'*', b'*');
        }
    }
    for (start, end) in spans(Kind::Emphasis) {
        // Two in a row are strong emphasis.
        let touches_underscore = bytes[..start].ends_with(b"_") || bytes[end..].starts_with(b"_");
        if !touches_underscore
            && !touches_word(&bytes, start, end)
            && let [opening @ b'*', content @ .., closing] = &mut bytes[start..end]
            && !content.starts_with(b"_")
            && !content.ends_with(b"_")
        {
            (*opening, *closing) = (b'_', b'_');
        }
    }
    Cow::Owned(restore_placeholders(bytes, &placeholders))
}

// ───────────────────────────── inline content ─────────────────────────────

struct Serializer<'a> {
    tree: &'a Tree,
    /// The text that was parsed.
    source: &'a [u8],
    max_width: usize,
    capitalize: bool,
    description_with_dot: bool,
    prefer_code_fences: bool,
    text_of: TextOf,
    wrapping: LineWrappingStyle,
    format_options: &'a FormatOptions,
    stack: &'a Stack,
}

impl<'a> Serializer<'a> {
    fn node(&self, id: NodeId) -> Option<&'a Node> {
        self.tree.get(id)
    }

    fn str(&self, string: crate::markdown::ast::Str) -> &'a [u8] {
        self.tree.str(self.source, string)
    }

    fn collect_children(&self, id: NodeId, out: &mut Vec<u8>, inside_link: bool) {
        if !self.stack.has_room() {
            return;
        }
        for child in self.tree.children(id) {
            self.collect_inline(child, out, inside_link);
        }
    }

    fn inline_text_of_children(&self, id: NodeId) -> Vec<u8> {
        let mut out = Vec::new();
        self.collect_children(id, &mut out, false);
        out
    }

    /// `](url "title")`
    fn push_destination(&self, node: &Node, out: &mut Vec<u8>) {
        out.extend_from_slice(b"](");
        let start = out.len();
        out.extend_from_slice(self.str(node.value));
        if out[start..].trim_ascii_start().starts_with(b"<") {
            strings::replace_char_in_place(&mut out[start..], b' ', UNBREAKABLE_SPACE);
        }
        if !node.second.is_null() {
            out.extend_from_slice(b" \"");
            out.extend_from_slice(self.str(node.second));
            out.push(b'"');
        }
        out.push(b')');
    }

    /// `][label]`
    fn push_reference(&self, node: &Node, out: &mut Vec<u8>) {
        out.push(b']');
        match node.reference_type {
            ReferenceType::Collapsed => out.extend_from_slice(b"[]"),
            ReferenceType::Full | ReferenceType::Shortcut => {
                out.push(b'[');
                out.extend_from_slice(self.str(if node.value.is_null() {
                    node.identifier
                } else {
                    node.value
                }));
                out.push(b']');
            }
        }
    }

    /// Appends inline content in its printed form.
    fn collect_inline(&self, id: NodeId, out: &mut Vec<u8>, inside_link: bool) {
        let Some(node) = self.node(id) else {
            return;
        };
        // An escaped end is decoded, so that `write_formatted` leaves the comment as it is.
        if node.kind == Kind::Text {
            let start = out.len();
            crate::markdown::unescape(self.str(node.value), out);
            if strings::contains(&out[start.saturating_sub(1)..], b"*/") {
                return;
            }
            out.truncate(start);
        }
        let wrapped = |marker: &[u8], out: &mut Vec<u8>| {
            out.extend_from_slice(marker);
            self.collect_children(id, out, inside_link);
            out.extend_from_slice(marker);
        };
        match node.kind {
            Kind::Text | Kind::Html => out.extend_from_slice(self.str(node.value)),
            Kind::Emphasis if touches_word(self.source, node.start as usize, node.end as usize) => {
                wrapped(b"*", out);
            }
            Kind::Emphasis => wrapped(b"_", out),
            Kind::Strong => wrapped(b"**", out),
            Kind::Delete => wrapped(b"~~", out),
            Kind::InlineCode => {
                let value = self.str(node.value);
                let delimiter_len = crate::markdown::code_span_fence_len(value, node);
                let is_space_or_newline = |byte: Option<&u8>| matches!(byte, Some(b' ' | b'\n'));
                let needs_padding = value.starts_with(b"`")
                    || value.ends_with(b"`")
                    || (is_space_or_newline(value.first())
                        && is_space_or_newline(value.last())
                        && value.iter().any(|byte| !matches!(byte, b' ' | b'\n')));
                out.resize(out.len() + delimiter_len, b'`');
                if needs_padding {
                    out.push(b' ');
                }
                out.extend_from_slice(value);
                if needs_padding {
                    out.push(b' ');
                }
                out.resize(out.len() + delimiter_len, b'`');
            }
            // A link in the text of a link.
            Kind::Link if inside_link => self.collect_children(id, out, true),
            Kind::Link => {
                out.push(b'[');
                self.collect_children(id, out, true);
                self.push_destination(node, out);
            }
            Kind::LinkReference => {
                out.push(b'[');
                self.collect_children(id, out, inside_link);
                self.push_reference(node, out);
            }
            Kind::Image => {
                out.extend_from_slice(b"![");
                out.extend_from_slice(self.str(node.third));
                self.push_destination(node, out);
            }
            Kind::ImageReference => {
                out.extend_from_slice(b"![");
                out.extend_from_slice(self.str(node.third));
                self.push_reference(node, out);
            }
            Kind::Break => out.push(b' '),
            Kind::FootnoteReference => {
                out.extend_from_slice(b"[^");
                out.extend_from_slice(self.str(node.identifier));
                out.push(b']');
            }
            // For anything else, just the text inside it.
            _ => self.collect_children(id, out, inside_link),
        }
    }

    // ───────────────────────────── blocks ─────────────────────────────

    /// Pushes the lines of an already wrapped paragraph.
    fn push_paragraph_lines(&self, paragraph: &[u8], indent: usize, lines: &mut LineBuffer) {
        let count = strings::count_char(paragraph, b'\n') + 1;
        for (index, line) in strings::split(paragraph, b"\n").enumerate() {
            let mut line = Cow::Borrowed(line);
            if indent == 0 && self.capitalize && index == 0 {
                line = Cow::Owned(capitalize_first(&line).into_owned());
            }
            if self.description_with_dot && index + 1 == count && !(indent > 0 && line.is_empty()) {
                line = Cow::Owned(append_trailing_dot(&line).into_owned());
            }
            let out = lines.begin_line();
            if !line.is_empty() {
                push_spaces(out, indent);
            }
            out.extend_from_slice(&line);
        }
    }

    fn wrap_and_push(
        &self,
        text: &[u8],
        indent: usize,
        first_line_offset: usize,
        lines: &mut LineBuffer,
    ) {
        let mut paragraph = LineBuffer::new();
        wrap_paragraph(
            text,
            self.max_width.saturating_sub(indent),
            first_line_offset,
            0,
            &mut paragraph,
        );
        self.push_paragraph_lines(&paragraph.into_bytes(), indent, lines);
    }

    /// Writes the children of `id`, with empty lines between blocks.
    fn serialize_children(
        &self,
        id: NodeId,
        indent: usize,
        first_paragraph_offset: usize,
        lines: &mut LineBuffer,
    ) {
        let children: Vec<NodeId> = self.tree.children(id).collect();
        let kind = |index: usize| children.get(index).and_then(|&child| self.tree.kind(child));
        let mut i = 0;
        while i < children.len() {
            // The parser treats a `<div>` in a sentence as the start of an HTML block. A run of paragraphs and such
            // HTML is really one paragraph.
            if matches!(kind(i), Some(Kind::Paragraph | Kind::Html)) {
                let mut has_html = kind(i) == Some(Kind::Html);
                let mut run_end = i + 1;
                loop {
                    match kind(run_end) {
                        Some(Kind::Paragraph) => {}
                        Some(Kind::Html)
                            if self
                                .node(children[run_end])
                                .is_some_and(|html| is_inline_html(self.str(html.value))) =>
                        {
                            has_html = true;
                        }
                        _ => break,
                    }
                    run_end += 1;
                }
                if has_html && run_end - i > 1 {
                    if i > 0 && !lines.last_is_empty() {
                        lines.push_empty();
                    }
                    let mut merged: Vec<u8> = Vec::new();
                    for &child in &children[i..run_end] {
                        if !merged.is_empty() && !merged.ends_with(b" ") {
                            merged.push(b' ');
                        }
                        match self.node(child) {
                            Some(html) if html.kind == Kind::Html => merged.extend_from_slice(
                                strings::trim_unicode_whitespace(self.str(html.value)),
                            ),
                            _ => merged.extend_from_slice(strings::trim_unicode_whitespace(
                                &self.inline_text_of_children(child),
                            )),
                        }
                    }
                    self.wrap_and_push(
                        &merged,
                        indent,
                        if i == 0 { first_paragraph_offset } else { 0 },
                        lines,
                    );
                    i = run_end;
                    continue;
                }
            }
            if i > 0 && kind(i).is_some_and(is_block_kind) && !lines.last_is_empty() {
                lines.push_empty();
            }
            self.serialize_node(
                children[i],
                indent,
                if i == 0 { first_paragraph_offset } else { 0 },
                lines,
            );
            i += 1;
        }
    }

    fn serialize_node(
        &self,
        id: NodeId,
        indent: usize,
        first_paragraph_offset: usize,
        lines: &mut LineBuffer,
    ) {
        if !self.stack.has_room() {
            return;
        }
        let Some(node) = self.node(id) else {
            return;
        };
        match node.kind {
            Kind::Root => self.serialize_children(id, indent, 0, lines),
            Kind::Paragraph => {
                self.serialize_paragraph(id, node, indent, first_paragraph_offset, lines)
            }
            Kind::Heading => {
                if !lines.is_empty() && !lines.last_is_empty() {
                    lines.push_empty();
                }
                let text = self.inline_text_of_children(id);
                let out = lines.begin_line();
                out.resize(out.len() + node.number as usize, b'#');
                out.push(b' ');
                out.extend_from_slice(&text);
            }
            Kind::List => self.serialize_list(id, node, indent, lines),
            // Items are written with their list. A thematic break is dropped.
            Kind::ListItem | Kind::ThematicBreak => {}
            Kind::Code => self.serialize_code(node, lines),
            Kind::Blockquote => {
                for (index, child) in self.tree.children(id).enumerate() {
                    if index > 0 {
                        lines.push_empty();
                    }
                    let mut inner = LineBuffer::new();
                    self.serialize_node(child, 0, 0, &mut inner);
                    for line in strings::split(&inner.into_bytes(), b"\n") {
                        let out = lines.begin_line();
                        out.extend_from_slice(if line.is_empty() { b">" } else { b"> " });
                        out.extend_from_slice(line);
                    }
                }
            }
            Kind::Definition => {
                let out = lines.begin_line();
                let start = out.len();
                out.push(b'[');
                out.extend_from_slice(self.str(if node.third.is_null() {
                    node.identifier
                } else {
                    node.third
                }));
                out.extend_from_slice(b"]:");
                let written = self.source[node.start as usize..].strip_prefix(&out[start..]);
                let url = self.str(node.value);
                out.extend(match written.map(<[u8]>::trim_ascii_start) {
                    Some([b'<', ..]) => [b" <", url, b">"].concat(),
                    _ => [b" ", url].concat(),
                });
            }
            Kind::Html => {
                for line in super::text::lines(self.str(node.value)) {
                    lines.push(line);
                }
            }
            _ => {
                let mut text = Vec::new();
                self.collect_inline(id, &mut text, false);
                if !text.is_empty() {
                    lines.push(text);
                }
            }
        }
    }

    fn serialize_paragraph(
        &self,
        id: NodeId,
        node: &Node,
        indent: usize,
        first_line_offset: usize,
        lines: &mut LineBuffer,
    ) {
        let raw = self
            .source
            .get(node.start as usize..node.end as usize)
            .unwrap_or_default();
        if self.serialize_pipe_prefixed_paragraph(raw, indent, lines) {
            return;
        }
        // Each part that ends with a hard line break gets its own line.
        if self
            .tree
            .children(id)
            .any(|child| self.tree.kind(child) == Some(Kind::Break))
        {
            let mut segment: Vec<u8> = Vec::new();
            for child in self.tree.children(id) {
                if self.tree.kind(child) != Some(Kind::Break) {
                    self.collect_inline(child, &mut segment, false);
                    continue;
                }
                let text = match indent == 0 && self.capitalize && lines.is_empty() {
                    true => {
                        capitalize_first(strings::trim_unicode_whitespace(&segment)).into_owned()
                    }
                    false => strings::trim_unicode_whitespace(&segment).to_vec(),
                };
                let out = lines.begin_line();
                push_spaces(out, indent);
                out.extend_from_slice(&text);
                out.push(b'\\');
                segment.clear();
            }
            if !strings::is_all_unicode_whitespace(&segment) {
                let out = lines.begin_line();
                push_spaces(out, indent);
                out.extend_from_slice(strings::trim_unicode_whitespace(&segment));
            }
            return;
        }
        if self.wrapping == LineWrappingStyle::Balance {
            let effective_width = self.max_width.saturating_sub(indent);
            let original_lines: Vec<&[u8]> = super::text::lines(raw)
                .map(strings::trim_unicode_whitespace)
                .filter(|line| !line.is_empty())
                .collect();
            if original_lines.len() > 1
                && original_lines
                    .iter()
                    .all(|line| strings::element_length_utf8_into_utf16(line) <= effective_width)
            {
                for (index, line) in original_lines.iter().enumerate() {
                    let mut line = Cow::Borrowed(*line);
                    if index == 0 && self.capitalize {
                        line = Cow::Owned(capitalize_first(&line).into_owned());
                    }
                    if index + 1 == original_lines.len() && self.description_with_dot {
                        line = Cow::Owned(append_trailing_dot(&line).into_owned());
                    }
                    let out = lines.begin_line();
                    push_spaces(out, indent);
                    out.extend_from_slice(&line);
                }
                return;
            }
        }
        self.wrap_and_push(
            &self.inline_text_of_children(id),
            indent,
            first_line_offset,
            lines,
        );
    }

    /// Writes a paragraph that contains table rows but wasn't parsed as a table. Returns false without writing anything
    /// if `raw` isn't such a paragraph.
    fn serialize_pipe_prefixed_paragraph(
        &self,
        raw: &[u8],
        indent: usize,
        lines: &mut LineBuffer,
    ) -> bool {
        let is_row = |line: &[u8]| {
            let trimmed = strings::trim_unicode_whitespace_start(line);
            trimmed.starts_with(b"|") && trimmed.ends_with(b"|") && trimmed.len() > 2
        };
        let raw_lines: Vec<&[u8]> = super::text::lines(raw).collect();
        if !raw_lines.iter().any(|line| is_row(line)) {
            return false;
        }
        let mut index = 0;
        let mut emitted_segment = false;
        loop {
            while raw_lines
                .get(index)
                .is_some_and(|line| strings::is_all_unicode_whitespace(line))
            {
                index += 1;
            }
            let Some(first) = raw_lines.get(index) else {
                return true;
            };
            if emitted_segment && !lines.last_is_empty() {
                lines.push_empty();
            }
            let is_table = is_row(first);
            let start = index;
            while raw_lines
                .get(index)
                .is_some_and(|line| is_row(line) == is_table)
            {
                index += 1;
            }
            let segment = &raw_lines[start..index];
            if is_table {
                for line in format_table_block(segment) {
                    let out = lines.begin_line();
                    if !line.is_empty() {
                        push_spaces(out, indent);
                    }
                    out.extend_from_slice(&line);
                }
            } else {
                let parts: Vec<&[u8]> = segment
                    .iter()
                    .map(|line| strings::trim_unicode_whitespace(line))
                    .filter(|line| !line.is_empty())
                    .collect();
                if parts.is_empty() {
                    continue;
                }
                let mut paragraph = LineBuffer::new();
                wrap_paragraph(
                    &parts.join(&b" "[..]),
                    self.max_width.saturating_sub(indent),
                    0,
                    0,
                    &mut paragraph,
                );
                for (index, line) in strings::split(&paragraph.into_bytes(), b"\n").enumerate() {
                    let out = lines.begin_line();
                    push_spaces(out, indent);
                    match indent == 0 && self.capitalize && index == 0 {
                        true => out.extend_from_slice(&capitalize_first(line)),
                        false => out.extend_from_slice(line),
                    }
                }
            }
            emitted_segment = true;
        }
    }

    fn serialize_list(&self, id: NodeId, list: &Node, indent: usize, lines: &mut LineBuffer) {
        let mut counter = if list.ordered {
            list.number as usize
        } else {
            1
        };
        for item in self
            .tree
            .children(id)
            .filter(|&item| self.tree.kind(item) == Some(Kind::ListItem))
        {
            let mut marker = b"- ".to_vec();
            if list.ordered {
                marker.clear();
                push_number(&mut marker, counter);
                marker.extend_from_slice(b". ");
                counter += 1;
            }
            let marker_width = marker.len();
            for (child_index, child) in self.tree.children(item).enumerate() {
                let kind = self.tree.kind(child);
                if child_index == 0 {
                    for (line_index, line) in strings::split(
                        &self.serialize_node_for_list_item(child, marker_width, true),
                        b"\n",
                    )
                    .enumerate()
                    {
                        let out = lines.begin_line();
                        if line_index == 0 {
                            push_spaces(out, indent);
                            out.extend_from_slice(&marker);
                            match self.capitalize {
                                true => out.extend_from_slice(&capitalize_first(line)),
                                false => out.extend_from_slice(line),
                            }
                        } else if !line.is_empty() {
                            push_spaces(out, indent);
                            // A paragraph comes indented.
                            if kind != Some(Kind::Paragraph) {
                                push_spaces(out, marker_width);
                            }
                            out.extend_from_slice(line);
                        }
                    }
                    continue;
                }
                if kind.is_some_and(is_block_kind) && !lines.last_is_empty() {
                    lines.push_empty();
                }
                match kind {
                    Some(Kind::Definition) => self.serialize_node(child, 0, 0, lines),
                    // A nested list lines up under the item's content.
                    Some(Kind::List) => {
                        let nested_indent =
                            indent + marker_width + if indent == 0 { 0 } else { marker_width };
                        self.serialize_node(child, nested_indent, 0, lines);
                    }
                    _ => {
                        for line in strings::split(
                            &self.serialize_node_for_list_item(child, marker_width, false),
                            b"\n",
                        ) {
                            let out = lines.begin_line();
                            if !line.is_empty() {
                                push_spaces(out, indent + marker_width);
                                out.extend_from_slice(line);
                            }
                        }
                    }
                }
            }
        }
    }

    /// Formats a child of a list item. In the first paragraph, every line but the first is indented by the marker's
    /// width.
    fn serialize_node_for_list_item(
        &self,
        id: NodeId,
        marker_width: usize,
        is_first_child: bool,
    ) -> Vec<u8> {
        let mut buffer = LineBuffer::new();
        match self.tree.kind(id) {
            Some(Kind::Paragraph) => {
                let continuation_indent = if is_first_child { marker_width } else { 0 };
                wrap_paragraph(
                    &self.inline_text_of_children(id),
                    self.max_width,
                    0,
                    continuation_indent,
                    &mut buffer,
                );
            }
            _ => self.serialize_node(id, 0, 0, &mut buffer),
        }
        buffer.into_bytes()
    }

    fn serialize_code(&self, code: &Node, lines: &mut LineBuffer) {
        if !lines.is_empty() && !lines.last_is_empty() {
            lines.push_empty();
        }
        let value = self.str(code.value);
        let lang = (!code.second.is_null()).then(|| self.str(code.second));
        let width = self.max_width.saturating_sub(4);
        let formatted: Bytes<'_> = match lang {
            Some(lang) if !is_js_ts_lang(lang) => {
                format_embedded_language(lang, value, width, self.format_options)
            }
            _ => format_embedded_js(value, width, self.format_options),
        }
        .map_or(Cow::Borrowed(value), Cow::Owned);
        let rest = self.source.get(code.start as usize..).unwrap_or_default();
        let before = self.tree.kind(code.previous);
        // Without the fence, the next run would take the code for text, or such lines for list items.
        let needs_fence = || {
            matches!(rest.first(), Some(b'`' | b'~'))
                && (self.text_of == TextOf::Tag
                    || matches!(
                        before,
                        None | Some(Kind::List | Kind::ThematicBreak | Kind::Code)
                    ))
                || matches!(convert_star_list_markers(&formatted), Cow::Owned(_))
                || matches!(
                    normalize_legacy_ordered_list_markers(&formatted),
                    Cow::Owned(_)
                )
        };
        if lang.is_some_and(|lang| !lang.is_empty()) || self.prefer_code_fences || needs_fence() {
            // As written: the node has the escapes resolved.
            let info = lang
                .and_then(|_| strings::split(rest, b"\n").next())
                .map_or(&[][..], |line| {
                    let is_fence = |c| line.first().is_some_and(|&it| c == char::from(it));
                    strings::trim_unicode_whitespace(trim_start_matches(line, is_fence))
                });
            let unit = match strings::contains_char(info, b'`') {
                true => b'~',
                false => b'`',
            };
            let closing_lines = (super::text::lines(&formatted).map(<[u8]>::trim_ascii))
                .filter(|line| line.iter().all(|&byte| byte == unit));
            let longest = closing_lines.map(<[u8]>::len).max().unwrap_or(0);
            let fence = vec![unit; (longest + 1).max(3)];
            lines.push([&fence[..], info].concat());
            for line in super::text::lines(&formatted) {
                lines.push(line);
            }
            lines.push(fence);
            return;
        }
        // Without a language it's indented by exactly four spaces.
        let min_indent = super::text::lines(&formatted)
            .filter(|line| !strings::is_all_unicode_whitespace(line))
            .map(|line| line.len() - strings::trim_unicode_whitespace_start(line).len())
            .min()
            .unwrap_or(0);
        for line in super::text::lines(&formatted) {
            let out = lines.begin_line();
            if !line.is_empty() {
                out.extend_from_slice(b"    ");
                out.extend_from_slice(line.get(min_indent..).unwrap_or(line));
            }
        }
    }
}

/// True if `html` starts with a tag that has a name.
fn is_inline_html(html: &[u8]) -> bool {
    let Some(rest) = strings::trim_unicode_whitespace(html).strip_prefix(b"<") else {
        return false;
    };
    let Some(tag_end) = strings::index_of_char_usize(rest, b'>') else {
        return false;
    };
    let name = trim_start_matches(&rest[..tag_end], |c| c == '/');
    first_char(name).is_some_and(|(c, _)| !c.is_ascii_whitespace() && c != '/')
}

fn is_block_kind(kind: Kind) -> bool {
    matches!(
        kind,
        Kind::Paragraph
            | Kind::Heading
            | Kind::List
            | Kind::Code
            | Kind::Blockquote
            | Kind::ThematicBreak
            | Kind::Definition
            | Kind::Html
    )
}

#[derive(Copy, Clone, PartialEq)]
pub(super) enum TextOf {
    Comment,
    Tag,
}

/// Wraps `text` into lines of at most `max_width` columns. The first line gets `tag_string_length` fewer.
pub(super) fn format_description(
    text: &[u8],
    max_width: usize,
    tag_string_length: usize,
    text_of: TextOf,
    format_options: &FormatOptions,
    stack: &Stack,
) -> Vec<u8> {
    if strings::is_all_unicode_whitespace(text) {
        return Vec::new();
    }
    let jsdoc_options = format_options.jsdoc.as_ref();
    let capitalize =
        text_of == TextOf::Comment && jsdoc_options.is_some_and(|it| it.capitalize_descriptions);
    let description_with_dot = jsdoc_options.is_some_and(|it| it.description_with_dot);
    let wrapping = jsdoc_options.map_or(LineWrappingStyle::Greedy, |it| it.line_wrapping_style);

    if tag_string_length == 0 && !needs_markdown_parsing(text) {
        let result = wrap_plain_paragraphs(text, max_width, wrapping);
        if !capitalize && !description_with_dot {
            return result;
        }
        // Capitalize the first word of each paragraph and add the dot to its last line.
        let mut out = Vec::with_capacity(result.len() + 1);
        let mut iter = strings::split(&result, b"\n").peekable();
        let mut at_paragraph_start = true;
        let mut is_first = true;
        while let Some(line) = iter.next() {
            if !std::mem::take(&mut is_first) {
                out.push(b'\n');
            }
            let is_last_in_paragraph = iter.peek().is_none_or(|next| next.is_empty());
            let mut line = Cow::Borrowed(line);
            if capitalize && at_paragraph_start {
                line = Cow::Owned(capitalize_first(&line).into_owned());
            }
            at_paragraph_start = line.is_empty();
            if description_with_dot && is_last_in_paragraph {
                line = Cow::Owned(append_trailing_dot(&line).into_owned());
            }
            out.extend_from_slice(&line);
        }
        return out;
    }

    let text = normalize_list_markers(text);
    let (protected, placeholders) = protect_jsdoc_links(&text);
    let mut tree = Tree::default();
    let Some(root) = crate::markdown::parse_plain(&protected, &mut tree) else {
        return super::text::join(lines(&text).map(strings::trim_unicode_whitespace), b"\n");
    };
    let serializer = Serializer {
        tree: &tree,
        source: &protected,
        max_width,
        capitalize,
        description_with_dot,
        prefer_code_fences: jsdoc_options.is_some_and(|it| it.prefer_code_fences),
        text_of,
        wrapping,
        format_options,
        stack,
    };
    let mut lines = LineBuffer::new();
    serializer.serialize_children(root, 0, tag_string_length, &mut lines);
    let mut text = lines.into_bytes();
    strings::replace_char_in_place(&mut text, UNBREAKABLE_SPACE, b' ');
    restore_placeholders(text, &placeholders)
}
