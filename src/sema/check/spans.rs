//! End positions. The HIR stores a node's end, but not the end of a name, a keyword or a type
//! argument list, or the parentheses around a type. Those are found by scanning the source text
//! token by token, and only when an error is reported.

use super::Checker;
use crate::atom::{Atom, known};
use crate::bind::{FnOwner, MemberOwner};
use crate::hir::{
    CaseId, ClassId, EnumMemberId, ExportSpecId, ExprId, ExprKind, File, FileKind, FnBody, FnId,
    FnKind, IdList, ImportSpecId, MemberId, MemberKind, ModifierKind, Node, NodeData, ParamId,
    Part, PatElemId, PatId, PatPropId, PropId, PropKey, Span, Stmt, StmtId, StmtKind, TupleElemId,
    TypeNodeId, TypeParamId, VarDeclId, is_parenthesized,
};
use crate::program::FileId;
use crate::resolve::ScriptKind;
use bun_core::lexer;
use bun_core::strings::wtf8_byte_sequence_length;
use std::borrow::Cow;
use std::hint::cold_path;

// ───────────────────────────── the text ─────────────────────────────

/// `IsWhiteSpaceLike` for a non-ASCII character. Returns its length in bytes, or 0 if there's none
/// at `at`.
fn white_space_len(text: &[u8], at: usize) -> usize {
    match lexer::char_and_size(text, at) {
        (0x2028 | 0x2029, size) => size,
        (c @ 0x80.., size) if lexer::is_white_space_single_line(c) => {
            cold_path();
            size
        }
        _ => 0,
    }
}

/// `IsLineBreak` of the character at `at`.
pub(super) fn is_line_break_at(text: &[u8], at: usize) -> bool {
    match text.get(at) {
        Some(b'\n' | b'\r') => true,
        Some(0xE2) => {
            text.get(at + 1) == Some(&0x80) && matches!(text.get(at + 2), Some(0xA8 | 0xA9))
        }
        _ => false,
    }
}

#[inline]
fn line_break_candidates(word: u64) -> u64 {
    const ONES: u64 = 0x0101_0101_0101_0101;
    const HIGH_BITS: u64 = 0x80 * ONES;
    let low = word & !HIGH_BITS;
    let from_line_feed = low + (0x80 - 0x0A) * ONES;
    let past_carriage_return = low + (0x80 - 0x0E) * ONES;
    ((from_line_feed & !past_carriage_return) | word) & HIGH_BITS
}

#[inline]
fn index_of_line_break_byte(text: &[u8], mut at: usize) -> Option<usize> {
    while let Some(bytes) = text.get(at..at + 8) {
        let Ok(bytes) = <[u8; 8]>::try_from(bytes) else {
            break;
        };
        let word = u64::from_le_bytes(bytes);
        let mut candidates = line_break_candidates(word);
        while candidates != 0 {
            let shift = candidates.trailing_zeros() & !7;
            if matches!((word >> shift) as u8, b'\n' | b'\r' | 0xE2) {
                return Some(at + shift as usize / 8);
            }
            candidates &= candidates - 1;
        }
        at += 8;
    }
    let rest = text.get(at..)?;
    let found = rest
        .iter()
        .position(|byte| matches!(byte, b'\n' | b'\r' | 0xE2))?;
    Some(at + found)
}

/// `ComputeECMALineStarts`: the start of each line of `text`.
pub fn compute_ecma_line_starts(text: &[u8]) -> Vec<u32> {
    if bun_core::strings::index_of_char(text, b'\r').is_none()
        && (bun_core::strings::index_of_char(text, 0xE2).is_none()
            || !bun_core::strings::contains(text, "\u{2028}".as_bytes())
                && !bun_core::strings::contains(text, "\u{2029}".as_bytes()))
    {
        return bun_core::strings::line_starts(text);
    }
    let mut starts = vec![0u32];
    let (words, rest) = text.as_chunks::<8>();
    for (index, &bytes) in words.iter().enumerate() {
        let mut candidates = line_break_candidates(u64::from_le_bytes(bytes));
        while candidates != 0 {
            let at = index * 8 + candidates.trailing_zeros() as usize / 8;
            push_start_behind_line_break(text, at, &mut starts);
            candidates &= candidates - 1;
        }
    }
    for at in text.len() - rest.len()..text.len() {
        push_start_behind_line_break(text, at, &mut starts);
    }
    starts
}

/// The line and the column after `bytes`, which start at `line` and `column`. Both count from 0. The lines are those
/// of [`compute_ecma_line_starts`], and a column counts UTF-16 code units, as a source map does.
pub fn position_after((mut line, column): (u32, u32), bytes: &[u8]) -> (u32, u32) {
    let (mut line_start, mut at) = (None, 0);
    while let Some(found) = index_of_line_break_byte(bytes, at) {
        let len = line_break_len(bytes, found);
        if len > 0 {
            (line, line_start) = (line + 1, Some(found + len));
        }
        at = found + len.max(1);
    }
    match line_start {
        Some(start) => (
            line,
            bun_core::strings::utf8_lossy_len_utf16(&bytes[start..]),
        ),
        None => (
            line,
            column + bun_core::strings::utf8_lossy_len_utf16(bytes),
        ),
    }
}

/// True for a byte of a name, a keyword or a number. A declaration map has a segment where a run of them starts and
/// where it ends, so what marks the names of a declaration file and what writes its map have to agree on it.
#[inline]
pub fn is_part_of_word(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$' | 0x80..)
}

#[inline]
fn push_start_behind_line_break(text: &[u8], at: usize, starts: &mut Vec<u32>) {
    match line_break_len(text, at) {
        0 => {}
        len => starts.push((at + len) as u32),
    }
}

/// How far after `at` the next line starts, if the byte there ends a line. 0: it doesn't, or it's the `\r` of `\r\n`.
#[inline]
fn line_break_len(text: &[u8], at: usize) -> usize {
    match text[at] {
        b'\n' => 1,
        b'\r' if text.get(at + 1) != Some(&b'\n') => 1,
        // 0xE2 starts U+2028 and U+2029, which end a line too.
        0xE2 if is_line_break_at(text, at) => 3,
        _ => 0,
    }
}

/// `strings.TrimLeftFunc(line, stringutil.IsWhiteSpaceLike)`
fn trim_white_space_left(mut line: &[u8]) -> &[u8] {
    loop {
        let len = match line.first() {
            Some(b' ' | b'\t' | 0x0B | 0x0C | b'\n' | b'\r') => 1,
            _ => white_space_len(line, 0),
        };
        match len {
            0 => return line,
            _ => line = &line[len..],
        }
    }
}

/// `stripLeadingJSDocComment`
fn strip_leading_jsdoc_comment(line: &[u8]) -> &[u8] {
    let line = trim_white_space_left(line);
    trim_white_space_left(line.strip_prefix(b"*").unwrap_or(line))
}

/// `GetTextOfNode` for the node of `hir` whose text without trivia is `start..end`.
pub(super) fn text_of_node_at<'h>(hir: &'h File, start: u32, end: u32) -> Cow<'h, [u8]> {
    let text = hir.text.get(start as usize..end as usize);
    match hir.is_in_jsdoc(start) {
        true => normalize_jsdoc_type_source_text(text.unwrap_or_default()),
        false => Cow::Borrowed(text.unwrap_or_default()),
    }
}

/// `normalizeJSDocTypeSourceText`: the text of a node in a JSDoc type. No line keeps its indentation or its `*`.
pub fn normalize_jsdoc_type_source_text(text: &[u8]) -> Cow<'_, [u8]> {
    let starts = compute_ecma_line_starts(text);
    if starts.len() == 1 {
        return Cow::Borrowed(strip_leading_jsdoc_comment(text));
    }
    let mut result = Vec::with_capacity(text.len());
    for (i, &line_start) in starts.iter().enumerate() {
        if i > 0 {
            result.push(b'\n');
        }
        let line_end = line_end(text, line_start as usize);
        result.extend_from_slice(strip_leading_jsdoc_comment(
            &text[line_start as usize..line_end],
        ));
    }
    Cow::Owned(result)
}

/// End of the line that contains `at`, before its line break.
pub(crate) fn line_end(text: &[u8], mut at: usize) -> usize {
    while let Some(found) = index_of_line_break_byte(text, at) {
        if is_line_break_at(text, found) {
            return found;
        }
        at = found + 1;
    }
    text.len()
}

/// `SkipTrivia`: skips whitespace and comments starting at `at`.
pub fn skip_trivia(text: &[u8], at: usize) -> usize {
    skip_trivia_ex(text, at, false)
}

/// `SkipTriviaEx`. `stop_after_line_break` is `StopAfterLineBreak`.
pub(super) fn skip_trivia_ex(text: &[u8], mut at: usize, stop_after_line_break: bool) -> usize {
    loop {
        match text.get(at) {
            Some(&line_break @ (b'\n' | b'\r')) => {
                at += if line_break == b'\r' && text.get(at + 1) == Some(&b'\n') {
                    2
                } else {
                    1
                };
                if stop_after_line_break {
                    return at;
                }
            }
            Some(b' ' | b'\t' | 0x0B | 0x0C) => at += 1,
            Some(b'/') => match text.get(at + 1) {
                Some(b'/') => at = line_end(text, at + 2),
                Some(b'*') => {
                    at = bun_core::strings::index_of(&text[at + 2..], b"*/")
                        .map_or(text.len(), |end| at + end + 4);
                }
                _ => return at,
            },
            // `isShebangTrivia`, `scanShebangTrivia`
            Some(b'#') if at == 0 && text.starts_with(b"#!") => at = line_end(text, 2),
            Some(&b) if b >= 0x80 => match white_space_len(text, at) {
                0 => return at,
                len => at += len,
            },
            Some(_) => return at,
            None => return at.min(text.len()),
        }
    }
}

