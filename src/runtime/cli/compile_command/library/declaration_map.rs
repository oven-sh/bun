//! The source map of a declaration file, which `tsc` writes for `declarationMap`. An editor that finds it beside the
//! declaration file opens the source for "Go to Definition".

use bun_base64::VLQ;
use bun_core::fmt::{hex2_upper, push_json_string};
use bun_core::strings;
use bun_paths::Path;
use bun_sema::check::position_after;
use bun_sema_driver::declaration_text::DeclarationText;

/// The map of `text`, which is written at `written_at` and emitted for `source`. It has a segment for the start of the
/// file, and one for the start and for the end of each word in a copy of the source, as `tsc` has: an editor maps both
/// ends of a name. Around a copy it has segments without a source, so that what isn't a copy leads nowhere:
/// TypeScript takes the next segment for a place that has none, and other readers take the one before.
pub(super) fn declaration_map(text: &DeclarationText, written_at: &[u8], source: &[u8]) -> Vec<u8> {
    let directory = bun_paths::dirname(written_at).unwrap_or_default();
    let mut map = b"{\"version\":3,\"file\":".to_vec();
    push_json_string(&mut map, bun_paths::basename(written_at));
    map.extend_from_slice(b",\"sourceRoot\":\"\",\"sources\":[");
    push_json_string(&mut map, &Path::relative(directory, source).into_portable());
    map.extend_from_slice(b"],\"names\":[],\"mappings\":\"");
    Mappings::default().write(text, &mut map);
    map.extend_from_slice(b"\"}");
    map
}

/// The comment that names the map of the declaration file at `path`. `tsc` writes it after the last line.
pub(super) fn source_mapping_url(path: &[u8]) -> Vec<u8> {
    let mut comment = b"//# sourceMappingURL=".to_vec();
    // `encodeURI`
    for &byte in bun_paths::basename(path) {
        if byte.is_ascii_alphanumeric() || strings::contains_char(b";/?:@&=+$,#-_.!~*'()", byte) {
            comment.push(byte);
        } else {
            comment.extend_from_slice(&[&b"%"[..], &hex2_upper(byte)].concat());
        }
    }
    comment.extend_from_slice(b".map");
    comment
}

/// What a segment of "mappings" is relative to. There is one source, so its index is always 0.
#[derive(Default)]
struct Mappings {
    /// How far the text is read, and the line and the column there.
    read: usize,
    generated: (u32, u32),
    written_line: u32,
    is_line_empty: bool,
    last_column: i32,
    last_source_line: i32,
    last_source_column: i32,
}

impl Mappings {
    fn write(mut self, text: &DeclarationText, out: &mut Vec<u8>) {
        let (bytes, copies) = (text.bytes(), text.copied());
        self.is_line_empty = true;
        // "Go to Definition" on a module specifier leads here.
        if !bytes.is_empty() && copies.first().is_none_or(|first| first.at != 0) {
            self.segment(bytes, 0, Some((0, 0)), out);
        }
        for (index, copy) in copies.iter().enumerate() {
            let (start, end) = (copy.at as usize, (copy.at + copy.len) as usize);
            let Some(copied) = bytes.get(start..end) else {
                continue;
            };
            let before = (0..start).rfind(|&at| bytes[at] & 0xC0 != 0x80);
            if let Some(before) = before.filter(|&it| it > self.read) {
                self.segment(bytes, before, None, out);
            }
            let (mut source, mut counted) = ((copy.line, copy.column), 0);
            for edge in (0..copied.len()).filter(|&at| at == 0 || is_edge_of_word(copied, at)) {
                source = position_after(source, &copied[counted..edge]);
                counted = edge;
                self.segment(bytes, start + edge, Some(source), out);
            }
            if copies
                .get(index + 1)
                .is_none_or(|next| next.at as usize != end)
            {
                self.segment(bytes, end, None, out);
            }
        }
    }

    /// `source`: the line and the column in the source of what the text has at `at`, if it's from there.
    fn segment(&mut self, text: &[u8], at: usize, source: Option<(u32, u32)>, out: &mut Vec<u8>) {
        self.generated = position_after(self.generated, &text[self.read..at]);
        self.read = at;
        let (line, column) = self.generated;
        if line > self.written_line {
            out.resize(out.len() + (line - self.written_line) as usize, b';');
            (self.written_line, self.last_column, self.is_line_empty) = (line, 0, true);
        }
        if !std::mem::take(&mut self.is_line_empty) {
            out.push(b',');
        }
        push_delta(out, &mut self.last_column, column);
        if let Some((line, column)) = source {
            out.extend_from_slice(VLQ::ZERO.slice());
            push_delta(out, &mut self.last_source_line, line);
            push_delta(out, &mut self.last_source_column, column);
        }
    }
}

/// True if a name, a keyword or a number starts or ends at `at`.
fn is_edge_of_word(text: &[u8], at: usize) -> bool {
    let is_part = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$' | 0x80..);
    is_part(text[at]) != is_part(text[at - 1])
}

fn push_delta(out: &mut Vec<u8>, previous: &mut i32, value: u32) {
    let value = i32::try_from(value).unwrap_or(i32::MAX);
    out.extend_from_slice(VLQ::encode(value - *previous).slice());
    *previous = value;
}
