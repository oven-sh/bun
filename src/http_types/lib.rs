#![feature(register_tool)]
#![register_tool(mordant)]
#![allow(non_snake_case)]
#![warn(unused_must_use)]
pub mod ETag;
pub mod Encoding;
pub mod FetchCacheMode;
pub mod FetchRedirect;
pub mod FetchRequestMode;
pub mod Method;
pub mod URLPath;
pub mod date;
pub mod h2;
pub mod mime_type_list_enum;
mod mime_type_list_sorted;

use bun_core::strings::ByteSet;
pub use bun_url::HttpScheme;

// `mime_type_list_enum::MimeTypeList` is a hand-generated `&'static str`
// newtype (PERF: stand-in for a packed-u14 table), so
// `Table`/`Compact`/`EXTENSIONS`/`sniff`/`from_table` all compile.
pub mod MimeType;

/// RFC 9110 Content-Length is
/// `1*DIGIT`, so any parse failure (empty / non-digit / overflow) maps to 0.
/// This wrapper gives ONE call shape across
/// bun_http / bun_runtime::server / s3.
#[inline]
pub fn parse_content_length(value: &[u8]) -> usize {
    bun_core::parse_int::<usize>(value, 10).unwrap_or(0)
}

/// RFC 9110 §8.6 `1*DIGIT`, strictly: `None` for anything else, or a value that overflows `u64`.
pub fn parse_content_length_strict(value: &[u8]) -> Option<u64> {
    if value.is_empty() {
        return None;
    }
    let mut n: u64 = 0;
    for &c in value {
        if !c.is_ascii_digit() {
            return None;
        }
        n = n.checked_mul(10)?.checked_add(u64::from(c - b'0'))?;
    }
    Some(n)
}

/// RFC 9110 §5.6.2 `tchar`.
pub static TOKEN: ByteSet = ByteSet::new(&[
    b'!'..=b'!',
    b'#'..=b'\'',
    b'*'..=b'+',
    b'-'..=b'.',
    b'0'..=b'9',
    b'A'..=b'Z',
    b'^'..=b'z',
    b'|'..=b'|',
    b'~'..=b'~',
]);

/// All but the control characters other than HTAB.
pub static CONTENT: ByteSet = ByteSet::new(&[b'\t'..=b'\t', b' '..=b'~', 0x80..=0xff]);

/// All but CR, LF and NUL: <https://fetch.spec.whatwg.org/#header-value>
pub static RELAXED_CONTENT: ByteSet = ByteSet::new(&[1..=9, 11..=12, 14..=0xff]);

#[inline]
pub fn is_token_char(c: u8) -> bool {
    TOKEN.contains(c)
}

/// RFC 9110 §5.6.2 `token`.
#[inline]
pub fn is_token(bytes: &[u8]) -> bool {
    !bytes.is_empty() && TOKEN.contains_all(bytes)
}

/// A response `:status`: three digits, 100 to 999, and never 101, which HTTP/2 and HTTP/3 don't have (RFC 9113 §8.6, RFC 9114 §4.5).
pub fn parse_status_pseudo_header(value: &[u8]) -> Option<u16> {
    let &[a @ b'1'..=b'9', b @ b'0'..=b'9', c @ b'0'..=b'9'] = value else {
        return None;
    };
    let status = u16::from(a - b'0') * 100 + u16::from(b - b'0') * 10 + u16::from(c - b'0');
    (status != 101).then_some(status)
}
