use core::iter::Take;
use core::slice;

use crate::exception_list;
use bun_core::StringOrView;
use bun_core::Utf8Bytes;

use crate::ZigStackFrame;
use crate::source_provider::OwnedSourceProvider;

pub(crate) const FRAME_COUNT: usize = 32;
pub(crate) const SOURCE_LINES_COUNT: usize = 6;

/// Backing storage for the source lines of a [`ZigStackTrace`].
pub struct SourceLines<'a> {
    text: [StringOrView<'a>; SOURCE_LINES_COUNT],
    numbers: [i32; SOURCE_LINES_COUNT],
}

impl Default for SourceLines<'_> {
    fn default() -> Self {
        Self {
            text: [StringOrView::EMPTY; SOURCE_LINES_COUNT],
            numbers: [-1; SOURCE_LINES_COUNT],
        }
    }
}

/// `ZigStackTraceSource` of headers-handwritten.h: which stack a trace's frames come from.
#[repr(transparent)]
#[derive(Clone, Copy, PartialEq, Eq)]
struct ZigStackTraceSource(u8);

impl ZigStackTraceSource {
    /// Neither the error's nor the throw's, but the text of `error.stack`, if any.
    const NONE: Self = Self(0);
}

/// Represents a JavaScript stack trace
#[repr(C)]
pub struct ZigStackTrace<'a> {
    /// A line borrows `'a` source text or `referenced_source_provider`'s, or owns a ref (an error's `lineText`).
    source_lines: &'a mut [StringOrView<'a>; SOURCE_LINES_COUNT],
    pub(crate) source_lines_numbers: &'a mut [i32; SOURCE_LINES_COUNT],
    source_lines_len: u8,
    source_lines_to_collect: u8,

    /// Borrows `frames_cap` frames for `'a`.
    frames_ptr: *mut ZigStackFrame<'a>,
    frames_len: u8,
    frames_cap: u8,
    /// C++ alone writes it.
    frames_source: ZigStackTraceSource,

    /// Non-null if `source_lines` points into data owned by a JSC::SourceProvider.
    referenced_source_provider: Option<OwnedSourceProvider>,
}

