//! UTF-8 text for a `CollationIterator`. An ill-formed sequence is U+FFFD. ICU4C: utf8collationiterator.cpp

use crate::common::normalizer2::get_nfd_instance;
use crate::common::normalizer2impl::get_fcd16;
use crate::common::sink::{TextBuf, TextSink, WritableAlias};
use crate::common::slice_ext::SliceExt;
use crate::common::utypes::*;
use crate::common::{utf8, utf16};
use crate::i18n::collationdata::CollationData;
use crate::i18n::collationfcd::{
    CacheLookup, Direction, SegmentCache, has_tccc, is_fcd16_of_tibetan_composite_vowel,
    lead_or_bmp, may_have_lccc, maybe_tibetan_composite_vowel,
};
use crate::i18n::collationiterator::{BufferId, INPUT_BUFFER, Text};
use crate::i18n::collationtrie::Mapping;

#[derive(Clone, Copy, PartialEq)]
enum State {
    /// `start..pos` passes the check.
    CheckFwd,
    /// `pos..limit` passes the check.
    CheckBwd,
    /// `start..limit` passes the check.
    InFcdSegment,
    /// `start..limit` has failed the check. `pos` is an index in `normalized`.
    InNormalized,
}

/// UTF-8 text that is checked for FCD incrementally and normalized where necessary.
pub(crate) struct FcdUtf8Text<'a> {
    u8: &'a [u8],
    pos: usize,
    state: State,
    start: usize,
    limit: usize,
    normalized: Vec<u16>,
    cache: SegmentCache,
}

impl<'a> FcdUtf8Text<'a> {
    #[inline(always)]
    pub(crate) fn new(text: &'a [u8], pos: usize) -> Self {
        Self {
            u8: text,
            pos,
            state: State::CheckFwd,
            start: pos,
            limit: 0,
            normalized: Vec::new(),
            cache: SegmentCache::default(),
        }
    }

    /// Returns whether there may be no FCD boundary after `c`, which ends at `pos`.
    #[inline(always)]
    fn may_fail_fcd_after(&self, c: u32) -> bool {
        has_tccc(lead_or_bmp(c)) && self.needs_check_after_tccc(c)
    }

    #[inline(always)]
    fn needs_check_after_tccc(&self, c: u32) -> bool {
        maybe_tibetan_composite_vowel(c) || self.next_has_lccc()
    }

    fn next_has_lccc(&self) -> bool {
        self.pos != self.u8.len() && may_have_lccc(utf8::next_or_fffd(self.u8, &mut { self.pos }))
    }

    /// Returns whether there may be no FCD boundary before `c`, which starts at `pos`.
    fn may_fail_fcd_before(&self, c: u32) -> bool {
        may_have_lccc(c)
            && (maybe_tibetan_composite_vowel(c)
                || (self.pos != 0
                    && has_tccc(lead_or_bmp(utf8::prev_or_fffd(self.u8, &mut { self.pos })))))
    }

    /// Called in `CheckBwd`, which leads to a segment that may be empty, or at the end of a segment.
    fn switch_to_forward(&mut self) {
        if self.state == State::CheckBwd {
            (self.start, self.state) = (self.pos, State::InFcdSegment);
        } else {
            if self.state == State::InNormalized {
                (self.start, self.pos) = (self.limit, self.limit);
            }
            self.state = State::CheckFwd;
        }
    }

    /// Called in `CheckFwd`, which leads to a segment that may be empty, or at the start of a segment.
    fn switch_to_backward(&mut self) {
        if self.state == State::CheckFwd {
            (self.limit, self.state) = (self.pos, State::InFcdSegment);
        } else {
            if self.state == State::InNormalized {
                (self.limit, self.pos) = (self.start, self.start);
            }
            self.state = State::CheckBwd;
        }
    }