/// `GetLeadingCommentRanges`
pub(super) fn get_leading_comment_ranges(text: &[u8], pos: usize) -> Vec<(usize, usize)> {
    iterate_comment_ranges(text, pos, CommentSide::Leading)
}

/// `GetTrailingCommentRanges`
pub(super) fn get_trailing_comment_ranges(text: &[u8], pos: usize) -> Vec<(usize, usize)> {
    iterate_comment_ranges(text, pos, CommentSide::Trailing)
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum CommentSide {
    Leading,
    Trailing,
}

/// `iterateCommentRanges`: the spans of the comments that follow `pos`. A `//` comment extends to
/// its line break. Comments on `pos`'s line are trailing comments of the preceding token. They're
/// skipped unless `side` is `Trailing`, which also stops the scan at the end of that line.
fn iterate_comment_ranges(text: &[u8], mut pos: usize, side: CommentSide) -> Vec<(usize, usize)> {
    let mut ranges = Vec::new();
    let mut collecting = side == CommentSide::Trailing;
    if pos == 0 {
        collecting = true;
        // `isShebangTrivia`, `scanShebangTrivia`
        if text.starts_with(b"#!") {
            pos = line_end(text, 2);
        }
    }
    while let Some(&ch) = text.get(pos) {
        match ch {
            b'\r' | b'\n' => {
                pos += if ch == b'\r' && text.get(pos + 1) == Some(&b'\n') {
                    2
                } else {
                    1
                };
                if side == CommentSide::Trailing {
                    break;
                }
                collecting = true;
            }
            b'\t' | 0x0B | 0x0C | b' ' => pos += 1,
            b'/' if matches!(text.get(pos + 1), Some(b'/' | b'*')) => {
                let start = pos;
                pos = if text[pos + 1] == b'/' {
                    line_end(text, pos + 2)
                } else {
                    bun_core::strings::index_of(&text[pos + 2..], b"*/")
                        .map_or(text.len(), |end| pos + end + 4)
                };
                if collecting {
                    ranges.push((start, pos));
                }
            }
            _ => match white_space_len(text, pos) {
                0 => break,
                len => pos += len,
            },
        }
    }
    ranges
}

/// Start of the `//` comment that ends `line`.
fn line_comment_start(line: &[u8]) -> Option<usize> {
    let mut at = 0;
    while let Some(&c) = line.get(at) {
        match c {
            b'"' | b'\'' | b'`' => {
                at += 1;
                while let Some(&s) = line.get(at) {
                    at += 1;
                    if s == b'\\' {
                        at += 1;
                    } else if s == c {
                        break;
                    }
                }
            }
            b'/' if line.get(at + 1) == Some(&b'/') => return Some(at),
            b'/' if line.get(at + 1) == Some(&b'*') => {
                at = bun_core::strings::index_of(&line[at + 2..], b"*/").map(|end| at + end + 4)?;
            }
            _ => at += 1,
        }
    }
    None
}

/// Returns the end of the token before `pos` by scanning back over whitespace and comments. A
/// missing node is positioned there (`createMissingNode`).
pub fn skip_trivia_back(text: &[u8], pos: usize) -> usize {
    let mut at = pos.min(text.len());
    loop {
        let before = at;
        while at > 0 {
            let b = text[at - 1];
            if matches!(b, b'\n' | b'\r') {
                at -= 1;
                let line =
                    bun_core::strings::last_index_of_any(&text[..at], b"\n\r").map_or(0, |i| i + 1);
                if let Some(comment) = line_comment_start(&text[line..at]) {
                    at = line + comment;
                }
            } else if matches!(b, b' ' | b'\t' | 0x0B | 0x0C) {
                at -= 1;
            } else if b < 0x80 {
                break;
            } else if at >= 2 && white_space_len(text, at - 2) == 2 {
                at -= 2;
            } else if at >= 3 && white_space_len(text, at - 3) == 3 {
                at -= 3;
            } else {
                break;
            }
        }
        if matches!(text[..at], [.., b'*', b'/'])
            && let Some(open) = bun_core::strings::last_index_of(&text[..at - 2], b"/*")
        {
            cold_path();
            at = open;
        }
        if at == before {
            // `isShebangTrivia`: the first line of a file.
            let is_in_shebang = matches!(text, [b'#', b'!', ..])
                && bun_core::strings::index_of_any(&text[..at], b"\n\r").is_none();
            return if is_in_shebang { 0 } else { at };
        }
    }
}

/// `text` up to the end of its last token.
pub(super) fn trim_trivia_end(text: &[u8]) -> &[u8] {
    &text[..skip_trivia_back(text, text.len())]
}

/// Start of the token `token_text` that immediately precedes `at`, ignoring trivia. `None` if a
/// different token precedes it.
pub(crate) fn start_of_token_before(text: &[u8], at: u32, token_text: &[u8]) -> Option<u32> {
    let before = trim_trivia_end(&text[..(at as usize).min(text.len())]);
    before
        .ends_with(token_text)
        .then(|| (before.len() - token_text.len()) as u32)
}

/// The name or keyword that starts at `at`, possibly empty.
pub(super) fn word_at(text: &[u8], at: usize) -> &[u8] {
    text.get(at..ident_end(text, at)).unwrap_or_default()
}

/// True if `word` occurs at `at` as a whole word.
pub(super) fn is_word_at(text: &[u8], at: usize, word: &[u8]) -> bool {
    word_at(text, at) == word
}

/// Start of the word that ends at `end`. A non-ASCII character is part of it if `ident_end` accepts
/// it.
pub(super) fn word_start(text: &[u8], end: usize) -> usize {
    let end = end.min(text.len());
    let mut start = end;
    while start > 0 && is_identifier_part(text[start - 1]) {
        start -= 1;
    }
    while ident_end(text, start) < end {
        let blank = ident_end(text, start);
        start = (blank + wtf8_byte_sequence_length(text[blank]) as usize).min(end);
    }
    start
}

/// `scanIdentifierParts`
pub(super) fn ident_end(text: &[u8], at: usize) -> usize {
    lexer::scan_identifier_parts(text, at.min(text.len()))
}

/// `scanIdentifier`: like `ident_end`, but `at` is the start of a name, so the first character must
/// satisfy `IsIdentifierStart`.
pub(super) fn identifier_end(text: &[u8], at: usize) -> usize {
    let first = match text.get(at) {
        Some(b'\\') => lexer::peek_unicode_escape(text, at).map(|(ch, _)| ch),
        Some(0x80..) => Some(lexer::char_and_size(text, at).0),
        _ => None,
    };
    match first {
        Some(first) if !lexer::is_identifier_start(first as u32) => at,
        _ => ident_end(text, at),
    }
}

/// `GetErrorRangeForNode`: `SkipTrivia(text, errorNode.Pos())` for the error node whose tokens are
/// `start..end`. A single word is assumed to be an identifier. A caller that reports at a different
/// one-word node (a keyword, a type reference, a parameter) has to skip the trivia itself.
pub(super) fn start_of_error_range(hir: &File, start: u32, end: u32) -> u32 {
    if hir.jsdoc_asterisks.is_empty() {
        return start;
    }
    let (text, at) = (&hir.text[..], start as usize);
    let is_number = text.get(at).is_some_and(u8::is_ascii_digit);
    if !is_number && identifier_end(text, at) == end as usize {
        return start;
    }
    hir.skip_trivia_of_node_at(start)
}

/// `ident_end` for a name that may be private.
pub(super) fn word_end(text: &[u8], at: usize) -> usize {
    if text.get(at) == Some(&b'#') {
        ident_end(text, at + 1)
    } else {
        ident_end(text, at)
    }
}

/// `tokenValue` of the identifier `text`, with its escapes decoded.
pub fn unescaped_identifier(text: &[u8]) -> Cow<'_, [u8]> {
    if !bun_core::strings::contains_char(text, b'\\') {
        return Cow::Borrowed(text);
    }
    let mut value = Vec::with_capacity(text.len());
    let mut at = 0;
    while let Some(&byte) = text.get(at) {
        let escape = if byte == b'\\' {
            lexer::peek_unicode_escape(text, at)
        } else {
            None
        };
        match escape.and_then(|(ch, len)| Some((char::from_u32(ch as u32)?, len))) {
            Some((ch, len)) => {
                value.extend_from_slice(ch.encode_utf8(&mut [0; 4]).as_bytes());
                at += len;
            }
            None => {
                value.push(byte);
                at += 1;
            }
        }
    }
    Cow::Owned(value)
}

/// `scanString`, at the quote.
fn string_end(text: &[u8], at: usize) -> usize {
    let quote = text.get(at).copied();
    let mut end = at + 1;
    loop {
        match text.get(end).copied() {
            None => return text.len(),
            c if c == quote => return end + 1,
            Some(b'\\') => {
                end += if text.get(end + 1) == Some(&b'\r') && text.get(end + 2) == Some(&b'\n') {
                    3
                } else {
                    2
                };
            }
            // Unterminated.
            Some(b'\n' | b'\r') => return end,
            Some(_) => end += 1,
        }
    }
}

