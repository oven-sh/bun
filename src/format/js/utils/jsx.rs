//! Code shared by `print/jsx/` and the code around JSX elements.

use crate::prelude::*;
use crate::{format_args, write};

/// Prettier's `jsxWhitespaceChars`, which is what Babel trims at the ends of a line of a text. A text is split into
/// words at these. For what other transforms trim too, see [`starts_with_edge_whitespace`].
pub(crate) fn is_jsx_whitespace(byte: u8) -> bool {
    matches!(byte, b' ' | b'\n' | b'\t' | b'\r')
}

pub(crate) fn has_line_break(whitespace: &[u8]) -> bool {
    bun_core::strings::index_of_any(whitespace, b"\r\n").is_some()
}

/// True if `word` starts with a character that some JSX transform treats as whitespace and Prettier doesn't.
///
/// Babel, which Prettier follows, trims spaces and tabs at the start and end of each line of a text, and nothing
/// else. (It does so once character references are decoded, so it trims `&#32;` too. That isn't looked at here.) Bun
/// and esbuild trim ECMAScript's `WhiteSpace` (`bun_core::lexer::is_whitespace`), TypeScript also U+0085 and
/// U+200B, and all three end a line at U+2028 and U+2029. So where such a character is first or last on a line it is
/// dropped, and elsewhere it is kept: a line break next to it must neither be added nor removed.
#[inline]
pub(crate) fn starts_with_edge_whitespace(word: &[u8]) -> bool {
    matches!(word.first(), Some(0x0B | 0x0C | 0x80..)) && edge_whitespace_len(word) != 0
}

/// The same for the character that `word` ends with.
#[inline]
pub(crate) fn ends_with_edge_whitespace(word: &[u8]) -> bool {
    matches!(word.last(), Some(0x0B | 0x0C | 0x80..)) && edge_whitespace_len_back(word) != 0
}

/// True if `line` has nothing but spaces, tabs and the characters of [`starts_with_edge_whitespace`].
pub(crate) fn is_all_edge_whitespace(mut line: &[u8]) -> bool {
    while let len @ 1.. = edge_whitespace_len(line) {
        line = line.get(len..).unwrap_or_default();
    }
    line.is_empty()
}

#[inline(never)]
fn edge_whitespace_len(word: &[u8]) -> usize {
    match *word {
        [0x0B | 0x0C, ..] => 1,
        [0xC2, 0x85, ..] => 2,
        [0xE2, 0x80, 0x8B, ..] => 3,
        _ => bun_core::strings::js_whitespace_len(word),
    }
}

#[inline(never)]
fn edge_whitespace_len_back(word: &[u8]) -> usize {
    match *word {
        [.., 0x0B | 0x0C] => 1,
        [.., 0xC2, 0x85] => 2,
        [.., 0xE2, 0x80, 0x8B] => 3,
        _ => bun_core::strings::js_whitespace_len_back(word),
    }
}

/// Prettier's `isMeaningfulJsxText`: false if it's only whitespace with a line break in it.
pub(crate) fn is_meaningful_jsx_text(text: &[u8]) -> bool {
    !text.iter().copied().all(is_jsx_whitespace) || !has_line_break(text)
}

/// Controls whether an element is wrapped in parentheses when it breaks.
#[derive(Copy, Clone, Debug)]
pub(crate) enum WrapState {
    /// Its position already sets it apart: in an array, in `{}`, as an argument.
    NoWrap,
    WrapOnBreak,
}

/// A space between children. At the end of a line it has to be printed as `{" "}`.
pub(crate) struct JsxSpace;

impl<'a> Format<'a> for JsxSpace {
    fn fmt(&self, f: &mut Formatter<'a>) {
        write!(
            f,
            [
                if_group_breaks(&format_args!(JsxRawSpace, soft_line_break())),
                if_group_fits_on_line(&space())
            ]
        );
    }
}

/// `{" "}`
pub(crate) struct JsxRawSpace;

impl<'a> Format<'a> for JsxRawSpace {
    fn fmt(&self, f: &mut Formatter<'a>) {
        write!(
            f,
            match f.options().quote_style {
                QuoteStyle::Double => r#"{" "}"#,
                QuoteStyle::Single => "{' '}",
            }
        );
    }
}

/// `{" "}`. `child` is the content of the braces.
pub(crate) fn is_whitespace_jsx_expression<'a>(child: Expr<'a>, comments: &Comments<'a>) -> bool {
    matches!(child.kind(), ExprKind::String(value) if value.bytes() == b" ")
        && !child.is_jsx_text()
        && child
            .jsx_container_span()
            .is_some_and(|span| !comments.has_comment_in_span(span))
}