    /// Checks the segment that starts at `pos`, which is not the end of the text.
    fn find_next_segment(&mut self) -> Result<CacheLookup, UErrorCode> {
        let (mut limit, mut prev_cc, mut fails) = (self.pos, 0, false);
        while limit != self.u8.len() {
            let mut after = limit;
            let fcd16 = get_fcd16(utf8::next_or_fffd(self.u8, &mut after));
            let lead_cc = fcd16 >> 8;
            if lead_cc == 0 && limit != self.pos {
                break;
            }
            limit = after;
            fails |= prev_cc > lead_cc || is_fcd16_of_tibetan_composite_vowel(fcd16);
            // Every character with lccc != 0 has tccc != 0, so a failing segment extends to the next starter.
            prev_cc = fcd16 & 0xff;
            if prev_cc == 0 {
                break;
            }
        }
        if fails {
            return self.normalize(self.pos, limit, Direction::Forward);
        }
        self.cache
            .insert_passed(self.pos, limit, Direction::Forward);
        Ok(CacheLookup::Passed(limit))
    }

    /// Checks the segment that ends at `pos`, which is not 0.
    fn find_previous_segment(&mut self) -> Result<CacheLookup, UErrorCode> {
        let (mut start, mut next_cc, mut fails) = (self.pos, 0xff, false);
        while start != 0 && next_cc != 0 {
            let mut before = start;
            let fcd16 = get_fcd16(utf8::prev_or_fffd(self.u8, &mut before));
            let trail_cc = fcd16 & 0xff;
            if trail_cc == 0 && start != self.pos {
                break;
            }
            start = before;
            fails |= trail_cc > next_cc || is_fcd16_of_tibetan_composite_vowel(fcd16);
            next_cc = fcd16 >> 8;
        }
        if fails {
            return self.normalize(start, self.pos, Direction::Backward);
        }
        self.cache
            .insert_passed(self.pos, start, Direction::Backward);
        Ok(CacheLookup::Passed(start))
    }

    /// Decomposes `start..limit`, which is well-formed because all its characters have a non-zero FCD value.
    fn normalize(
        &mut self,
        start: usize,
        limit: usize,
        direction: Direction,
    ) -> Result<CacheLookup, UErrorCode> {
        let mut stack_buffer = [0; 32];
        let mut segment = WritableAlias::new(&mut stack_buffer, 0);
        let mut i = start;
        while i < limit {
            segment.add_code_point(utf8::next_or_fffd(self.u8, &mut i));
        }
        if segment.is_bogus() {
            return Err(U_MEMORY_ALLOCATION_ERROR);
        }
        self.cache.save_current(&mut self.normalized, segment.len());
        get_nfd_instance()
            .normalize(segment.as_slice(), &mut self.normalized)
            .map(|()| {
                self.cache.insert_decomposed(start, limit, direction);
                CacheLookup::Decomposed(start, limit)
            })
    }

    /// Enters the segment at `pos`.
    fn enter_segment(&mut self, direction: Direction) -> Result<(), UErrorCode> {
        let cached = self.cache.lookup(&mut self.normalized, self.pos, direction);
        let segment = match (cached, direction) {
            (Some(segment), _) => segment,
            (None, Direction::Forward) => self.find_next_segment()?,
            (None, Direction::Backward) => self.find_previous_segment()?,
        };
        match segment {
            CacheLookup::Passed(end) => {
                *match direction {
                    Direction::Forward => &mut self.limit,
                    Direction::Backward => &mut self.start,
                } = end;
                self.state = State::InFcdSegment;
            }
            CacheLookup::Decomposed(start, limit) => {
                (self.start, self.limit, self.state) = (start, limit, State::InNormalized);
                self.pos = match direction {
                    Direction::Forward => 0,
                    Direction::Backward => self.normalized.len(),
                };
            }
        }
        Ok(())
    }
}

