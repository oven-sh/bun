//! A source map refers to files by URL: https://tc39.es/ecma426/#sec-resolving-sources

use std::borrow::Cow;

use bun_core::fmt::{hex_byte_upper, hex_pair_value};
use bun_core::strings;
use bun_paths::Path;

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

/// The file that `url` names, relative to `dir`. `None` if it has a host, or a scheme other than `file:`.
pub fn file_path_from_url(dir: &[u8], url: &[u8]) -> Option<Path> {
    let has_drive = |path: &[u8]| {
        cfg!(windows)
            && matches!(path, [drive, b':', b'/' | b'\\', ..] if drive.is_ascii_alphabetic())
    };
    let has_scheme = strings::index_of_any(url, b":/").and_then(|i| url.get(i)) == Some(&b':');
    let path = match url.strip_prefix(b"file://") {
        Some(rest) => {
            Some(strings::trim_prefix(rest, b"localhost")).filter(|it| it.starts_with(b"/"))?
        }
        // Tools that are older than the specification write absolute paths.
        None if has_scheme && !has_drive(url) => return None,
        None => url,
    };
    let path = bun_url::PercentEncoding::decode_lenient_alloc(path);
    let path = match &*path {
        path if !strings::is_valid_utf8(path) => return None,
        [] | [b'/' | b'\\', b'/' | b'\\', ..] => return None,
        [b'/', rest @ ..] if has_drive(rest) => rest,
        path => path,
    };
    Some(Path::resolve(&[
        dir,
        &bun_paths::portable::from_portable_rooted(path),
    ]))
}
