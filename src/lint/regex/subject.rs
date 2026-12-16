//! Text in the form that JavaScriptCore reads: Latin-1 or UTF-16.

use super::wtf8;
use bun_core::strings;
use bun_yarr::{NO_MATCH, Text};
use smallvec::SmallVec;

/// UTF-8 or WTF-8 text, plus its UTF-16 form unless it's ASCII, which is already Latin-1. Built
/// once for all searches in a text.
pub(super) struct Subject<'t> {
    bytes: &'t [u8],
    utf16: Option<Utf16>,
}

#[derive(Default)]
struct Utf16 {
    units: SmallVec<[u16; 128]>,
    /// The start of each of `units` in `bytes`, then the length of `bytes`. Empty if `with_offsets` was false.
    offsets: SmallVec<[u32; 128]>,
}

impl<'t> Subject<'t> {
    /// The maximum length of a JavaScriptCore string.
    const MAX_LEN: usize = i32::MAX as usize;

    /// `with_offsets` is needed for [`Subject::index_of`] and [`Subject::to_offsets`].
    #[inline]
    pub(super) fn new(bytes: &'t [u8], with_offsets: bool) -> Self {
        let mut subject = Subject { bytes, utf16: None };
        if let Some(first) = strings::first_non_ascii(bytes)
            && !subject.is_too_long()
        {
            subject.transcode(first as usize, with_offsets);
        }
        subject
    }

    /// `first` is the offset of the first non-ASCII byte.
    #[cold]
    fn transcode(&mut self, first: usize, with_offsets: bool) {
        let bytes = self.bytes;
        let Utf16 { units, offsets } = self.utf16.insert(Utf16::default());
        units.reserve(bytes.len());
        let head = bytes.get(..first).unwrap_or_default();
        units.extend(head.iter().map(|byte| u16::from(*byte)));
        if with_offsets {
            offsets.reserve(bytes.len() + 1);
            offsets.extend(0..first as u32);
        }
        let mut at = first;
        while at < bytes.len() {
            let (c, len) = wtf8::code_point_at(bytes, at);
            if with_offsets {
                offsets.push(at as u32);
            }
            if c > 0xFFFF {
                units.push(wtf8::lead_surrogate(c) as u16);
                units.push(wtf8::trail_surrogate(c) as u16);
                if with_offsets {
                    offsets.push(at as u32 + 2);
                }
            } else {
                units.push(c as u16);
            }
            at += len;
        }
        if with_offsets {
            offsets.push(bytes.len() as u32);
        }
    }

    #[inline]
    pub(super) fn bytes(&self) -> &'t [u8] {
        self.bytes
    }

    #[inline]
    pub(super) fn is_too_long(&self) -> bool {
        self.bytes.len() > Self::MAX_LEN
    }

    #[inline]
    pub(super) fn text(&self) -> Text<'_> {
        match &self.utf16 {
            None => Text::Latin1(self.bytes),
            Some(utf16) => Text::Utf16(&utf16.units),
        }
    }

    /// If the byte offset `offset` is in the middle of a code point, returns that code point's
    /// start. Otherwise returns `offset`.
    #[inline]
    pub(super) fn code_point_start(&self, offset: usize) -> usize {
        if self.utf16.is_none() {
            return offset;
        }
        strings::wtf8_codepoint_start(self.bytes, offset)
    }

    /// The index in [`Subject::text`] of the unit that starts at or after the byte offset `offset`.
    #[inline]
    pub(super) fn index_of(&self, offset: usize) -> u32 {
        let Some(Utf16 { offsets, .. }) = &self.utf16 else {
            return offset as u32;
        };
        offsets.partition_point(|start| (*start as usize) < offset) as u32
    }

    /// True if `index` in [`Subject::text`] is between the halves of a surrogate pair.
    #[inline]
    pub(super) fn splits_pair(&self, index: u32) -> bool {
        let (Some(utf16), Some(before)) = (&self.utf16, (index as usize).checked_sub(1)) else {
            return false;
        };
        matches!(
            utf16.units.get(before..before + 2),
            Some([0xD800..=0xDBFF, 0xDC00..=0xDFFF])
        )
    }

    /// Converts indices in [`Subject::text`] to byte offsets.
    #[inline]
    pub(super) fn to_offsets(&self, indices: &mut [u32]) {
        let Some(Utf16 { offsets, .. }) = &self.utf16 else {
            return;
        };
        for index in indices {
            *index = offsets.get(*index as usize).copied().unwrap_or(NO_MATCH);
        }
    }
}
