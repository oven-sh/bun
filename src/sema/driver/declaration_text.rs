//! The text of a declaration file that a build writes, and the places in it that are copies of its source.

use std::ops::Range;

use bun_sema::check::{Copied, position_after};

/// The copies go from left to right and don't overlap. Every edit moves them with the bytes, so a map that is written
/// from them at the end is one of the text as it is then.
#[derive(Default, Clone)]
pub struct DeclarationText {
    bytes: Vec<u8>,
    copied: Vec<Copied>,
}

impl From<Vec<u8>> for DeclarationText {
    fn from(bytes: Vec<u8>) -> DeclarationText {
        DeclarationText::new(bytes, Vec::new())
    }
}

impl DeclarationText {
    pub fn new(bytes: Vec<u8>, copied: Vec<Copied>) -> DeclarationText {
        DeclarationText { bytes, copied }
    }

    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }

    pub fn copied(&self) -> &[Copied] {
        &self.copied
    }

    pub fn into_bytes(self) -> Vec<u8> {
        self.bytes
    }

    pub fn append(&mut self, bytes: &[u8]) {
        self.bytes.extend_from_slice(bytes);
    }

    /// `line` and what follows it, on a line of their own.
    pub fn add(&mut self, line: &[u8]) {
        if self.bytes.last().is_some_and(|&it| it != b'\n') {
            self.bytes.push(b'\n');
        }
        self.bytes.extend_from_slice(line);
    }

    pub fn splice(&mut self, range: Range<usize>, bytes: &[u8]) {
        if self.copied.is_empty() {
            self.bytes.splice(range, bytes.iter().copied());
            return;
        }
        let mut rewriter = self.rewrite();
        rewriter.copy(0..range.start);
        rewriter.insert(bytes);
        rewriter.copy(range.end..self.bytes.len());
        *self = rewriter.finish();
    }

    pub fn rewrite(&self) -> Rewriter<'_> {
        Rewriter {
            from: self,
            out: Vec::with_capacity(self.bytes.len()),
            copied: Vec::with_capacity(self.copied.len()),
            next: 0,
            counted: None,
        }
    }
}

/// Writes a [`DeclarationText`] again: the ranges of it that stay, from left to right, and what is put between them.
pub struct Rewriter<'a> {
    from: &'a DeclarationText,
    out: Vec<u8>,
    copied: Vec<Copied>,
    /// The first of `from.copied` that can have bytes at or after the last range.
    next: usize,
    /// A place in that copy, and the line and the column that the source has for it. A copy that is cut many times
    /// is counted once, from there on.
    counted: Option<(usize, (u32, u32))>,
}