/// `scanString(jsxAttributeString)`: no escapes are recognized, and it may span line breaks.
fn jsx_string_end(text: &[u8], at: usize) -> usize {
    let quote = text.get(at).copied();
    let rest = text.get(at + 1..).unwrap_or_default();
    rest.iter()
        .position(|&c| Some(c) == quote)
        .map_or(text.len(), |end| at + end + 2)
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum TemplateTextEnd {
    /// `` ` ``, or the end of the file.
    Tail,
    /// `${`
    Substitution,
}

/// `scanTemplateAndSetTokenValue`, starting inside a template's text. Returns the end of the text,
/// past the `` ` `` or `${`.
pub(super) fn template_text(text: &[u8], mut at: usize) -> (usize, TemplateTextEnd) {
    loop {
        match text.get(at) {
            None => return (text.len(), TemplateTextEnd::Tail),
            Some(b'`') => return (at + 1, TemplateTextEnd::Tail),
            Some(b'$') if text.get(at + 1) == Some(&b'{') => {
                return (at + 2, TemplateTextEnd::Substitution);
            }
            Some(b'\\') => at += 2,
            Some(_) => at += 1,
        }
    }
}

/// `scanNumber`, and what `Scan` does for `0x`, `0b` and `0o`.
fn number_end(text: &[u8], start: usize) -> usize {
    let byte = |i: usize| text.get(i).copied().unwrap_or(0);
    let mut at = start;
    if byte(at) == b'0' && matches!(byte(at + 1) | 0x20, b'x' | b'b' | b'o') {
        let radix = byte(at + 1) | 0x20;
        let is_digit = |b: u8| match radix {
            b'x' => b.is_ascii_hexdigit(),
            b'b' => matches!(b, b'0' | b'1'),
            _ => matches!(b, b'0'..=b'7'),
        };
        at += 2;
        while is_digit(byte(at)) || byte(at) == b'_' {
            at += 1;
        }
        return if byte(at) == b'n' { at + 1 } else { at };
    }
    // `scanNumberFragment`
    let fragment = |mut i: usize| {
        while byte(i).is_ascii_digit() || byte(i) == b'_' {
            i += 1;
        }
        i
    };
    let mut has_leading_zero = false;
    if byte(at) == b'0' {
        at += 1;
        if byte(at) == b'_' {
            at = fragment(start);
        } else {
            let digits = at;
            let mut is_octal = true;
            while byte(at).is_ascii_digit() {
                is_octal &= byte(at) <= b'7';
                at += 1;
            }
            if at > digits {
                if is_octal {
                    return at;
                }
                has_leading_zero = true;
            }
        }
    } else {
        at = fragment(at);
    }
    let fixed_part_end = at;
    if byte(at) == b'.' {
        at = fragment(at + 1);
    }
    if matches!(byte(at), b'e' | b'E') {
        at += 1;
        if matches!(byte(at), b'+' | b'-') {
            at += 1;
        }
        at = fragment(at);
    }
    if has_leading_zero {
        return at;
    }
    // An `n` after a fraction or an exponent is an error, but it's consumed anyway.
    if byte(at) == b'n' && (fixed_part_end == at || ident_end(text, at) == at + 1) {
        at += 1;
    }
    at
}

/// `ReScanSlashToken`, at the `/`.
fn regex_end(text: &[u8], start: usize) -> usize {
    let body = start + 1;
    let (mut at, mut in_escape, mut in_class) = (body, false, false);
    loop {
        match text.get(at) {
            None | Some(b'\n' | b'\r') => break,
            Some(_) if in_escape => in_escape = false,
            Some(b'/') if !in_class => return ident_end(text, at + 1),
            Some(b'[') => in_class = true,
            Some(b'\\') => in_escape = true,
            Some(b']') => in_class = false,
            Some(_) => {}
        }
        at += 1;
    }
    // Unterminated: it ends at the nearest unmatched closing bracket.
    let body_end = at.min(text.len());
    let (mut class_depth, mut group_depth, mut in_quantifier) = (0u32, 0u32, false);
    (at, in_escape) = (body, false);
    while at < body_end {
        let c = text[at];
        if in_escape {
            in_escape = false;
        } else if c == b'\\' {
            in_escape = true;
        } else if c == b'[' {
            class_depth += 1;
        } else if c == b']' && class_depth != 0 {
            class_depth -= 1;
        } else if class_depth == 0 {
            if c == b'{' {
                in_quantifier = true;
            } else if c == b'}' && in_quantifier {
                in_quantifier = false;
            } else if !in_quantifier {
                if c == b'(' {
                    group_depth += 1;
                } else if c == b')' && group_depth != 0 {
                    group_depth -= 1;
                } else if matches!(c, b')' | b']' | b'}') {
                    break;
                }
            }
        }
        at += 1;
    }
    while at > body {
        if matches!(text[at - 1], b' ' | b'\t' | 0x0B | 0x0C | b';') {
            at -= 1;
        } else if at >= body + 2 && white_space_len(text, at - 2) == 2 {
            at -= 2;
        } else if at >= body + 3 && white_space_len(text, at - 3) == 3 {
            at -= 3;
        } else {
            break;
        }
    }
    at
}

/// `ScanJsxIdentifier`
pub(crate) fn jsx_identifier_end(text: &[u8], mut at: usize) -> usize {
    loop {
        let end = ident_end(text, at);
        if text.get(end) != Some(&b'-') {
            return end;
        }
        at = end + 1;
    }
}

/// The end of what `parseJsxIdentifierName` consumes at `at`: a JSX identifier, or a `#name`, which leaves a missing
/// identifier where it ends. A `#!` isn't a token of that kind. Returns `at` if it consumes nothing.
pub(crate) fn jsx_identifier_name_end(text: &[u8], at: usize) -> usize {
    match (text.get(at), text.get(at + 1)) {
        (Some(b'#'), Some(b'!')) => at,
        // No name follows the `#`.
        (Some(b'#'), Some(b'0'..=b'9')) => at + 1,
        (Some(b'#'), _) => identifier_end(text, at + 1),
        _ => jsx_identifier_end(text, at),
    }
}

/// `jsx_identifier_name_end`, plus the `:name` of `parseJsxAttributeName` and `parseJsxTagName`.
fn jsx_name_end(text: &[u8], at: usize) -> usize {
    let end = jsx_identifier_name_end(text, at);
    let colon = skip_trivia(text, end);
    if text.get(colon) == Some(&b':') {
        let name = skip_trivia(text, colon + 1);
        let name_end = jsx_identifier_name_end(text, name);
        // The name after the `:` may be missing.
        return if name_end > name { name_end } else { colon + 1 };
    }
    end
}

/// `parseJsxElementName`: `a`, `a-b`, `a:b`, `a.b.c`
fn jsx_tag_name_end(text: &[u8], at: usize) -> usize {
    let mut end = jsx_name_end(text, at);
    // "`a:b.c` is invalid syntax, don't even look for the `.` if we parse `a:b`"
    if end == at || bun_core::strings::contains_char(&text[at..end], b':') {
        return end;
    }
    loop {
        let dot = skip_trivia(text, end);
        if text.get(dot) != Some(&b'.') {
            return end;
        }
        let name = skip_trivia(text, dot + 1);
        match ident_end(text, name) {
            name_end if name_end > name => end = name_end,
            _ => return end,
        }
    }
}

/// The multi-character operators, longest first. `>` is always scanned by itself.
const LONG_OPERATORS: [&[u8]; 28] = [
    b"...", b"===", b"!==", b"**=", b"<<=", b"&&=", b"||=", b"??=", b"=>", b"==", b"!=", b"<=",
    b"++", b"--", b"+=", b"-=", b"*=", b"/=", b"%=", b"&=", b"|=", b"^=", b"&&", b"||", b"??",
    b"**", b"<<", b"?.",
];

/// `LanguageVariant`
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum LanguageVariant {
    Standard,
    Jsx,
}

/// `Scan`: the end of the token that starts at `at`. A template ends at its first `${`, and a `/`
/// is never a regular expression.
pub fn token_end(text: &[u8], at: usize, variant: LanguageVariant) -> usize {
    let Some(&first) = text.get(at) else {
        return at.min(text.len());
    };
    let next_is_digit = |i: usize| text.get(i).is_some_and(u8::is_ascii_digit);
    match first {
        b'"' | b'\'' => return string_end(text, at),
        b'`' => return template_text(text, at + 1).0,
        b'0'..=b'9' => return number_end(text, at),
        b'.' if next_is_digit(at + 1) => return number_end(text, at),
        b'#' => return ident_end(text, at + 1),
        b'<' if variant == LanguageVariant::Jsx
            && text.get(at + 1) == Some(&b'/')
            && text.get(at + 2) != Some(&b'*') =>
        {
            return at + 2;
        }
        b'?' if text.get(at + 1) == Some(&b'.') && next_is_digit(at + 2) => return at + 1,
        _ => {}
    }
    if let Some(operator) = LONG_OPERATORS
        .iter()
        .find(|operator| operator[0] == first && text[at..].starts_with(operator))
    {
        return at + operator.len();
    }
    match identifier_end(text, at) {
        end if end > at => end,
        _ => (at + wtf8_byte_sequence_length(first) as usize).min(text.len()),
    }
}

/// True if an expression can start after `word`, so a `/` there starts a regular expression and a `<` starts a JSX
/// element.
pub(super) fn is_keyword_before_expression(word: &[u8]) -> bool {
    matches!(
        word,
        b"return"
            | b"typeof"
            | b"instanceof"
            | b"in"
            | b"of"
            | b"new"
            | b"delete"
            | b"void"
            | b"throw"
            | b"case"
            | b"default"
            | b"do"
            | b"else"
            | b"yield"
            | b"await"
    )
}

/// `IsIdentifierPart` for a byte: `is_identifier_start` plus the digits.
pub(super) fn is_identifier_part(c: u8) -> bool {
    c.is_ascii_digit() || is_identifier_start(c)
}

fn is_identifier_start(c: u8) -> bool {
    c.is_ascii_alphabetic() || matches!(c, b'_' | b'$' | b'\\') || c >= 0x80
}

/// Maximum nesting depth of JSX elements that are parsed while skipping. In a file without JSX the
/// depth is 0.
const MAX_JSX_DEPTH: u32 = 64;

/// The position past the type arguments whose `<` is at `open`, if they are type arguments.
fn type_arguments_end(text: &[u8], open: usize, jsx_depth: u32) -> Option<usize> {
    let (mut at, mut depth) = (open, 0u32);
    loop {
        at = skip_trivia(text, at);
        match *text.get(at)? {
            b'<' => {
                depth += 1;
                at += 1;
            }
            b'>' => {
                depth = depth.checked_sub(1)?;
                at += 1;
                if depth == 0 {
                    return Some(at);
                }
            }
            b'=' if text.get(at + 1) == Some(&b'>') => at += 2,
            b'(' => at = close_from(text, at + 1, b')', jsx_depth),
            b'[' => at = close_from(text, at + 1, b']', jsx_depth),
            b'{' => at = close_from(text, at + 1, b'}', jsx_depth),
            b')' | b']' | b'}' | b';' | b'`' => return None,
            b'"' | b'\'' => at = string_end(text, at),
            _ => at += 1,
        }
    }
}

/// The position past the JSX element or fragment whose `<` is at `open`. `None` if it isn't one or
/// is incomplete. The `<` is then an operator, or opens the type parameters of an arrow function or
/// a function type.
fn jsx_element_end(text: &[u8], open: usize, jsx_depth: u32) -> Option<usize> {
    let inner_depth = jsx_depth.checked_sub(1)?;
    let mut at = skip_trivia(text, open + 1);
    if text.get(at) == Some(&b'>') {
        at += 1;
    } else {
        let name = at;
        at = jsx_tag_name_end(text, name);
        if at == name || !is_identifier_start(text[name]) {
            return None;
        }
        // `isArrowFunctionInJsx`
        let next = skip_trivia(text, at);
        let next_word = &text[next..ident_end(text, next)];
        if matches!(text.get(next), Some(b',' | b'='))
            || &text[name..at] == b"const" && !next_word.is_empty()
            || next_word == b"extends"
                && !matches!(
                    text.get(skip_trivia(text, next + next_word.len())),
                    Some(b'=' | b'>' | b'/')
                )
        {
            return None;
        }
        if text.get(next) == Some(&b'<') {
            at = type_arguments_end(text, next, inner_depth)?;
        }
        // The attributes.
        loop {
            at = skip_trivia(text, at);
            match *text.get(at)? {
                b'/' => {
                    let close = skip_trivia(text, at + 1);
                    return (text.get(close) == Some(&b'>')).then_some(close + 1);
                }
                b'>' => {
                    at += 1;
                    break;
                }
                b'{' => at = close_from(text, at + 1, b'}', inner_depth),
                c if is_identifier_start(c) => {
                    let name_end = jsx_name_end(text, at);
                    if name_end == at {
                        return None;
                    }
                    at = name_end;
                    let equals = skip_trivia(text, at);
                    if text.get(equals) == Some(&b'=') {
                        let value = skip_trivia(text, equals + 1);
                        at = match *text.get(value)? {
                            b'"' | b'\'' => jsx_string_end(text, value),
                            b'{' => close_from(text, value + 1, b'}', inner_depth),
                            b'<' => jsx_element_end(text, value, inner_depth)?,
                            _ => return None,
                        };
                    }
                }
                _ => return None,
            }
        }
    }
    // The children, up to the closing tag.
    loop {
        match *text.get(at)? {
            b'{' => at = close_from(text, at + 1, b'}', inner_depth),
            b'<' => {
                let next = skip_trivia(text, at + 1);
                if text.get(next) == Some(&b'/') {
                    let name = skip_trivia(text, next + 1);
                    let close = skip_trivia(text, jsx_tag_name_end(text, name));
                    return (text.get(close) == Some(&b'>')).then_some(close + 1);
                }
                at = jsx_element_end(text, at, inner_depth)?;
            }
            // Neither can occur in JSX text.
            b'}' | b'>' => return None,
            _ => at += 1,
        }
    }
}

/// Scans from `start`, which is directly inside brackets, and returns the position after the
/// matching `closer`. The content is skipped token by token: brackets are matched, and strings,
/// templates, comments, regular expressions and JSX text are skipped as a whole. Returns the end of
/// the text if the brackets are never closed.
fn close_from(text: &[u8], start: usize, closer: u8, jsx_depth: u32) -> usize {
    try_close_from(text, start, closer, jsx_depth).unwrap_or(text.len())
}

/// The position past the bracket that matches the one at `open`, ignoring JSX. `None` if there's no
/// bracket at `open` or it's never closed.
pub(super) fn end_of_brackets(text: &[u8], open: usize) -> Option<usize> {
    let closer = match text.get(open)? {
        b'(' => b')',
        b'[' => b']',
        b'{' => b'}',
        _ => return None,
    };
    try_close_from(text, open + 1, closer, 0)
}

/// `close_from`, but returns `None` if the brackets are never closed.
fn try_close_from(text: &[u8], start: usize, closer: u8, jsx_depth: u32) -> Option<usize> {
    let next = skip_trivia(text, start);
    if text.get(next) == Some(&closer) {
        return Some(next + 1);
    }
    // The open brackets, outermost first. A `` ` `` represents the `${` of a template.
    let mut open = vec![closer];
    let mut at = start;
    let mut expression_can_start = start
        .checked_sub(1)
        .and_then(|before| text.get(before))
        .is_none_or(|b| b.is_ascii_whitespace() || b"([{},;:=!&|?+-*%<>~^".contains(b));
    loop {
        at = skip_trivia(text, at);
        let &c = text.get(at)?;
        match c {
            b'(' | b'[' | b'{' => {
                open.push(match c {
                    b'(' => b')',
                    b'[' => b']',
                    _ => b'}',
                });
                at += 1;
                expression_can_start = true;
            }
            b'}' if open.last() == Some(&b'`') => {
                let (end, ends_with) = template_text(text, at + 1);
                if ends_with == TemplateTextEnd::Tail {
                    open.pop();
                }
                at = end;
                expression_can_start = ends_with == TemplateTextEnd::Substitution;
            }
            b')' | b']' | b'}' => {
                at += 1;
                // An unmatched closer is skipped. One that closes an outer bracket also closes the
                // brackets open inside it.
                if let Some(depth) = open.iter().rposition(|&o| o == c) {
                    open.truncate(depth);
                    if open.is_empty() {
                        return Some(at);
                    }
                }
                expression_can_start = c == b'}';
            }
            b'"' | b'\'' => {
                at = string_end(text, at);
                expression_can_start = false;
            }
            b'`' => {
                let (end, ends_with) = template_text(text, at + 1);
                if ends_with == TemplateTextEnd::Substitution {
                    open.push(b'`');
                }
                at = end;
                expression_can_start = ends_with == TemplateTextEnd::Substitution;
            }
            b'/' if expression_can_start => {
                at = regex_end(text, at);
                expression_can_start = false;
            }
            b'<' => {
                let element = if expression_can_start {
                    jsx_element_end(text, at, jsx_depth)
                } else {
                    None
                };
                if let Some(end) = element {
                    at = end;
                    expression_can_start = false;
                } else if text.get(at + 1) == Some(&b'/')
                    && !matches!(text.get(at + 2), Some(b'*' | b'/'))
                {
                    // The start of a closing tag.
                    at += 2;
                    expression_can_start = false;
                } else {
                    at += 1;
                    expression_can_start = true;
                }
            }
            // `++` and `--` can come before or after an operand, so `expression_can_start` doesn't
            // change.
            b'+' | b'-' if text.get(at + 1) == Some(&c) => at += 2,
            b'0'..=b'9' => {
                at = number_end(text, at);
                expression_can_start = false;
            }
            b'.' if text.get(at + 1).is_some_and(u8::is_ascii_digit) => {
                at = number_end(text, at);
                expression_can_start = false;
            }
            _ if is_identifier_start(c) || c == b'#' => {
                let end = word_end(text, at).max(at + 1).min(text.len());
                expression_can_start = is_keyword_before_expression(&text[at..end]);
                at = end;
            }
            _ => {
                at += 1;
                expression_can_start = true;
            }
        }
    }
}

// ───────────────────────────── the tree ─────────────────────────────

/// The HIR of a file and its text. Every function returns `node.End()` of the node it is named
/// after, unless stated otherwise.
#[derive(Copy, Clone)]
pub(crate) struct Spans<'a, 's> {
    pub(crate) hir: &'a File<'s>,
    pub(crate) text: &'a [u8],
}

impl<'a, 's> Spans<'a, 's> {
    pub(crate) fn of(hir: &'a File<'s>) -> Self {
        Spans {
            hir,
            text: &hir.text,
        }
    }

    /// The byte at `at`, or 0 past the end.
    fn byte(self, at: usize) -> u8 {
        self.text.get(at).copied().unwrap_or(0)
    }

    fn skip_trivia(self, at: usize) -> usize {
        skip_trivia(self.text, at)
    }

    /// Returns the position past `token` if it's the next token after `at`, otherwise `at`.
    fn eat(self, at: usize, token: &[u8]) -> usize {
        let start = self.skip_trivia(at);
        match self.text.get(start..) {
            Some(rest) if rest.starts_with(token) => start + token.len(),
            _ => at,
        }
    }

    fn language_variant(self) -> LanguageVariant {
        match self.hir.kind {
            FileKind::Code(ScriptKind::Js | ScriptKind::Jsx | ScriptKind::Tsx) | FileKind::Json => {
                LanguageVariant::Jsx
            }
            FileKind::Code(ScriptKind::Ts) | FileKind::Declaration => LanguageVariant::Standard,
        }
    }

    /// `close_from`: `at` is directly inside brackets, and the result is the position after the
    /// matching `closer`.
    fn close(self, at: usize, closer: u8) -> usize {
        let jsx_depth = match self.language_variant() {
            LanguageVariant::Jsx => MAX_JSX_DEPTH,
            LanguageVariant::Standard => 0,
        };
        close_from(self.text, at, closer, jsx_depth)
    }

    /// The position past the bracketed group opened at `open`.
    fn bracket(self, open: usize) -> usize {
        match self.byte(open) {
            b'(' => self.close(open + 1, b')'),
            b'[' => self.close(open + 1, b']'),
            b'{' => self.close(open + 1, b'}'),
            _ => self.token(open),
        }
    }

    /// `GetRangeOfTokenAtPosition`
    fn token(self, at: usize) -> usize {
        token_end(self.text, at, self.language_variant())
    }

    /// `Loc.End()` of a diagnostic stored with `start` and `end` (`hir::Diagnostic::end`).
    pub(crate) fn diagnostic_end(self, start: u32, end: u32) -> u32 {
        // In a JSDoc comment the line break is a token.
        let is_between_tokens =
            || matches!(self.byte(start as usize), b'\n' | b'\r') && !self.hir.is_in_jsdoc(start);
        match end {
            crate::hir::Diagnostic::NO_LENGTH => start,
            // `getErrorSpanForNode` (parser.go): a missing JSON value ends before it starts.
            end if end != 0 && (end >= start || self.hir.kind == FileKind::Json) => end,
            // `jsErrorAtRange`: so does a missing node, which starts after the trivia it precedes.
            end if end != 0
                && self.hir.is_js()
                && self.skip_trivia(end as usize) == start as usize =>
            {
                end
            }
            // No end was given.
            _ if is_between_tokens() => start,
            _ => (self.token(start as usize) as u32).max(start),
        }
    }

    /// The name that starts at `at`: an identifier, a private name, a string, a number, `[computed]`, or a binding
    /// pattern. Anything else is treated as a single token.
    fn name(self, at: usize) -> usize {
        match self.byte(at) {
            b'[' | b'{' => self.bracket(at),
            _ => self.token(at),
        }
    }

    // ───────────────────────────── expressions ─────────────────────────────

    fn type_pos(self, node: TypeNodeId) -> usize {
        self.hir.types.get(node.idx()).map_or(0, |t| t.pos as usize)
    }

    /// `e` in the source, including enclosing parentheses.
    pub(crate) fn expr(self, e: ExprId) -> usize {
        match crate::hir::parentheses_around(self.hir, e).last() {
            Some(outermost) => outermost.2 as usize,
            None => self.expr_inside(e),
        }
    }

    /// `e` itself, excluding enclosing parentheses.
    fn expr_inside(self, e: ExprId) -> usize {
        self.hir.exprs.get(e.idx()).map_or(0, |e| e.end as usize)
    }

    /// An object literal property.
    pub(crate) fn prop(self, p: PropId) -> usize {
        self.hir
            .props
            .get(p.idx())
            .map_or(0, |prop| prop.end as usize)
    }

    /// An object literal property's name.
    pub(crate) fn prop_name(self, p: PropId) -> usize {
        let Some(prop) = self.hir.props.get(p.idx()) else {
            return 0;
        };
        self.key(prop.key, prop.pos as usize)
    }

    /// The name `key`, located at `pos`.
    fn key(self, key: PropKey, pos: usize) -> usize {
        match key {
            PropKey::Computed(e) => {
                let end = self.expr(e);
                // `parseComputedPropertyName`
                let mut next = self.skip_trivia(end);
                if self
                    .hir
                    .jsdoc_asterisks
                    .binary_search(&(next as u32))
                    .is_ok()
                {
                    next = self.skip_trivia(next + 1);
                }
                // Errors in a JSDoc comment aren't parse diagnostics.
                if self.byte(next) != b']'
                    && (self.hir.has_parse_diagnostics || self.hir.is_in_jsdoc(pos as u32))
                {
                    return end;
                }
                self.close(end, b']')
            }
            // `createMissingIdentifier`. `""` and `[""]` have the same key.
            PropKey::Name(known::empty) if !matches!(self.byte(pos), b'"' | b'\'' | b'[') => pos,
            _ => self.name(pos),
        }
    }

    // ───────────────────────────── types ─────────────────────────────

    /// The positions of the `(`s immediately before `pos`, at `floor` or later, innermost first.
    /// Parentheses around a type aren't stored.
    pub(crate) fn parens_before(self, floor: usize, pos: usize) -> impl Iterator<Item = usize> {
        let mut at = pos;
        std::iter::from_fn(move || {
            loop {
                let end = skip_trivia_back(self.text, at);
                if end == 0 || end <= floor {
                    return None;
                }
                at = end - 1;
                match self.text[at] {
                    b'(' => return Some(at),
                    // A leading operator before a whole type belongs to it, and so does the `!` of
                    // JSDoc.
                    b'|' | b'&' | b'!' => {}
                    _ => return None,
                }
            }
        })
    }

    /// `node` in the source, including the enclosing parentheses that open at `floor` or later.
    /// `floor` is the start of the type whose first part is `node`. Parentheses before `floor`
    /// enclose that outer type. Pass 0 for a type that isn't part of another.
    fn ty_in(self, node: TypeNodeId, floor: usize) -> usize {
        let mut end = self.ty(node);
        for _ in self.parens_before(floor, self.type_pos(node)) {
            end = self.eat(end, b")");
        }
        end
    }

    /// `node` itself, excluding enclosing parentheses.
    fn ty(self, node: TypeNodeId) -> usize {
        self.hir
            .types
            .get(node.idx())
            .map_or(0, |node| node.end as usize)
    }

    /// The position past the type arguments `args`, which follow `at`, or `at` if there are none.
    fn type_args(self, args: IdList<TypeNodeId>, at: usize) -> usize {
        match self.hir.ids(args).next_back() {
            Some(last) => self.close_angle(self.ty_in(last, at)),
            None => {
                // `f<>`
                let open = self.eat(at, b"<");
                match self.eat(open, b">") {
                    close if open != at && close != open => close,
                    _ => at,
                }
            }
        }
    }

    /// The position past the `>` of a list whose last element ends at `at`.
    fn close_angle(self, at: usize) -> usize {
        self.eat(self.eat(at, b","), b">")
    }

    fn tuple_elem(self, elem: TupleElemId) -> usize {
        self.hir
            .tuple_elems
            .get(elem.idx())
            .map_or(0, |elem| elem.end as usize)
    }

    fn type_param(self, tp: TypeParamId) -> usize {
        self.hir
            .type_params
            .get(tp.idx())
            .map_or(0, |tp| tp.end as usize)
    }

    // ───────────────────────────── patterns ─────────────────────────────

    fn pat(self, pat: PatId) -> usize {
        self.hir
            .pats
            .get(pat.idx())
            .map_or(0, |node| node.end as usize)
    }

    fn pat_prop(self, p: PatPropId) -> usize {
        self.hir
            .pat_props
            .get(p.idx())
            .map_or(0, |node| node.end as usize)
    }

    fn pat_elem(self, p: PatElemId) -> usize {
        self.hir
            .pat_elems
            .get(p.idx())
            .map_or(0, |node| node.end as usize)
    }

    // ───────────────────────────── declarations ─────────────────────────────

    fn var_decl(self, decl: VarDeclId) -> usize {
        self.hir
            .var_decls
            .get(decl.idx())
            .map_or(0, |decl| decl.loc.end as usize)
    }

    /// End of the JSDoc tag that starts at `at`: the start of the next tag, or the position before
    /// the `*/` if it's the last tag.
    /// `parseTagComments`: an `@` in braces or inside a word doesn't start a tag.
    fn jsdoc_tag(self, at: usize) -> usize {
        let comments = &self.hir.jsdoc_comments;
        let Some(&(_, comment_end)) = comments
            .partition_point(|comment| comment.0 as usize <= at)
            .checked_sub(1)
            .and_then(|index| comments.get(index))
        else {
            return at;
        };
        let last = (comment_end as usize)
            .saturating_sub(2)
            .min(self.text.len());
        let mut depth = 0usize;
        for next in at + 1..last {
            match self.text[next] {
                b'{' => depth += 1,
                b'}' => depth = depth.saturating_sub(1),
                b'@' if depth == 0 && !self.text[next - 1].is_ascii_alphanumeric() => return next,
                _ => {}
            }
        }
        last.max(at)
    }

    fn param(self, param: ParamId) -> usize {
        self.hir
            .params
            .get(param.idx())
            .map_or(0, |param| param.loc.end as usize)
    }

    // ───────────────────────────── statements ─────────────────────────────

    /// `getErrorRangeForArrowFunction`: for an arrow function whose block spans several lines the
    /// range is the first line.
    fn arrow_error_end(self, e: ExprId, f: FnId) -> usize {
        let end = self.expr_inside(e);
        match self.hir.fns.get(f.idx()) {
            Some(func) if matches!(func.body, FnBody::Block(_)) => {
                line_end(self.text, self.eat(func.anchor as usize, b"=>")).min(end)
            }
            _ => end,
        }
    }
}

// ───────────────────────────── for the checker ─────────────────────────────

impl<'s> Checker<'_, 's> {
    fn spans(&self, file: FileId) -> Spans<'_, 's> {
        Spans::of(self.hir(file))
    }

    // ───────────────────────────── expressions ─────────────────────────────

    /// `node.End()` of the expression `e` including enclosing parentheses. Pairs with `start_of`.
    pub fn end_of_expr(&self, file: FileId, e: ExprId) -> u32 {
        self.spans(file).expr(e) as u32
    }

    /// `node.End()` of `e` itself, before any `)` that encloses the whole of it. Pairs with
    /// `start_inside_parentheses`.
    pub(super) fn end_inside_parentheses(&self, file: FileId, e: ExprId) -> u32 {
        self.spans(file).expr_inside(e) as u32
    }

    /// The end of `GetErrorRangeForNode` of `e` including enclosing parentheses. Pairs with
    /// `error_start_of`.
    pub(super) fn error_end_of(&self, file: FileId, e: ExprId) -> u32 {
        if is_parenthesized(self.hir(file), e) {
            self.end_of_expr(file, e)
        } else {
            self.error_end_inside_parentheses(file, e)
        }
    }

    /// The same for `e` itself, excluding enclosing parentheses. Pairs with
    /// `error_start_inside_parentheses`.
    pub(super) fn error_end_inside_parentheses(&self, file: FileId, e: ExprId) -> u32 {
        let (hir, spans) = (self.hir(file), self.spans(file));
        let Some(expr) = hir.exprs.get(e.idx()) else {
            return 0;
        };
        let reports_at_single_token = match expr.kind {
            ExprKind::Fn(f) => match hir.fns.get(f.idx()).map(|f| f.kind) {
                Some(FnKind::Arrow) => return spans.arrow_error_end(e, f) as u32,
                kind => kind == Some(FnKind::Expr),
            },
            ExprKind::Class(_) | ExprKind::Satisfies { .. } | ExprKind::Yield { .. } => true,
            _ => false,
        };
        if reports_at_single_token {
            // A name, the keyword, or the first token where there is no name.
            spans.name(self.error_start_inside_parentheses(file, e) as usize) as u32
        } else {
            spans.expr_inside(e) as u32
        }
    }

    /// `node.End()` of the property `p` of an object literal, or of the JSX attribute `p`.
    pub(super) fn end_of_prop(&self, file: FileId, p: PropId) -> u32 {
        self.spans(file).prop(p) as u32
    }

    /// `node.End()` of the name of the property `p` of an object literal, `[computed]` included, or of the JSX attribute `p`.
    pub(super) fn end_of_prop_name(&self, file: FileId, p: PropId) -> u32 {
        if self.is_jsx_attr(file, p) {
            self.end_of_jsx_attr_name(file, p)
        } else {
            self.spans(file).prop_name(p) as u32
        }
    }

    fn is_jsx_attr(&self, file: FileId, p: PropId) -> bool {
        self.bound(file)
            .prop_owner
            .get(p.idx())
            .and_then(|owner| self.hir(file).exprs.get(owner.idx()))
            .is_some_and(|owner| matches!(owner.kind, ExprKind::Jsx(_)))
    }

    // ───────────────────────────── JSX ─────────────────────────────

    /// `node.End()` of JSX attribute `p`'s name.
    pub(super) fn end_of_jsx_attr_name(&self, file: FileId, p: PropId) -> u32 {
        let hir = self.hir(file);
        match hir.props.get(p.idx()) {
            // A missing identifier, whatever follows it.
            Some(prop) if prop.key == PropKey::Name(known::empty) => prop.pos,
            Some(prop) => jsx_name_end(&hir.text, prop.pos as usize) as u32,
            None => 0,
        }
    }

    // ───────────────────────────── types ─────────────────────────────

    /// `node.End()` of the type node `node`. Parentheses around a type aren't stored, and the ones
    /// around all of `node` aren't counted. Pairs with `hir[node].pos`.
    pub fn end_of_type_node(&self, file: FileId, node: TypeNodeId) -> u32 {
        self.spans(file).ty(node) as u32
    }

    /// `node.End()` of the node for `node` that starts at `start`. Includes the parentheses around `node` that open at
    /// `start` or later.
    pub(super) fn end_of_type_node_from(&self, file: FileId, node: TypeNodeId, start: u32) -> u32 {
        self.spans(file).ty_in(node, start as usize) as u32
    }

    /// The starts of the `ParenthesizedType` nodes around `node` that open at `floor` or later,
    /// innermost first. Empty if the file's text isn't retained.
    pub(super) fn parenthesized_types_around(
        &self,
        file: FileId,
        node: TypeNodeId,
        floor: u32,
    ) -> impl Iterator<Item = usize> {
        let spans = self.spans(file);
        spans.parens_before(floor as usize, spans.type_pos(node))
    }

    /// End of the last type in `args`, parentheses included, which is the end of the list before
    /// its `>`. 0 for an empty list.
    pub(super) fn end_of_type_args(&self, file: FileId, args: IdList<TypeNodeId>) -> u32 {
        match self.hir(file).ids(args).next_back() {
            Some(last) => self.spans(file).ty_in(last, 0) as u32,
            None => 0,
        }
    }

    /// `node.End()` of an element of a tuple type.
    pub(super) fn end_of_tuple_elem(&self, file: FileId, elem: TupleElemId) -> u32 {
        self.spans(file).tuple_elem(elem) as u32
    }

    /// `node.End()` of a type parameter.
    pub(super) fn end_of_type_param(&self, file: FileId, tp: TypeParamId) -> u32 {
        self.spans(file).type_param(tp) as u32
    }

    // ───────────────────────────── patterns ─────────────────────────────

    /// `node.End()` of the binding name or pattern `pat`.
    pub fn end_of_pat(&self, file: FileId, pat: PatId) -> u32 {
        self.spans(file).pat(pat) as u32
    }

    /// `node.End()` of the binding element `p` of an object pattern.
    pub(super) fn end_of_pat_prop(&self, file: FileId, p: PatPropId) -> u32 {
        self.spans(file).pat_prop(p) as u32
    }

    /// `node.End()` of the binding element `p` of an array pattern.
    pub(super) fn end_of_pat_elem(&self, file: FileId, p: PatElemId) -> u32 {
        self.spans(file).pat_elem(p) as u32
    }

    fn range_of_pat(&self, file: FileId, pat: PatId) -> (u32, u32) {
        let start = self.hir(file).pats.get(pat.idx()).map_or(0, |pat| pat.pos);
        (start, self.end_of_pat(file, pat))
    }

    /// `GetErrorRangeForNode` of the binding element `p` of an object pattern: the name or pattern it binds.
    pub(super) fn error_range_of_pat_prop(&self, file: FileId, p: PatPropId) -> (u32, u32) {
        match self.hir(file).pat_props.get(p.idx()) {
            Some(prop) => self.range_of_pat(file, prop.value),
            None => (0, 0),
        }
    }

    /// `GetErrorRangeForNode` of the binding element `p` of an array pattern: the name or pattern it binds.
    pub(super) fn error_range_of_pat_elem(&self, file: FileId, p: PatElemId) -> (u32, u32) {
        match self.hir(file).pat_elems.get(p.idx()) {
            Some(elem) => self.range_of_pat(file, elem.pat),
            None => (0, 0),
        }
    }

    // ───────────────────────────── statements ─────────────────────────────

    /// `node.End()` of the statement `s`, including its `;`. The declaration list in the head of a
    /// `for` is a statement here and has no `;`.
    pub fn end_of_stmt(&self, file: FileId, s: StmtId) -> u32 {
        self.hir(file).stmts.get(s.idx()).map_or(0, |s| s.loc.end)
    }

    /// `GetErrorRangeForNode` of the statement `s`: a declaration's name or, if it has none, its first token; the
    /// keyword of a `return`; all of any other statement.
    pub(super) fn error_range_of_stmt(&self, file: FileId, s: StmtId) -> (u32, u32) {
        let (hir, spans) = (self.hir(file), self.spans(file));
        let Some(&Stmt {
            kind, start, loc, ..
        }) = hir.stmts.get(s.idx())
        else {
            return (0, 0);
        };
        let name = match kind {
            // "if it's reparsed, the node itself": an `@overload` tag.
            StmtKind::Fn(f)
                if hir
                    .fns
                    .get(f.idx())
                    .is_some_and(|f| f.flags.contains(crate::hir::Flags::REPARSED)) =>
            {
                return (start, loc.end);
            }
            StmtKind::Fn(f) => hir.fns.get(f.idx()).map(|f| (f.name, f.name_pos)),
            StmtKind::Class(c) => hir.classes.get(c.idx()).map(|c| (c.name, c.name_pos)),
            StmtKind::Interface(i) => hir.interfaces.get(i.idx()).map(|i| (i.name, i.name_pos)),
            StmtKind::TypeAlias(a) => hir.aliases.get(a.idx()).map(|a| (a.name, a.name_pos)),
            StmtKind::Enum(e) => hir.enums.get(e.idx()).map(|e| (e.name, e.name_pos)),
            StmtKind::Module(m) => hir.modules.get(m.idx()).map(|m| (known::empty, m.name_pos)),
            StmtKind::Return(_) => Some((Atom::NONE, start)),
            _ => return (start, loc.end),
        };
        let at = match name {
            Some((name, name_pos)) if name.is_some() => name_pos,
            _ => start,
        };
        (at, spans.token(at as usize) as u32)
    }

    /// Position of the first token after the modifiers of the statement `s`: for a variable
    /// statement, its `VariableDeclarationList`.
    pub(super) fn start_after_modifiers(&self, file: FileId, s: StmtId) -> u32 {
        let hir = self.hir(file);
        let Some(last) = hir.modifier_list(hir.stmt_modifiers(s)).last() else {
            return hir[s].start;
        };
        let end = match last.kind {
            ModifierKind::Decorator(e) => self.end_of_expr(file, e),
            ModifierKind::Keyword(_) => self.end_of_token_at(file, last.pos),
        };
        self.skip_trivia_from(file, end)
    }

    /// `GetErrorRangeForNode` of a `case` or `default` clause: up to its `:`.
    pub(super) fn error_range_of_case(&self, file: FileId, case: CaseId) -> (u32, u32) {
        let hir = self.hir(file);
        let Some(case) = hir.cases.get(case.idx()) else {
            return (0, 0);
        };
        match hir.ids(case.body).next() {
            Some(first) => (case.pos, hir[first].loc.pos),
            None => (case.pos, case.end),
        }
    }

    /// `GetErrorRangeForNode` of one declaration of a variable statement: its name or pattern.
    pub(super) fn error_range_of_var_decl(&self, file: FileId, decl: VarDeclId) -> (u32, u32) {
        match self.hir(file).var_decls.get(decl.idx()) {
            Some(decl) => self.range_of_pat(file, decl.pat),
            None => (0, 0),
        }
    }

    /// `node.End()` of a `VariableDeclarationList`: the statement without its `;`. 0 if nothing is declared.
    pub(super) fn end_of_var_decl_list(&self, file: FileId, decls: Span<VarDeclId>) -> u32 {
        match decls.iter().next_back() {
            Some(last) => self.spans(file).var_decl(last) as u32,
            None => 0,
        }
    }

    // ───────────────────────────── declarations ─────────────────────────────

    /// `node.End()` of whatever `func` is: a function, a method, an accessor, a signature with its `;`, a function type.
    pub(super) fn end_of_fn(&self, file: FileId, func: FnId) -> u32 {
        let hir = self.hir(file);
        match self.bound(file).fns.get(func.idx()).map(|func| func.owner) {
            Some(FnOwner::Expr(e)) => hir[e].end,
            Some(FnOwner::Stmt(s)) => hir[s].loc.end,
            Some(FnOwner::Member(m)) => hir[m].loc.end,
            Some(FnOwner::Type(node)) => hir[node].end,
            Some(FnOwner::None) | None => 0,
        }
    }

    /// `GetErrorRangeForNode` of whatever `f` is.
    pub(super) fn error_range_of_fn(&self, file: FileId, f: FnId) -> (u32, u32) {
        let spans = self.spans(file);
        let Some(func) = self.hir(file).fns.get(f.idx()) else {
            return (0, 0);
        };
        match self.bound(file).fns.get(f.idx()).map(|f| f.owner) {
            Some(FnOwner::Member(m)) => self.error_range_of_member(file, m),
            Some(FnOwner::Stmt(s)) => self.error_range_of_stmt(file, s),
            Some(FnOwner::Expr(e)) if matches!(func.kind, FnKind::Expr | FnKind::Arrow) => (
                self.error_start_inside_parentheses(file, e),
                self.error_end_inside_parentheses(file, e),
            ),
            _ if matches!(func.kind, FnKind::Method | FnKind::Getter | FnKind::Setter) => {
                (func.name_pos, spans.name(func.name_pos as usize) as u32)
            }
            _ => (func.start, self.end_of_fn(file, f)),
        }
    }

    /// `GetErrorRangeForNode` of a class: its name, or its first token if it has none.
    pub(super) fn error_range_of_class(&self, file: FileId, class: ClassId) -> (u32, u32) {
        self.get_error_range_for_node(file, self.hir(file).node(class))
    }

    /// `node.End()` of `Base<Args>` in the `extends` clause of a class (`ExpressionWithTypeArguments`). 0 if there's
    /// none.
    pub(super) fn end_of_class_extends(&self, file: FileId, class: ClassId) -> u32 {
        let spans = self.spans(file);
        match self.hir(file).classes.get(class.idx()) {
            Some(class) if class.extends.is_some() => {
                spans.type_args(class.extends_args, spans.expr(class.extends)) as u32
            }
            _ => 0,
        }
    }

    /// `node.End()` of the JSDoc tag that starts at `pos`, and of the nodes synthesized from it.
    pub(super) fn end_of_jsdoc_tag(&self, file: FileId, pos: u32) -> u32 {
        self.spans(file).jsdoc_tag(pos as usize) as u32
    }

    /// `node.End()` of a parameter.
    pub(super) fn end_of_param(&self, file: FileId, param: ParamId) -> u32 {
        self.spans(file).param(param) as u32
    }

    /// `node.End()` of the name of a member, `[computed]` included.
    pub(super) fn end_of_member_name(&self, file: FileId, member: MemberId) -> u32 {
        match self.hir(file).members.get(member.idx()) {
            Some(member) => self.spans(file).key(member.key, member.name_pos as usize) as u32,
            None => 0,
        }
    }

    /// `GetErrorRangeForNode` of a member: the name of a property, an accessor or a method of a class; a constructor
    /// from its first token to the first `constructor` or string literal; all of a signature.
    pub(super) fn error_range_of_member(&self, file: FileId, m: MemberId) -> (u32, u32) {
        let (hir, spans) = (self.hir(file), self.spans(file));
        let Some(member) = hir.members.get(m.idx()) else {
            return (0, 0);
        };
        let is_in_class = matches!(
            self.bound(file).member_owner.get(m.idx()),
            Some(MemberOwner::Class(_))
        );
        match member.kind {
            MemberKind::Property | MemberKind::Getter | MemberKind::Setter => {}
            MemberKind::Method
                if is_in_class && !member.flags.contains(crate::hir::Flags::REPARSED) => {}
            MemberKind::Constructor if !member.flags.contains(crate::hir::Flags::REPARSED) => {
                let mut at = member.start as usize;
                loop {
                    let end = spans.token(at);
                    if end <= at
                        || matches!(spans.byte(at), b'"' | b'\'')
                        || &*unescaped_identifier(&spans.text[at..end]) == b"constructor"
                    {
                        return (member.start, end as u32);
                    }
                    at = spans.skip_trivia(end);
                }
            }
            _ => return (member.start, member.loc.end),
        }
        (
            member.name_pos,
            spans.key(member.key, member.name_pos as usize) as u32,
        )
    }

    /// `GetErrorRangeForNode` of an enum member: its name.
    pub(super) fn error_range_of_enum_member(&self, file: FileId, m: EnumMemberId) -> (u32, u32) {
        match self.hir(file).enum_members.get(m.idx()) {
            Some(member) => (member.pos, self.end_of_name_at(file, member.pos)),
            None => (0, 0),
        }
    }

    /// `node.End()` of `a` or `a as b` in an import.
    pub(super) fn end_of_import_spec(&self, file: FileId, spec: ImportSpecId) -> u32 {
        match self.hir(file).import_specs.get(spec.idx()) {
            Some(spec) => spec.end,
            None => 0,
        }
    }

    /// `node.End()` of `a` or `a as b` in an export.
    pub(super) fn end_of_export_spec(&self, file: FileId, spec: ExportSpecId) -> u32 {
        match self.hir(file).export_specs.get(spec.idx()) {
            Some(spec) => spec.end,
            None => 0,
        }
    }

    // ───────────────────────────── text ─────────────────────────────

    /// End of the name that starts at `pos`: an identifier, a private name, a string, a number,
    /// `[computed]`, a binding pattern.
    pub(super) fn end_of_name_at(&self, file: FileId, pos: u32) -> u32 {
        self.spans(file).name(pos as usize) as u32
    }

    /// `node.End()` of the identifier `name` at `pos`. One that `ScanJSDocToken` returned can
    /// contain `-`, which ends the token that `Scan` finds there. A missing identifier is empty.
    pub(super) fn end_of_identifier_at(&self, file: FileId, name: Atom, pos: u32) -> u32 {
        if name == known::empty {
            return pos;
        }
        let rest_of_text = self.hir(file).text.get(pos as usize..).unwrap_or_default();
        let name = self.atoms().bytes(name);
        if !name.is_empty() && rest_of_text.starts_with(name) {
            pos + name.len() as u32
        } else {
            self.end_of_token_at(file, pos)
        }
    }

    /// `GetRangeOfTokenAtPosition`: the end of the token that starts at `pos`, operators of any
    /// length included. Returns `pos` if there's no text, since the default library's text isn't
    /// retained.
    pub(super) fn end_of_token_at(&self, file: FileId, pos: u32) -> u32 {
        (self.spans(file).token(pos as usize) as u32).max(pos)
    }

    /// End of the bracketed group opened at `open`: after the matching `)`, `]`, `}`.
    pub(super) fn end_of_bracket_at(&self, file: FileId, open: u32) -> u32 {
        self.spans(file).bracket(open as usize) as u32
    }

    /// `SkipTrivia`: skips whitespace and comments starting at `pos`.
    pub(super) fn skip_trivia_from(&self, file: FileId, pos: u32) -> u32 {
        self.spans(file).skip_trivia(pos as usize) as u32
    }

    /// Returns the end of the token before `pos` by scanning back over whitespace and comments.
    /// This is the position of a missing node, and `node.Pos()` of the node that starts at `pos`.
    pub(super) fn end_of_token_before(&self, file: FileId, pos: u32) -> u32 {
        skip_trivia_back(&self.hir(file).text, pos as usize) as u32
    }
}

