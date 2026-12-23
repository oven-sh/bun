//! The debug id of a bundle: `bun build` writes it into the file (`//# debugId=<id>`) and into its map (`"debugId"`).

use bun_core::strings;

/// A UUID is 32 hex digits, written with or without dashes and in either case. Any other id is compared as it is.
pub(crate) fn is_id_of_file(file_id: &[u8], map_id: &[u8]) -> bool {
    fn digits(id: &[u8]) -> impl Iterator<Item = u8> + '_ {
        id.iter()
            .filter(|unit| **unit != b'-')
            .map(u8::to_ascii_lowercase)
    }
    let is_uuid =
        |id: &[u8]| digits(id).count() == 32 && digits(id).all(|digit| digit.is_ascii_hexdigit());
    file_id == map_id || (is_uuid(file_id) && digits(file_id).eq(digits(map_id)))
}

/// The id on a `//# debugId=` line directly above the line that starts after `line_break`: where `bun build` writes
/// it for a file that ends with a `sourceMappingURL` comment.
pub(crate) fn above_line(text: &[u8], line_break: usize) -> Option<&[u8]> {
    let above = strings::trim_right(&text[..line_break], b"\r");
    let line_start = strings::last_index_of_char(above, b'\n').map_or(0, |at| at + 1);
    let id = strings::trim(above[line_start..].strip_prefix(b"//# debugId=")?, b" \t");
    (!id.is_empty()).then_some(id)
}
