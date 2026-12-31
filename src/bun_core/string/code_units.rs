//! What `WTF::StringView` does, for an [`EncodedSlice`] of Latin-1 or UTF-16.
#![forbid(unsafe_code)]

use core::cmp::Ordering;

use bun_alloc::AllocError;

use bun_simdutf_sys::simdutf::WithUtf8Len;

use super::{EncodedSlice, Utf8Bytes};
use crate::strings::{self, ByteSet, CodeUnits};
use crate::strings_impl::{append_latin1_as_utf8, append_utf16_as_utf8};

#[inline]
fn to_ascii_lowercase(unit: u16) -> u16 {
    unit | (u16::from(unit.wrapping_sub(u16::from(b'A')) < 26) << 5)
}

const EACH: u64 = u64::MAX / 0xff;

/// The first four bytes and the last four, in this order.
#[inline]
fn ends(bytes: &[u8]) -> Option<u64> {
    let [first, last] = [*bytes.first_chunk()?, *bytes.last_chunk()?].map(u32::from_be_bytes);
    Some((u64::from(first) << 32) | u64::from(last))
}

/// The bits in which eight bytes differ, but for the case of letters.
#[inline]
fn difference_ignoring_case(a: u64, b: u64) -> u64 {
    let lowercase = (a | (EACH * 0x20)) & (EACH * 0x7f);
    let is_from_a = lowercase + EACH * u64::from(0x80 - b'a');
    let is_after_z = lowercase + EACH * u64::from(0x7f - b'z');
    let is_letter = is_from_a & !is_after_z & !a & (EACH * 0x80);
    (a ^ b) & !(is_letter >> 2)
}

#[inline]
fn latin1_has_ascii_uppercase(units: &[u8]) -> bool {
    let has_it = |word: u64| {
        let ascii = word & (EACH * 0x7f);
        let is_from_a = ascii + EACH * u64::from(0x80 - b'A');
        let is_after_z = ascii + EACH * u64::from(0x7f - b'Z');
        is_from_a & !is_after_z & !word & (EACH * 0x80) != 0
    };
    if units.len() > 16 {
        return bun_highway::has_ascii_uppercase(units);
    }
    match units.first_chunk().zip(units.last_chunk()) {
        Some((&first, &last)) => {
            has_it(u64::from_ne_bytes(first)) | has_it(u64::from_ne_bytes(last))
        }
        None => ends(units).map_or_else(|| units.iter().any(u8::is_ascii_uppercase), has_it),
    }
}

/// They have the same length.
#[inline]
pub(super) fn bytes_eq(a: &[u8], b: &[u8]) -> bool {
    #[inline]
    fn ends_eq<const N: usize>(a: &[u8], b: &[u8]) -> Option<bool> {
        let is_first_same = a.first_chunk::<N>()? == b.first_chunk()?;
        Some(is_first_same & (a.last_chunk::<N>()? == b.last_chunk()?))
    }
    let b = &b[..a.len()];
    if a.len() < 8 {
        return (ends_eq::<4>(a, b).or_else(|| ends_eq::<2>(a, b)))
            .unwrap_or_else(|| a.first() == b.first());
    }
    ends_eq::<16>(a, b).or_else(|| ends_eq::<8>(a, b)) == Some(true)
        && (a.len() <= 32 || core::ptr::eq(a, b) || a == b)
}

/// The bits in which any of the first and the last eight bytes differ, at the place they have in a byte.
#[inline]
fn difference_of_ends(a: &[u8], b: &[u8]) -> u64 {
    #[inline]
    fn of<const N: usize>(a: &[u8], b: &[u8], word: impl Fn([u8; N]) -> u64) -> Option<u64> {
        let first = word(*a.first_chunk()?) ^ word(*b.first_chunk()?);
        Some(first | (word(*a.last_chunk()?) ^ word(*b.last_chunk()?)))
    }
    (of(a, b, u64::from_ne_bytes))
        .or_else(|| of(a, b, |it| u32::from_ne_bytes(it).into()))
        .or_else(|| of(a, b, |it| u16::from_ne_bytes(it).into()))
        .or_else(|| of(a, b, |[it]| it.into()))
        .unwrap_or(0)
}

