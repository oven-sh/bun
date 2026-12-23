//! The debug id of a bundle: `bun build` writes it into the file (`//# debugId=<id>`) and into its map (`"debugId"`).

use bun_core::strings;

/// The id on a `//# debugId=` line directly above the `sourceMappingURL` comment that starts after `line_break`.
pub(crate) fn above_comment(text: &[u8], line_break: usize) -> Option<&[u8]> {
    let above = strings::trim_right(text.get(..line_break)?, b"\r");
    let line = match strings::last_index_of_char(above, b'\n') {
        Some(line_start) => &above[line_start + 1..],
        None => above,
    };
    let id = strings::trim(line.strip_prefix(b"//# debugId=")?, b" \t");
    let is_id = !id.is_empty()
        && id
            .iter()
            .all(|byte| byte.is_ascii_graphic() && !matches!(*byte, b'"' | b'\''));
    is_id.then_some(id)
}

/// A UUID is 32 hex digits, written with or without dashes and in either case. Any other id is compared as it is.
pub(crate) fn is_id_of_file(file_id: &[u8], map_id: &[u8]) -> bool {
    fn digits(id: &[u8]) -> impl Iterator<Item = u8> + '_ {
        id.iter()
            .filter(|byte| **byte != b'-')
            .map(u8::to_ascii_lowercase)
    }
    let is_uuid = digits(file_id).count() == 32 && digits(file_id).all(|d| d.is_ascii_hexdigit());
    file_id == map_id || (is_uuid && digits(file_id).eq(digits(map_id)))
}
