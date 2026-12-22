//! `--line-limit`

use bun_ast::E;
use bun_core::strings;

use crate::__gated_printer::Printer;
use crate::WriterTrait;

/// A line is broken at the first chance after it has reached `bytes`.
#[derive(Clone, Copy, Default)]
pub struct LineLimit<'a> {
    /// 0 for no limit.
    pub bytes: u32,
    /// The linker replaces what starts with this, so it has to stay in one piece.
    pub unique_key_prefix: &'a [u8],
}

/// Where the current line started when the output was `scanned_len` long.
#[derive(Default)]
pub(crate) struct LineStart {
    offset: usize,
    scanned_len: usize,
}

/// At least `len` code units, unless there are fewer. Does not split a character.
fn split_piece<T: Copy>(text: &[T], len: usize, is_continuation: fn(T) -> bool) -> (&[T], &[T]) {
    let extra = text
        .iter()
        .skip(len)
        .take_while(|&&unit| is_continuation(unit));
    text.split_at(text.len().min(len + extra.count()))
}

impl<W: WriterTrait> Printer<'_, W> {
    fn current_line_length(&mut self) -> usize {
        let output = self.writer.slice();
        let line = &mut self.line_start;
        let unscanned = output.get(line.scanned_len..).unwrap_or_default();
        if let Some(newline) = strings::last_index_of_char(unscanned, b'\n') {
            line.offset = line.scanned_len + newline + 1;
        }
        line.scanned_len = output.len();
        output.len().saturating_sub(line.offset)
    }

    #[inline]
    pub(crate) fn print_newline_past_line_limit(&mut self) {
        if self.options.line_limit.bytes > 0 {
            self.print_newline_past(self.options.line_limit.bytes as usize);
        }
    }

    #[cold]
    #[inline(never)]
    pub(crate) fn print_newline_past(&mut self, limit: usize) {
        // Indentation does not count, so that a deep level is not one token per line.
        let indent = match self.options.minify_whitespace {
            true => 0,
            false => self.options.indent.count * self.options.indent.scalar,
        };
        if self.current_line_length() >= limit.max(indent + limit / 2) {
            self.print(b"\n");
            self.print_indent();
        }
    }

    /// A list that is not on a single line has its own line breaks, unless it is minified.
    #[inline]
    pub(crate) fn print_comma(&mut self, is_single_line: bool) {
        self.print(b",");
        if self.options.line_limit.bytes > 0 && (is_single_line || self.options.minify_whitespace) {
            self.print_newline_past_line_limit();
        }
    }

    /// Breaks the string with escaped newlines.
    #[cold]
    #[inline(never)]
    pub(crate) fn print_wrapped_string_characters(&mut self, str: &E::String, quote: u8) {
        let LineLimit {
            bytes,
            unique_key_prefix,
        } = self.options.line_limit;
        let (mut utf8, mut utf16) = match str.is_utf8() {
            true => (str.slice8(), &[][..]),
            false => (&[][..], str.slice16()),
        };
        if !unique_key_prefix.is_empty() && strings::contains(utf8, unique_key_prefix) {
            return self.print_string_characters_utf8(utf8, quote);
        }

        let mut room = (bytes as usize).saturating_sub(self.current_line_length());
        loop {
            let (piece8, piece16);
            (piece8, utf8) = split_piece(utf8, room, |byte| byte & 0xC0 == 0x80);
            (piece16, utf16) = split_piece(utf16, room, |unit| unit & 0xFC00 == 0xDC00);
            self.print_string_characters_utf8(piece8, quote);
            self.print_string_characters_utf16(piece16, quote);
            if utf8.is_empty() && utf16.is_empty() {
                return;
            }
            self.print(b"\\\n");
            room = bytes as usize;
        }
    }
}