impl Rewriter<'_> {
    /// `range` starts where the last one ended, or after that.
    pub fn copy(&mut self, range: Range<usize>) {
        let bytes = &self.from.bytes;
        let range = range.start.min(bytes.len())..range.end.min(bytes.len());
        while let Some(copy) = self.from.copied.get(self.next) {
            let (start, end) = (copy.at as usize, (copy.at + copy.len) as usize);
            if start >= range.end {
                break;
            }
            let kept = start.max(range.start)..end.min(range.end);
            if kept.start < kept.end {
                let (from, position) = self.counted.unwrap_or((start, (copy.line, copy.column)));
                let (line, column) = position_after(position, &bytes[from..kept.start]);
                self.counted = Some((kept.start, (line, column)));
                self.copied.push(Copied {
                    at: (self.out.len() + kept.start - range.start) as u32,
                    len: (kept.end - kept.start) as u32,
                    line,
                    column,
                });
            }
            // A later range can have the rest of it.
            if end > range.end {
                break;
            }
            (self.next, self.counted) = (self.next + 1, None);
        }
        self.out.extend_from_slice(&bytes[range]);
    }

    pub fn insert(&mut self, bytes: &[u8]) {
        self.out.extend_from_slice(bytes);
    }

    /// What is written so far. Only add to the end of it: that is what `insert` does.
    pub fn written(&mut self) -> &mut Vec<u8> {
        &mut self.out
    }

    /// The last byte that is written.
    pub fn last(&self) -> Option<u8> {
        self.out.last().copied()
    }

    pub fn finish(self) -> DeclarationText {
        DeclarationText::new(self.out, self.copied)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn copied(at: u32, len: u32, line: u32, column: u32) -> Copied {
        Copied {
            at,
            len,
            line,
            column,
        }
    }

    #[test]
    fn a_copy_moves_with_its_bytes() {
        let bytes = b"import \"./a\";\nexport declare function greet(name: string): void;\n";
        let mut text = DeclarationText::new(
            bytes.to_vec(),
            vec![copied(38, 5, 2, 16), copied(44, 12, 2, 22)],
        );
        text.splice(7..12, b"\"./a.js\"");
        assert_eq!(text.copied(), [copied(41, 5, 2, 16), copied(47, 12, 2, 22)]);
        text.splice(0..0, b"/// <reference path=\"./b.d.ts\" />\n");
        assert_eq!(text.copied(), [copied(75, 5, 2, 16), copied(81, 12, 2, 22)]);
        text.add(b"// Written by bun build\n");
        assert_eq!(text.copied().len(), 2);
        assert_eq!(&text.bytes()[75..80], b"greet");
        assert_eq!(&text.bytes()[81..93], b"name: string");
    }

    #[test]
    fn an_edit_inside_a_copy_leaves_what_is_around_it() {
        // `a: import("./b").B<C>`, from line 4 and column 2 on
        let mut text = DeclarationText::new(
            b"a: import(\"./b\").B<C>;".to_vec(),
            vec![copied(0, 1, 4, 2), copied(3, 18, 4, 5)],
        );
        text.splice(10..15, b"'../types/b.js'");
        assert_eq!(text.bytes(), b"a: import('../types/b.js').B<C>;");
        assert_eq!(
            text.copied(),
            [copied(0, 1, 4, 2), copied(3, 7, 4, 5), copied(25, 6, 4, 17)]
        );
        text.splice(0..25, b"");
        assert_eq!(text.copied(), [copied(0, 6, 4, 17)]);
    }

    #[test]
    fn a_copy_that_is_cut_many_times_is_counted_once() {
        // 4,000 lines of a type that the source has from line 10 on, each with a specifier that is written again.
        let line = b"  a: import(\"./b\").B;\n";
        let lines = 4_000;
        let bytes = line.repeat(lines);
        let len = bytes.len() as u32;
        let text = DeclarationText::new(bytes, vec![copied(0, len, 10, 0)]);
        let mut rewriter = text.rewrite();
        for at in (0..lines).map(|it| it * line.len()) {
            rewriter.copy(at..at + 12);
            rewriter.insert(b"'./b.js'");
            rewriter.copy(at + 17..at + line.len());
        }
        let written = rewriter.finish();
        assert_eq!(written.copied().len(), 2 * lines);
        let last = written.copied()[2 * lines - 1];
        assert_eq!(
            (last.line, last.column, last.len),
            (10 + lines as u32 - 1, 17, 5)
        );
        assert_eq!(&written.bytes()[last.at as usize..][..5], b").B;\n");
    }

    #[test]
    fn a_position_counts_lines_and_utf16_code_units() {
        assert_eq!(position_after((3, 4), b"ab"), (3, 6));
        assert_eq!(position_after((3, 4), "é😀".as_bytes()), (3, 7));
        assert_eq!(position_after((3, 4), b"a\r\nb\rc\nde"), (6, 2));
        assert_eq!(position_after((0, 0), "a\u{2028}b".as_bytes()), (1, 1));
        // What isn't UTF-8 counts as it does where the checker reports a column.
        let invalid = b"a\xED\xA0\x80b";
        let units = bun_core::strings::utf8_lossy_len_utf16(invalid);
        assert_eq!(position_after((3, 4), invalid), (3, 4 + units));
    }
}