impl FcdUtf8Text<'_> {
    /// Called in `CheckFwd` before the end. Perf: the frame is small as long as the check is out of line.
    #[inline(never)]
    fn next_unit_to_check(&mut self) -> Result<Option<u32>, UErrorCode> {
        let mut after = self.pos;
        let c = utf8::next_or_fffd(self.u8, &mut after);
        let before = std::mem::replace(&mut self.pos, after);
        if has_tccc(lead_or_bmp(c)) {
            return self.check_after_tccc(c, before);
        }
        Ok(Some(c))
    }

    #[inline(never)]
    fn check_after_tccc(&mut self, c: u32, before: usize) -> Result<Option<u32>, UErrorCode> {
        if !self.needs_check_after_tccc(c) {
            return Ok(Some(c));
        }
        self.pos = before;
        self.enter_segment(Direction::Forward)?;
        self.next_unit()
    }

    /// Returns a code point, or a code unit of a normalized segment.
    #[inline(never)]
    fn next_unit(&mut self) -> Result<Option<u32>, UErrorCode> {
        loop {
            match self.state {
                State::CheckFwd if self.pos == self.u8.len() => return Ok(None),
                State::CheckFwd => return self.next_unit_to_check(),
                State::InFcdSegment if self.pos != self.limit => {
                    return Ok(Some(utf8::next_or_fffd(self.u8, &mut self.pos)));
                }
                State::InNormalized if self.pos != self.normalized.len() => {
                    self.pos += 1;
                    return Ok(Some(self.normalized.at(self.pos - 1).into()));
                }
                _ => self.switch_to_forward(),
            }
        }
    }
}

/// Perf: if it is inlined, comparisons of ASCII load the fields of the trie, too.
#[inline(never)]
fn mapping(data: &CollationData, c: u32) -> Mapping {
    match u16::try_from(c) {
        Ok(unit) => data.trie.mapping_of_u16_single_lead(unit),
        Err(_) => Mapping::Ce32(data.trie.get_from_supp(c)),
    }
}

impl Text for FcdUtf8Text<'_> {
    /// Returns lead surrogates inside a normalized segment.
    #[inline(always)]
    fn next_ce32(&mut self, data: &CollationData) -> Result<Option<(u32, Mapping)>, UErrorCode> {
        let unit = match (self.state, self.u8.get(self.pos)) {
            (State::CheckFwd, Some(&b)) if utf8::is_single(b) => {
                self.pos += 1;
                return Ok(Some((b.into(), Mapping::Ce32(data.trie.get_from_ascii(b)))));
            }
            (State::CheckFwd, Some(_)) => self.next_unit_to_check(),
            _ => self.next_unit(),
        };
        Ok(unit?.map(|c| (c, mapping(data, c))))
    }

    fn next_trail_surrogate(&mut self) -> Option<u32> {
        let trail = self
            .normalized
            .get(self.pos)
            .map(|&unit| u32::from(unit))
            .filter(|&unit| utf16::is_trail(unit));
        self.pos += usize::from(trail.is_some());
        trail
    }

    fn next(&mut self) -> Result<Option<u32>, UErrorCode> {
        loop {
            match self.state {
                State::CheckFwd => {
                    if self.pos == self.u8.len() {
                        return Ok(None);
                    }
                    let before = self.pos;
                    let c = utf8::next_or_fffd(self.u8, &mut self.pos);
                    if !self.may_fail_fcd_after(c) {
                        return Ok(Some(c));
                    }
                    self.pos = before;
                    self.enter_segment(Direction::Forward)?;
                }
                State::InFcdSegment if self.pos != self.limit => {
                    return Ok(Some(utf8::next_or_fffd(self.u8, &mut self.pos)));
                }
                State::InNormalized if self.pos != self.normalized.len() => {
                    return Ok(Some(utf16::next(&self.normalized, &mut self.pos)));
                }
                _ => self.switch_to_forward(),
            }
        }
    }

    fn previous(&mut self) -> Result<Option<u32>, UErrorCode> {
        loop {
            match self.state {
                State::CheckBwd => {
                    if self.pos == 0 {
                        return Ok(None);
                    }
                    let after = self.pos;
                    let c = utf8::prev_or_fffd(self.u8, &mut self.pos);
                    if !self.may_fail_fcd_before(c) {
                        return Ok(Some(c));
                    }
                    self.pos = after;
                    self.enter_segment(Direction::Backward)?;
                }
                State::InFcdSegment if self.pos != self.start => {
                    return Ok(Some(utf8::prev_or_fffd(self.u8, &mut self.pos)));
                }
                State::InNormalized if self.pos != 0 => {
                    return Ok(Some(utf16::prev(&self.normalized, &mut self.pos)));
                }
                _ => self.switch_to_backward(),
            }
        }
    }

    fn position(&self) -> (BufferId, usize) {
        if self.state == State::InNormalized {
            ((self.start, self.limit), self.pos)
        } else {
            (INPUT_BUFFER, self.pos)
        }
    }
}
