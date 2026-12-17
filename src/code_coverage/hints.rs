use bun_core::strings;
use bun_sema::check::spans::{LanguageVariant, skip_trivia, token_end};

use crate::positions::Positions;
use crate::tree::Tree;
use crate::{Syntax, with_tree};

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Hint {
    Next,
    If,
    Else,
}

/// The comments that leave code out of the report. Each has the meaning that it has for the tool it names.
#[derive(Default)]
pub(crate) struct Hints {
    pub(crate) ignores_file: bool,
    /// By the start of the node.
    nodes: Vec<(u32, Hint)>,
    /// Whole lines, sorted and apart from each other.
    ranges: Vec<(u32, u32)>,
}

fn is_in_word(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

/// The word that `text` starts with, and what follows the white space after it.
fn split_word(text: &[u8]) -> (&[u8], &[u8]) {
    let (word, rest) = text.split_at(text.iter().take_while(|&&it| is_in_word(it)).count());
    (word, rest.trim_ascii_start())
}

fn start_of_next_node(text: &[u8], token: u32) -> u32 {
    let end = token_end(text, token as usize, LanguageVariant::Standard);
    match text.get(token as usize..end).unwrap_or_default() {
        b"else" | b"?" | b":" | b"&&" | b"||" | b"??" | b"&&=" | b"||=" | b"??=" | b"=" | b"=>"
        | b"," => skip_trivia(text, end) as u32,
        _ => token,
    }
}

/// In a language that only a plugin knows. The tools that the comments name search the text too.
fn find_comments(positions: &Positions<'_>) -> impl Iterator<Item = [u32; 4]> {
    let text = positions.text;
    let mut blocks: [(&[u8], &[u8], u32); 3] =
        [(b"/*", b"*/", 0), (b"<!--", b"-->", 0), (b"###", b"###", 0)];
    let mut start = 0;
    core::iter::from_fn(move || {
        loop {
            start += strings::index_of_any(&text[start as usize..], b"*/#-")? as u32 + 1;
            let (before, rest) = text.split_at(start as usize);
            let mut block = (blocks.iter_mut().find(|it| before.ends_with(it.0)))
                .filter(|_| !before.ends_with(b"//*") && !before.ends_with(b"####"));
            if let Some((_, last, at)) = block.as_mut().filter(|it| it.2 < start) {
                *at = strings::index_of(rest, last).map_or(u32::MAX, |it| start + it as u32);
            }
            let end_of_line = || positions.line(positions.line_of(start)).end;
            let (first, end) = match (block.filter(|it| it.2 < u32::MAX), before) {
                (Some((first, last, at)), _) => (first.len() as u32, *at + last.len() as u32),
                (_, [.., b'/', b'/']) => (2, end_of_line()),
                (_, [.., b'#']) => (1, end_of_line()),
                _ => continue,
            };
            return Some([start - first, start, end, text.len() as u32]);
        }
    })
}

impl Hints {
    pub(crate) fn of(tree: &Tree<'_>, positions: &Positions<'_>) -> Hints {
        let mut comments =
            (tree.comments.iter()).map(|it| [it.start, it.start + 2, it.end, it.next_token]);
        Hints::find(&mut comments, positions)
    }

    /// In any language.
    pub(crate) fn of_file(syntax: Syntax, file: &Positions<'_>) -> Hints {
        let mut found = Hints::find(&mut find_comments(file), file);
        if (found.ignores_lines() || found.ignores_file) && syntax.loader.is_javascript_like() {
            with_tree(syntax, file.text, |it| found = Hints::of(it, file));
        }
        found
    }

    /// A plugin drops comments, and breaks lines in other places.
    pub(crate) fn take_lines_from(&mut self, file: Hints) {
        self.ranges = file.ranges;
    }

    fn find(comments: &mut dyn Iterator<Item = [u32; 4]>, positions: &Positions<'_>) -> Hints {
        let (mut hints, text) = (Hints::default(), positions.text);
        let (mut first_of_ignored_lines, mut last_for_node) = (None, 0);
        for [start, inside, end, next_token] in comments {
            let inside = text.get(inside as usize..end as usize);
            let inside = strings::trim_left(inside.unwrap_or_default(), b" \t\r\n*!");
            let (tool, rest) = split_word(inside.strip_prefix(b"node:").unwrap_or(inside));
            let is_for_node = inside.starts_with(b"node:");
            let ((true, b"coverage") | (false, b"istanbul" | b"c8" | b"v8")) = (is_for_node, tool)
            else {
                continue;
            };
            let (what, rest) = match split_word(rest) {
                (b"ignore", rest) => split_word(rest),
                (b"disable", rest) if is_for_node => (&b"start"[..], rest),
                (b"enable", rest) if is_for_node => (&b"stop"[..], rest),
                _ => continue,
            };
            let line = positions.line_of(start);
            let lines = bun_core::fmt::parse_int::<u32>(split_word(rest).0, 10).ok();
            let hint = match what {
                b"next" if tool == b"istanbul" || tool == b"v8" && lines.is_none() => Hint::Next,
                b"if" => Hint::If,
                b"else" => Hint::Else,
                b"next" => {
                    let around = positions.line(line);
                    let before = text[around.start as usize..start as usize].trim_ascii_end();
                    let after = text.get(end as usize..around.end as usize);
                    let is_last = || after.unwrap_or_default().trim_ascii_start().is_empty();
                    let last = positions.line_of(end) + lines.unwrap_or(1) as usize;
                    match is_for_node {
                        true if !before.is_empty() || !is_last() => {
                            hints.ignore_lines(line + 1, last, positions)
                        }
                        false if before.iter().rev().any(|&it| is_in_word(it)) => {
                            hints.ignore_lines(line, line, positions)
                        }
                        _ => hints.ignore_lines(line, last, positions),
                    }
                    if is_for_node {
                        last_for_node = last.max(last_for_node);
                    }
                    continue;
                }
                b"start" => {
                    first_of_ignored_lines.get_or_insert(line);
                    continue;
                }
                b"stop" | b"end" => {
                    if is_for_node {
                        last_for_node = 0;
                    }
                    if let Some(next) = hints.ranges.last_mut().filter(|_| tool != b"istanbul") {
                        let end = positions.start_of_line(line.max(last_for_node) + 1);
                        next.1 = next.1.min(end);
                    }
                    let first = first_of_ignored_lines.take().unwrap_or(line);
                    hints.ignore_lines(first, line, positions);
                    continue;
                }
                b"file" => {
                    hints.ignores_file = true;
                    continue;
                }
                _ => continue,
            };
            (hints.nodes).push((start_of_next_node(text, next_token), hint));
        }
        if let Some(first) = first_of_ignored_lines {
            hints.ignore_lines(first, positions.line_count(), positions);
        }
        hints
    }

    fn ignore_lines(&mut self, first: usize, last: usize, positions: &Positions<'_>) {
        let mut start = positions.start_of_line(first);
        let mut end = positions.start_of_line(last + 1);
        while let Some(before) = self.ranges.pop_if(|it| start <= it.1) {
            (start, end) = (start.min(before.0), end.max(before.1));
        }
        self.ranges.push((start, end));
    }

    #[inline]
    pub(crate) fn has(&self, node: u32, hint: Hint) -> bool {
        let first = self.nodes.partition_point(|it| it.0 < node);
        let mut hints = self.nodes[first..].iter().take_while(|it| it.0 == node);
        hints.any(|it| it.1 == hint)
    }

    pub(crate) fn ignores_nodes(&self) -> bool {
        !self.nodes.is_empty()
    }

    pub(crate) fn ignores_lines(&self) -> bool {
        !self.ranges.is_empty()
    }

    pub(crate) fn ignores_line_at(&self, offset: u32) -> bool {
        let after = self.ranges.partition_point(|it| it.0 <= offset);
        after > 0 && offset < self.ranges[after - 1].1
    }
}
