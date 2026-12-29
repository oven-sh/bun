//! A source map refers to files by URL: https://tc39.es/ecma426/#sec-resolving-sources

use std::borrow::Cow;

use bun_core::fmt::{hex_byte_upper, hex_pair_value};
use bun_core::strings;

fn changes_meaning_in_url(byte: u8) -> bool {
    matches!(byte, b'%' | b'#' | b'?')
}

fn append_escaped(out: &mut Vec<u8>, path: &[u8], needs_escape: impl Fn(u8) -> bool) {
    for &byte in path {
        if needs_escape(byte) {
            out.push(b'%');
            out.extend_from_slice(&hex_byte_upper(byte));
        } else {
            out.push(byte);
        }
    }
}

/// An entry of `sources`. Many tools read it as a path, so it has as few escapes as possible.
pub fn source_from_path(path: &[u8]) -> Vec<u8> {
    let mut source = Vec::with_capacity(path.len());
    append_escaped(&mut source, path, changes_meaning_in_url);
    source
}

/// The inverse of [`source_from_path`].
pub(crate) fn path_from_source(source: &[u8]) -> Cow<'_, [u8]> {
    if !strings::contains_char(source, b'%') {
        return Cow::Borrowed(source);
    }
    let mut path = Vec::with_capacity(source.len());
    let mut rest = source;
    while let [byte, after @ ..] = rest {
        if let [b'%', high, low, after @ ..] = rest
            && let Some(byte) = hex_pair_value(*high, *low)
            && changes_meaning_in_url(byte)
        {
            path.push(byte);
            rest = after;
        } else {
            path.push(*byte);
            rest = after;
        }
    }
    Cow::Owned(path)
}

/// Appends a relative `path` to a comment, in which a space, a quote or `*/` ends the URL.
pub fn append_to_comment(comment: &mut Vec<u8>, path: &[u8]) {
    append_escaped(comment, path, |byte| {
        changes_meaning_in_url(byte)
            || matches!(
                byte,
                0..=b' ' | b'"' | b'\'' | b'*' | b':' | b'<' | b'\\' | 0x7F..
            )
    });
}