impl Checker<'_, '_> {
    /// `node.End()`
    pub(super) fn end_of_node(&self, file: FileId, node: Node) -> u32 {
        let hir = self.hir(file);
        match hir.data(node) {
            NodeData::None => 0,
            NodeData::File => hir.source_len,
            NodeData::Part(Part::Name, row) if matches!(hir.data(row), NodeData::Prop(_)) => {
                match hir.data(row) {
                    NodeData::Prop(p) => self.end_of_prop_name(file, p),
                    _ => 0,
                }
            }
            NodeData::Part(
                Part::Name
                | Part::PropertyName
                | Part::BindingsName
                | Part::Label
                | Part::ConstType,
                _,
            ) => self.end_of_name_at(file, hir.start(node)),
            NodeData::Part(Part::Base, row) => {
                let class = hir.class_of(row);
                match hir.ids(hir[class].extends_args).next_back() {
                    Some(_) => self.end_of_class_extends(file, class),
                    None => self.end_of_expr(file, hir[class].extends),
                }
            }
            NodeData::Part(Part::Qualified, row) => self.end_of_node(file, row),
            NodeData::Part(Part::Opening, row) => match hir.data(row) {
                NodeData::Expr(e) => match hir[e].kind {
                    ExprKind::Jsx(j) => hir[j].opening_end,
                    _ => 0,
                },
                _ => 0,
            },
            NodeData::Paren(p) => hir.parens[p.idx()].2,
            NodeData::Part(Part::Namespace | Part::LocalName, _) => match hir.is_missing(node) {
                true => hir.start(node),
                false => jsx_identifier_end(&hir.text, hir.start(node) as usize) as u32,
            },
            NodeData::Part(Part::ImportClause, row) => match hir.data(row) {
                NodeData::Stmt(s) => match hir[s].kind {
                    StmtKind::Import(i) => hir[i].clause_end,
                    _ => 0,
                },
                _ => 0,
            },
            NodeData::Part(Part::NamedBindings, row) => {
                self.end_of_node(file, row.with(Part::ImportClause))
            }
            NodeData::Part(Part::JsxExpression, row) => match hir.data(row) {
                NodeData::Expr(e) => {
                    crate::hir::jsx_expression_around(hir, e).map_or(0, |braces| braces.1)
                }
                _ => 0,
            },
            NodeData::Part(Part::Body | Part::Literal, row) => self.end_of_node(file, row),
            NodeData::Part(
                Part::Extends
                | Part::Implements
                | Part::DeclarationList
                | Part::CatchClause
                | Part::Attributes,
                _,
            ) => {
                let mut last = Node::NONE;
                hir.for_each_child(node, &mut |child| {
                    last = child;
                    false
                });
                self.end_of_node(file, last)
            }
            NodeData::Part(
                Part::NameLiteral | Part::Operand | Part::Keyword | Part::Specifier,
                _,
            ) if hir.start(node) != 0 => self.end_of_token_at(file, hir.start(node)),
            NodeData::Part(Part::ExportClause, row) => {
                self.end_of_node(file, row.with(Part::BindingsName))
            }
            // The HIR doesn't store it.
            NodeData::Part(..) => 0,
            NodeData::Expr(e) => self.end_inside_parentheses(file, e),
            NodeData::Stmt(s) => self.end_of_stmt(file, s),
            NodeData::Type(t) => self.end_of_type_node(file, t),
            NodeData::Pat(p) => self.end_of_pat(file, p),
            NodeData::PatProp(p) => self.end_of_pat_prop(file, p),
            NodeData::PatElem(e) => self.end_of_pat_elem(file, e),
            NodeData::Param(p) => self.end_of_param(file, p),
            NodeData::TypeParam(p) => self.end_of_type_param(file, p),
            NodeData::Member(m) => hir[m].loc.end,
            NodeData::Prop(p) => self.end_of_prop(file, p),
            NodeData::VarDecl(d) => hir[d].loc.end,
            NodeData::Case(c) => match hir.ids(hir[c].body).next_back() {
                Some(last) => self.end_of_stmt(file, last),
                None => self.error_range_of_case(file, c).1,
            },
            NodeData::EnumMember(m) => hir[m].loc.end,
            NodeData::ImportSpec(s) => self.end_of_import_spec(file, s),
            NodeData::ExportSpec(s) => self.end_of_export_spec(file, s),
            NodeData::TupleElem(e) => self.end_of_tuple_elem(file, e),
            NodeData::Modifier(m) => match hir[m].kind {
                ModifierKind::Decorator(e) => self.end_of_expr(file, e),
                ModifierKind::Keyword(_) => self.end_of_token_at(file, hir[m].pos),
            },
            NodeData::Name(n) => self.end_of_identifier_at(file, hir[n].text, hir[n].pos()),
        }
    }