/// They have the same length.
#[inline]
pub(super) fn latin1_eq_ignore_ascii_case(a: &[u8], b: &[u8]) -> bool {
    #[inline(never)]
    fn compare(a: &[u8], b: &[u8]) -> bool {
        let is_same = |(a, b): (&[u8; 8], &[u8; 8])| {
            difference_ignoring_case(u64::from_ne_bytes(*a), u64::from_ne_bytes(*b)) == 0
        };
        if let Some(last) = a.last_chunk().zip(b.last_chunk()) {
            return is_same(last) && (a.as_chunks().0.iter().zip(b.as_chunks().0)).all(is_same);
        }
        match ends(a).zip(ends(b)) {
            Some((a, b)) => difference_ignoring_case(a, b) == 0,
            None => a.iter().zip(b).all(|(a, b)| a.eq_ignore_ascii_case(b)),
        }
    }
    let b = &b[..a.len()];
    let difference = difference_of_ends(a, b);
    difference & !(EACH * 0x20) == 0 && ((difference == 0 && a.len() <= 16) || compare(a, b))
}

/// As `a.cmp(b)`, without a call.
#[inline]
pub fn cmp_short(a: &[u8], b: &[u8]) -> Ordering {
    let common = a.len().min(b.len());
    let (x, y) = (&a[..common], &b[..common]);
    let order = if let Some(last) = x.last_chunk().zip(y.last_chunk()) {
        let mut chunks = x.as_chunks().0.iter().zip(y.as_chunks().0);
        let (x, y) = chunks.find(|(x, y)| x != y).unwrap_or(last);
        u64::from_be_bytes(*x).cmp(&u64::from_be_bytes(*y))
    } else if let Some((x, y)) = ends(x).zip(ends(y)) {
        x.cmp(&y)
    } else {
        x.iter().cmp(y)
    };
    order.then(a.len().cmp(&b.len()))
}

/// The lowest bit that is set is in the lowest byte that is `character`.
#[inline]
fn find_in_chunk(chunk: u64, character: u8) -> u64 {
    let zero_where_equal = chunk ^ (EACH * u64::from(character));
    zero_where_equal.wrapping_sub(EACH) & !zero_where_equal & (EACH * 0x80)
}

#[inline]
fn index_in_chunk<T: Copy + Eq>(chunk: &[T; 16], unit: T) -> Option<usize> {
    let found = (chunk.iter().zip(0..)).fold(0, |all, (&it, at)| all | u16::from(it == unit) << at);
    (found != 0).then(|| found.trailing_zeros() as usize)
}

#[inline(never)]
fn utf16_near_index_of(units: &[u16], unit: u16) -> Option<usize> {
    (units.iter().take(4).position(|&it| it == unit)).or_else(|| utf16_index_of(units, unit))
}

#[inline(never)]
fn utf16_index_of(units: &[u16], unit: u16) -> Option<usize> {
    let (near, far) = units.split_at(units.len().min(64));
    let Some(last) = near.last_chunk() else {
        return near.iter().position(|&it| it == unit);
    };
    let chunks = near.as_chunks().0.iter().zip((0..).step_by(16));
    (chunks.chain([(last, near.len() - 16)]))
        .find_map(|(chunk, start)| Some(start + index_in_chunk(chunk, unit)?))
        .or_else(|| Some(near.len() + strings::index_of_scalar(far, unit)?))
}