impl<'a> ZigStackTrace<'a> {
    /// For C++ to fill.
    pub(crate) fn empty(
        frames: &'a mut [ZigStackFrame<'a>; FRAME_COUNT],
        source_lines: &'a mut SourceLines<'a>,
    ) -> ZigStackTrace<'a> {
        ZigStackTrace {
            source_lines_len: SOURCE_LINES_COUNT as u8,
            source_lines_to_collect: SOURCE_LINES_COUNT as u8,
            frames_len: 0,
            ..Self::from_frames(frames, source_lines)
        }
    }

    pub fn from_frames(
        frames_slice: &'a mut [ZigStackFrame<'a>],
        source_lines: &'a mut SourceLines<'a>,
    ) -> ZigStackTrace<'a> {
        ZigStackTrace {
            source_lines: &mut source_lines.text,
            source_lines_numbers: &mut source_lines.numbers,
            source_lines_len: 0,
            source_lines_to_collect: 0,

            frames_ptr: frames_slice.as_mut_ptr(),
            frames_len: frames_slice.len().min(usize::from(u8::MAX)) as u8,
            frames_cap: frames_slice.len().min(usize::from(u8::MAX)) as u8,
            frames_source: ZigStackTraceSource::NONE,

            referenced_source_provider: None,
        }
    }

    /// Owned copy of the frames and source lines, with source URLs remapped
    /// relative to `root_path`.
    pub(crate) fn snapshot(&self, root_path: &[u8]) -> exception_list::StackTrace {
        let mut source_lines = Vec::new();
        let mut iter = self.source_line_iterator();
        if iter.get_length() > 0 {
            while let Some(source) = iter.next() {
                source_lines.push(exception_list::SourceLine {
                    line: source.line,
                    text: Box::from(source.trimmed_text()),
                });
            }
        }

        exception_list::StackTrace {
            source_lines,
            frames: self
                .frames()
                .iter()
                .map(|frame| frame.snapshot(root_path))
                .collect(),
        }
    }

    pub fn frames(&self) -> &[ZigStackFrame<'a>] {
        // SAFETY: C++ and `truncate_frames` keep `frames_len` within `frames_cap`.
        unsafe { slice::from_raw_parts(self.frames_ptr, self.frames_len as usize) }
    }

    pub(crate) fn frames_mut(&mut self) -> &mut [ZigStackFrame<'a>] {
        // SAFETY: as in `frames`.
        unsafe { slice::from_raw_parts_mut(self.frames_ptr, self.frames_len as usize) }
    }

    pub(crate) fn truncate_frames(&mut self, len: u8) {
        self.frames_len = self.frames_len.min(len);
    }

    /// Leaves out the frames of the throw where those of the error's own stack show it. Only the ones of a text,
    /// `error.stack`, may: C++ has compared the functions themselves of the others.
    pub(crate) fn leave_out_repeated_frames(&mut self) {
        let frames = self.frames();
        let made = frames.iter().take_while(|it| !it.is_of_throw).count();
        let (made, thrown) = frames.split_at(made);
        if self.frames_source == ZigStackTraceSource::NONE
            && ZigStackFrame::lists_throw(made, thrown)
        {
            let length = made.len() as u8;
            self.truncate_frames(length);
        }
    }

    /// `lines[i]` is the text of line `last_line - i`.
    pub(crate) fn set_source_lines(&mut self, lines: &[&'a [u8]], last_line: i32) {
        *self.source_lines = [StringOrView::EMPTY; SOURCE_LINES_COUNT];
        self.source_lines_numbers.fill(0);
        let slots = (self.source_lines.iter_mut()).zip(self.source_lines_numbers.iter_mut());
        for ((text, number), (line, i)) in slots.zip(lines.iter().zip(0..)) {
            *text = StringOrView::from_bytes(line);
            *number = last_line - i;
        }
        self.source_lines_len = lines.len().min(SOURCE_LINES_COUNT) as u8;
    }

    /// The populated source-line numbers (`[0..source_lines_len]`).
    #[inline]
    pub(crate) fn source_line_numbers(&self) -> Take<slice::Iter<'_, i32>> {
        let len = usize::from(self.source_lines_len);
        self.source_lines_numbers.iter().take(len)
    }

    pub(crate) fn source_line_iterator(&self) -> SourceLineIterator<'_, 'a> {
        let last = self.source_line_numbers().rposition(|&num| num >= 0);
        SourceLineIterator {
            trace: self,
            remaining: last.map_or(0, |last| last + 1),
        }
    }
}

pub(crate) struct SourceLineIterator<'t, 'a> {
    trace: &'t ZigStackTrace<'a>,
    remaining: usize,
}

pub(crate) struct SourceLine<'a> {
    pub line: i32,
    pub text: Utf8Bytes<'a>,
}

impl SourceLine<'_> {
    /// The line as it should be displayed: surrounding newlines and trailing
    /// indentation removed.
    pub(crate) fn trimmed_text(&self) -> &[u8] {
        let text = bun_core::trim(self.text.slice(), b"\n");
        let text = text.strip_prefix("\u{2028}".as_bytes()).unwrap_or(text);
        let text = text.strip_prefix("\u{2029}".as_bytes()).unwrap_or(text);
        bun_core::trim_right(text, b"\t ")
    }
}

impl<'t> SourceLineIterator<'t, '_> {
    fn get_length(&self) -> usize {
        let lines = self.trace.source_lines.iter().take(self.remaining);
        lines.map(|text| text.length()).sum()
    }

    pub(crate) fn until_last(&mut self) -> Option<SourceLine<'t>> {
        if self.remaining < 2 {
            return None;
        }
        self.next()
    }

    pub(crate) fn next(&mut self) -> Option<SourceLine<'t>> {
        let lines = (self.trace.source_lines_numbers.iter()).zip(self.trace.source_lines.iter());
        let (&line, text) = lines.take(self.remaining).next_back()?;
        self.remaining -= 1;
        Some(SourceLine {
            line,
            text: text.to_utf8(),
        })
    }
}