    /// `GetErrorRangeForNode`
    pub(super) fn get_error_range_for_node(&self, file: FileId, node: Node) -> (u32, u32) {
        let hir = self.hir(file);
        match hir.data(node) {
            // A file's range is its first token.
            NodeData::File => match self.skip_trivia_from(file, 0) {
                start if start as usize == hir.text.len() => (0, super::explain::NO_LENGTH),
                start => (start, self.end_of_token_at(file, start)),
            },
            // `NodeIsMissing(errorNode)`: the range is empty, and the trivia that follows isn't
            // skipped.
            NodeData::Expr(e) if hir.is_missing(node) => {
                let pos = hir[e].end.min(hir[e].pos);
                (pos, pos)
            }
            NodeData::Param(p) if hir[p].loc.pos == hir[p].loc.end => {
                (hir[p].loc.pos, hir[p].loc.pos)
            }
            NodeData::Expr(e) => (
                self.error_start_inside_parentheses(file, e),
                self.error_end_inside_parentheses(file, e),
            ),
            // `NodeIsMissing(errorNode)`: an element without attributes.
            NodeData::Part(Part::Attributes, row) if hir.start(node) == 0 => {
                let spans = self.spans(file);
                let pos = match hir.data(row) {
                    NodeData::Expr(e) => match hir[e].kind {
                        ExprKind::Jsx(j) => {
                            spans.type_args(hir[j].type_args, spans.expr(hir[j].tag))
                        }
                        _ => 0,
                    },
                    _ => 0,
                };
                (pos as u32, pos as u32)
            }
            NodeData::Stmt(s) => self.error_range_of_stmt(file, s),
            NodeData::Member(m) => self.error_range_of_member(file, m),
            NodeData::Prop(_) if hir.function_of(node).is_some() => {
                self.error_range_of_fn(file, hir.function_of(node))
            }
            NodeData::PatProp(p) => self.error_range_of_pat_prop(file, p),
            NodeData::PatElem(e) => self.error_range_of_pat_elem(file, e),
            NodeData::VarDecl(d) => self.error_range_of_var_decl(file, d),
            NodeData::Case(c) => self.error_range_of_case(file, c),
            NodeData::EnumMember(m) => self.error_range_of_enum_member(file, m),
            NodeData::Part(Part::NamedBindings, _) if hir.name(node).is_some() => {
                self.get_error_range_for_node(file, hir.name(node))
            }
            NodeData::Type(_)
            | NodeData::Param(_)
            | NodeData::TypeParam(_)
            | NodeData::TupleElem(_)
            | NodeData::Modifier(_) => (
                hir.skip_trivia_of_node_at(hir.start(node)),
                self.end_of_node(file, node),
            ),
            _ => (hir.start(node), self.end_of_node(file, node)),
        }
    }
}