/// Copies what `text` has before `stop`, and returns its length. `to` is no shorter than `text`, and is overwritten past the copy.
#[inline]
pub fn copy_replacing_until<const OLD: u8, const NEW: u8>(
    text: &[u8],
    stop: u8,
    to: &mut [u8],
) -> usize {
    let replace = |it| if it == OLD { NEW } else { it };
    let ((chunks, rest), to) = (text.as_chunks::<16>(), &mut to[..text.len()]);
    let mut length = 0;
    for (from, to) in chunks.iter().zip(to.as_chunks_mut().0) {
        *to = from.map(replace);
        if let Some(index) = index_in_chunk(from, stop) {
            return length + index;
        }
        length += 16;
    }
    for (to, &it) in to[length..].iter_mut().zip(rest) {
        if it == stop {
            break;
        }
        *to = replace(it);
        length += 1;
    }
    length
}

#[inline]
fn index_in_word(word: [u8; 8], character: u8) -> Option<usize> {
    let found = find_in_chunk(u64::from_le_bytes(word), character);
    (found != 0).then(|| found.trailing_zeros() as usize / 8)
}

/// It is none of the first eight `units`.
#[inline(never)]
fn latin1_index_after_eight(units: &[u8], character: u8) -> Option<usize> {
    if let Some(next) = units[8..].first_chunk() {
        return (index_in_chunk(next, character).map(|it| 8 + it))
            .or_else(|| strings::index_of_char_pos(units, character, 8 + 16));
    }
    match units.last_chunk() {
        Some(last) => Some(units.len() - 16 + index_in_chunk(last, character)?),
        None => Some(units.len() - 8 + index_in_word(*units.last_chunk()?, character)?),
    }
}

/// For a loop over many short parts, each of which would pay for a call.
#[inline]
fn near_index_of(units: &[u8], character: u8) -> Option<usize> {
    let Some(&first) = units.first_chunk() else {
        return strings::index_of_char_usize(units, character);
    };
    index_in_word(first, character).or_else(|| latin1_index_after_eight(units, character))
}

#[inline]
fn split_at_unit<T>(units: &[T], index: usize) -> Option<(&[T], &[T])> {
    let (before, rest) = units.split_at_checked(index)?;
    Some((before, rest.get(1..)?))
}

#[inline]
fn short_latin1_contains(units: &[u8], character: u8) -> bool {
    let is_in = |chunk: u64| find_in_chunk(chunk, character) != 0;
    if let Some(last) = units.last_chunk() {
        let is_in = |chunk: &[u8; 8]| is_in(u64::from_ne_bytes(*chunk));
        return is_in(last) || units.as_chunks().0.iter().any(is_in);
    }
    ends(units).map_or_else(|| strings::contains_char(units, character), is_in)
}

#[inline]
fn trim<T: Copy + Into<u16>>(mut units: &[T], predicate: impl Fn(u16) -> bool) -> &[T] {
    while let [first, rest @ ..] = units
        && predicate((*first).into())
    {
        units = rest;
    }
    while let [rest @ .., last] = units
        && predicate((*last).into())
    {
        units = rest;
    }
    units
}

