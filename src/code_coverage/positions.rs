use core::cell::OnceCell;
use core::ops::Range;

use bun_core::strings::{self, Utf16OffsetTable};
use bun_sema::check::spans::compute_ecma_line_starts;

const BLOCK: usize = 64;

/// Lines and columns as Babel counts them.
pub(crate) struct Positions<'a> {
    pub(crate) text: &'a [u8],
    line_starts: Vec<u32>,
    /// The line that each block of the text starts in.
    lines_of_blocks: Vec<u32>,
    offsets: OnceCell<Utf16OffsetTable>,
}

impl<'a> Positions<'a> {
    pub(crate) fn new(text: &'a [u8]) -> Positions<'a> {
        let line_starts = compute_ecma_line_starts(text);
        let mut lines_of_blocks = Vec::with_capacity(text.len() / BLOCK + 1);
        for (&start, line_before) in line_starts[1..].iter().zip(0..) {
            lines_of_blocks.resize((start as usize).div_ceil(BLOCK), line_before);
        }
        lines_of_blocks.resize(text.len() / BLOCK + 1, line_starts.len() as u32 - 1);
        Positions {
            text,
            line_starts,
            lines_of_blocks,
            offsets: OnceCell::new(),
        }
    }

    pub(crate) fn line_count(&self) -> usize {
        self.line_starts.len()
    }

    /// From 0.
    pub(crate) fn line_of(&self, offset: u32) -> usize {
        let Some(&line) = self.lines_of_blocks.get(offset as usize / BLOCK) else {
            return self.line_starts.len() - 1;
        };
        let later = self.line_starts[line as usize + 1..].iter();
        line as usize + later.take_while(|&&start| start <= offset).count()
    }

    /// The end of the text if there is no such line.
    pub(crate) fn start_of_line(&self, line: usize) -> u32 {
        (self.line_starts.get(line).copied()).unwrap_or(self.text.len() as u32)
    }

    fn offsets(&self) -> &Utf16OffsetTable {
        (self.offsets).get_or_init(|| Utf16OffsetTable::new(self.text))
    }

    /// `None` if there is no such line.
    pub(crate) fn rest_of_line(&self, line: usize, column: u32) -> Option<(u32, u32)> {
        let units = self.offsets().to_utf16(*self.line_starts.get(line)?);
        let start = self.offsets().to_bytes(units.saturating_add(column));
        let end = self.line(line).end;
        Some((start.min(end), end))
    }

    /// Without the newline.
    pub(crate) fn line(&self, line: usize) -> Range<u32> {
        let start = self.start_of_line(line);
        let text = &self.text[start as usize..self.start_of_line(line + 1) as usize];
        start..start + strings::trim_right(text, b"\r\n").len() as u32
    }

    /// Both from 0.
    pub(crate) fn line_and_column_of(&self, offset: u32) -> (usize, u32) {
        let line = self.line_of(offset);
        let units = self.offsets().to_utf16(offset.min(self.text.len() as u32));
        (
            line,
            units - self.offsets().to_utf16(self.line_starts[line]),
        )
    }
}