impl<'a> EncodedSlice<'a> {
    #[inline(always)]
    pub fn code_units(self) -> CodeUnits<'a> {
        debug_assert!(!self.is_utf8());
        self.raw_code_units()
    }

    #[inline]
    pub fn get(self, index: usize) -> Option<u16> {
        match self.code_units() {
            CodeUnits::U8(units) => units.get(index).map(|&unit| unit.into()),
            CodeUnits::U16(units) => units.get(index).copied(),
        }
    }

    #[inline]
    pub fn index_of_ascii(self, character: u8) -> Option<usize> {
        match self.code_units() {
            CodeUnits::U8(units) => strings::index_of_scalar(units, character),
            CodeUnits::U16(units) => utf16_index_of(units, character.into()),
        }
    }

    #[inline]
    pub fn contains_ascii(self, character: u8) -> bool {
        match self.code_units() {
            _ if self.len > 32 => self.index_of_ascii(character).is_some(),
            CodeUnits::U8(units) => short_latin1_contains(units, character),
            CodeUnits::U16(units) => {
                (units.iter()).fold(false, |found, &unit| found | (unit == u16::from(character)))
            }
        }
    }

    pub fn last_index_of_ascii(self, character: u8) -> Option<usize> {
        match self.code_units() {
            CodeUnits::U8(units) => strings::last_index_of_char_t(units, character),
            CodeUnits::U16(units) => strings::last_index_of_char_t(units, character.into()),
        }
    }

    /// What comes before and after the first `separator`.
    #[inline]
    pub fn split_once_ascii(self, separator: u8) -> Option<(Self, Self)> {
        match self.code_units() {
            CodeUnits::U8(units) => {
                let (before, after) = split_at_unit(units, near_index_of(units, separator)?)?;
                Some((Self::latin1(before), Self::latin1(after)))
            }
            CodeUnits::U16(units) => {
                let index = utf16_near_index_of(units, separator.into())?;
                let (before, after) = split_at_unit(units, index)?;
                Some((Self::utf16(before), Self::utf16(after)))
            }
        }
    }

    /// As `split()` of JavaScript.
    #[inline]
    pub fn split_ascii(self, separator: u8) -> impl Iterator<Item = Self> + Clone {
        let mut rest = Some(self);
        core::iter::from_fn(move || {
            let all = rest.take()?;
            let Some((before, after)) = all.split_once_ascii(separator) else {
                return Some(all);
            };
            rest = Some(after);
            Some(before)
        })
    }

    /// As [`Self::split_ascii`], without what is empty.
    #[inline]
    pub fn non_empty_parts(self, separator: u8) -> impl Iterator<Item = Self> {
        let mut rest = self;
        core::iter::from_fn(move || {
            let all = rest.trim_start_matches(|it| it == u16::from(separator));
            let part;
            (part, rest) = (all.split_once_ascii(separator)).unwrap_or((all, Self::EMPTY));
            (part.len > 0).then_some(part)
        })
    }

    #[inline]
    pub fn position(self, predicate: impl Fn(u16) -> bool) -> Option<usize> {
        match self.code_units() {
            CodeUnits::U8(units) => units.iter().position(|&unit| predicate(unit.into())),
            CodeUnits::U16(units) => units.iter().position(|&unit| predicate(unit)),
        }
    }

    #[inline]
    pub fn all(self, predicate: impl Fn(u16) -> bool) -> bool {
        self.position(|unit| !predicate(unit)).is_none()
    }

    #[inline]
    pub fn count(self, predicate: impl Fn(u16) -> bool) -> usize {
        match self.code_units() {
            CodeUnits::U8(units) => units.iter().filter(|&&unit| predicate(unit.into())).count(),
            CodeUnits::U16(units) => units.iter().filter(|&&unit| predicate(unit)).count(),
        }
    }

    /// How many code units at the start satisfy `predicate`.
    #[inline]
    pub fn count_while(self, predicate: impl Fn(u16) -> bool) -> usize {
        self.position(|unit| !predicate(unit)).unwrap_or(self.len)
    }

    #[inline]
    pub fn trim_start_matches(self, predicate: impl Fn(u16) -> bool) -> Self {
        self.substring(self.count_while(predicate))
    }

    #[inline]
    pub fn trim_end_matches(self, predicate: impl Fn(u16) -> bool) -> Self {
        let last = match self.code_units() {
            CodeUnits::U8(units) => units.iter().rposition(|&unit| !predicate(unit.into())),
            CodeUnits::U16(units) => units.iter().rposition(|&unit| !predicate(unit)),
        };
        self.trunc(last.map_or(0, |last| last + 1))
    }

    #[inline]
    pub fn trim_matches(self, predicate: impl Fn(u16) -> bool) -> Self {
        match self.code_units() {
            CodeUnits::U8(units) => Self::latin1(trim(units, predicate)),
            CodeUnits::U16(units) => Self::utf16(trim(units, predicate)),
        }
    }

    #[inline]
    pub fn is_made_of(self, set: &ByteSet) -> bool {
        match self.code_units() {
            CodeUnits::U8(units) => set.contains_all(units),
            CodeUnits::U16(_) => self.all(|it| u8::try_from(it).is_ok_and(|it| set.contains(it))),
        }
    }

    #[inline]
    pub fn is_ascii(self) -> bool {
        match self.code_units() {
            CodeUnits::U8(units) => strings::is_all_ascii(units),
            CodeUnits::U16(units) => units.iter().fold(0, |all, unit| all | unit) < 0x80,
        }
    }

    /// An unpaired surrogate becomes U+FFFD. It fails for 2 GiB or more, or if there is no memory.
    #[inline]
    pub fn try_to_utf8(self) -> Result<Utf8Bytes<'a>, AllocError> {
        match self.code_units() {
            CodeUnits::U8(ascii) if strings::is_all_ascii(ascii) => Ok(Utf8Bytes::Borrowed(ascii)),
            _ => self.try_convert_to_utf8().map(Utf8Bytes::Owned),
        }
    }

    fn try_convert_to_utf8(self) -> Result<Vec<u8>, AllocError> {
        let mut utf8 = Vec::new();
        let mut reserve = |length| {
            let has_room = length <= i32::MAX as usize && utf8.try_reserve_exact(length).is_ok();
            has_room.then_some(()).ok_or(AllocError)
        };
        match self.code_units() {
            CodeUnits::U8(latin1) => {
                let input = WithUtf8Len::latin1(latin1);
                reserve(input.utf8_len())?;
                append_latin1_as_utf8(&mut utf8, input);
            }
            CodeUnits::U16(utf16) => {
                let input = WithUtf8Len::utf16_with_replacement(utf16);
                reserve(input.utf8_len())?;
                append_utf16_as_utf8(&mut utf8, input);
            }
        }
        Ok(utf8)
    }

    #[inline]
    pub fn is_latin1(self) -> bool {
        match self.code_units() {
            CodeUnits::U8(_) => true,
            // In chunks, so that a long text is not read to its end once it is known not to be.
            CodeUnits::U16(units) => {
                (units.chunks(256)).all(|it| it.iter().fold(0, |all, unit| all | unit) < 0x100)
            }
        }
    }

    #[inline]
    pub fn has_ascii_uppercase(self) -> bool {
        match self.code_units() {
            CodeUnits::U8(units) => latin1_has_ascii_uppercase(units),
            CodeUnits::U16(units) => bun_highway::has_ascii_uppercase16(units),
        }
    }

    #[inline]
    pub fn eq_code_units(self, other: EncodedSlice<'_>) -> bool {
        self.len == other.len
            && (self.tagged_ptr() == other.tagged_ptr() || self.eq_of_same_length(other))
    }

    #[inline]
    fn eq_of_same_length(self, other: EncodedSlice<'_>) -> bool {
        if let (CodeUnits::U8(a), CodeUnits::U8(b)) =
            (self.raw_code_units(), other.raw_code_units())
        {
            return bytes_eq(a, b);
        }
        self.wide_eq_code_units(other)
    }

    #[inline(never)]
    fn wide_eq_code_units(self, other: EncodedSlice<'_>) -> bool {
        match (self.code_units(), other.code_units()) {
            (CodeUnits::U16(a), CodeUnits::U16(b)) => a == b,
            _ => self.wide_eq(other, |unit| unit),
        }
    }

    #[inline]
    pub fn eq_ignore_ascii_case(self, other: EncodedSlice<'_>) -> bool {
        self.len == other.len
            && (self.tagged_ptr() == other.tagged_ptr()
                || self.eq_ignore_ascii_case_of_same_length(other))
    }

    #[inline]
    fn eq_ignore_ascii_case_of_same_length(self, other: EncodedSlice<'_>) -> bool {
        if let (CodeUnits::U8(a), CodeUnits::U8(b)) =
            (self.raw_code_units(), other.raw_code_units())
        {
            return latin1_eq_ignore_ascii_case(a, b);
        }
        self.wide_eq_ignore_ascii_case(other)
    }

    #[inline(never)]
    fn wide_eq_ignore_ascii_case(self, other: EncodedSlice<'_>) -> bool {
        self.wide_eq(other, to_ascii_lowercase)
    }

    /// They have the same length.
    fn wide_eq(self, other: EncodedSlice<'_>, fold: impl Fn(u16) -> u16) -> bool {
        fn eq<A: Copy + Into<u16>, B: Copy + Into<u16>>(
            a: &[A],
            b: &[B],
            fold: impl Fn(u16) -> u16,
        ) -> bool {
            let mut chunks = a.chunks(16).zip(b.chunks(16));
            chunks.all(|(a, b)| {
                let differences = (a.iter().zip(b)).map(|(&a, &b)| fold(a.into()) ^ fold(b.into()));
                differences.fold(0, |all, it| all | it) == 0
            })
        }
        match (self.code_units(), other.code_units()) {
            (CodeUnits::U8(a), CodeUnits::U8(b)) => eq(a, b, fold),
            (CodeUnits::U16(a), CodeUnits::U16(b)) => eq(a, b, fold),
            (CodeUnits::U8(a), CodeUnits::U16(b)) | (CodeUnits::U16(b), CodeUnits::U8(a)) => {
                eq(a, b, fold)
            }
        }
    }

    pub fn starts_with_ignore_ascii_case(self, prefix: &[u8]) -> bool {
        self.trunc(prefix.len())
            .eq_ignore_ascii_case(EncodedSlice::latin1(prefix))
    }

    /// `needle` is in lowercase. It looks at one place after the other.
    #[inline]
    pub fn contains_ignore_ascii_case<const N: usize>(self, needle: &[u8; N]) -> bool {
        #[inline]
        fn search<T: Copy + Into<u16>, const N: usize>(units: &[T], needle: &[u8; N]) -> bool {
            let is_same = |(&unit, &it): (&T, &u8)| {
                unit.into() | (u16::from(it.is_ascii_lowercase()) << 5) == u16::from(it)
            };
            (units.array_windows::<N>()).any(|window| window.iter().zip(needle).all(is_same))
        }
        match self.code_units() {
            CodeUnits::U8(units) => search(units, needle),
            CodeUnits::U16(units) => search(units, needle),
        }
    }

    /// As `<` on the strings of JavaScript.
    #[inline]
    pub fn cmp_code_units(self, other: EncodedSlice<'_>) -> Ordering {
        if let (CodeUnits::U8(a), CodeUnits::U8(b)) =
            (self.raw_code_units(), other.raw_code_units())
        {
            return cmp_short(a, b);
        }
        self.wide_cmp(other)
    }

    fn wide_cmp(self, other: EncodedSlice<'_>) -> Ordering {
        match (self.code_units(), other.code_units()) {
            (CodeUnits::U8(a), CodeUnits::U8(b)) => a.cmp(b),
            (CodeUnits::U16(a), CodeUnits::U16(b)) => {
                let chunks = a.as_chunks::<8>().0.iter().zip(b.as_chunks().0);
                let same = chunks.take_while(|(a, b)| a == b).count() * 8;
                a[same..].cmp(&b[same..])
            }
            (CodeUnits::U8(a), CodeUnits::U16(b)) => {
                (a.iter().map(|&a| u16::from(a))).cmp(b.iter().copied())
            }
            (CodeUnits::U16(a), CodeUnits::U8(b)) => {
                (a.iter().copied()).cmp(b.iter().map(|&b| u16::from(b)))
            }
        }
    }
}
