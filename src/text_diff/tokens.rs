//! The diff that the package `diff` (jsdiff) 9.0.0 gives.
//!
//! Of all shortest edit scripts its forward Myers search picks the one that, read from the end, takes an insertion
//! wherever that still leads to a shortest script, else a deletion, else a match. That depends only on which tokens
//! match, so whatever cannot change it is left out of the search: the common head, most of the common tail, and tokens
//! that only one side has.
//!
//! Texts are first searched as they are (`follow`). If that gives up, their tokens get a number each ([`diff_ids`]).
//! Past the limits on work the script can be longer than the shortest.

use core::cmp::Ordering;

use bun_core::identifier::is_identifier_part;
use bun_core::strings::{
    CodeUnits, PathByte, byte_bits, copy_u8_into_u16, count_char, is_js_whitespace,
};
use bun_core::{EncodedSlice, bytes_at, slice_as_bytes};
use bun_wyhash::Wyhash;

use crate::bit_rows::{Matches, diff_short};
use crate::follow::{Followed, Lines, Text, Tokens, Units, follow};
use crate::patch::trim;
use crate::{EMPTY, Elem, Hunk, Interner, Key, MAX_LEN, diff_shared_tokens, search_bounded};

/// A code unit of a JS string: Latin-1 or UTF-16.
pub trait Unit: PathByte + Into<u32> {
    /// `text.toLowerCase()`
    fn push_lowercase(text: &[Self], out: &mut Vec<Self>);
}
impl Unit for u8 {
    #[inline(never)]
    fn push_lowercase(text: &[u8], out: &mut Vec<u8>) {
        let is_upper =
            |unit: u8| unit.is_ascii_uppercase() | matches!(unit, 0xC0..=0xD6 | 0xD8..=0xDE);
        out.extend(text.iter().map(|&it| it | u8::from(is_upper(it)) << 5));
    }
}
impl Unit for u16 {
    fn push_lowercase(text: &[u16], out: &mut Vec<u16>) {
        let start = out.len();
        let mut has_sigma = false;
        for point in char::decode_utf16(text.iter().copied()) {
            match point {
                Ok(point) if point.is_ascii() => out.push(point.to_ascii_lowercase() as u16),
                Ok(point) => {
                    has_sigma |= point == 'Σ';
                    for lower in point.to_lowercase() {
                        out.extend_from_slice(lower.encode_utf16(&mut [0; 2]));
                    }
                }
                Err(alone) => out.push(alone.unpaired_surrogate()),
            }
        }
        // At the end of a word it is `ς`, which only `str` knows. U+FFFD is as long as the surrogate that it replaces.
        if has_sigma {
            let lower = String::from_utf16_lossy(text).to_lowercase();
            for (unit, lower) in out[start..].iter_mut().zip(lower.encode_utf16()) {
                if lower == 'ς' as u16 {
                    *unit = lower;
                }
            }
        }
    }
}

#[inline]
pub(crate) fn is<T: Unit>(unit: Option<&T>, ascii: u8) -> bool {
    unit == Some(&T::from_u8(ascii))
}

/// `$body` with `$text` as the slice that it is.
macro_rules! as_slice {
    ($text:ident => $body:expr) => {
        match $text {
            CodeUnits::U8($text) => $body,
            CodeUnits::U16($text) => $body,
        }
    };
}
macro_rules! as_slices {
    ($a:ident, $b:ident => $body:expr) => {
        as_slice!($a => as_slice!($b => $body))
    };
}
pub(crate) use {as_slice, as_slices};

/// Both have the same length. A loop without an early exit is vectorized.
#[inline(always)]
fn is_same_block(latin1: &[u8], utf16: &[u16]) -> bool {
    let pairs = latin1.iter().zip(utf16);
    pairs.fold(0, |all, (&one, &other)| all | u16::from(one) ^ other) == 0
}

#[inline(never)]
fn common_prefix_across(latin1: &[u8], utf16: &[u16]) -> usize {
    #[inline(always)]
    fn by<const N: usize>(latin1: &[u8], utf16: &[u16], from: usize) -> usize {
        let blocks = latin1[from..].as_chunks::<N>().0.iter();
        let blocks = blocks.zip(utf16[from..].as_chunks::<N>().0);
        from + N * blocks.take_while(|&(a, b)| is_same_block(a, b)).count()
    }
    let same = by::<8>(latin1, utf16, by::<64>(latin1, utf16, 0));
    by::<1>(latin1, utf16, same)
}

#[inline(never)]
fn common_suffix_across(latin1: &[u8], utf16: &[u16]) -> usize {
    #[inline(always)]
    fn by<const N: usize>(latin1: &[u8], utf16: &[u16], from: usize) -> usize {
        let blocks = latin1[..latin1.len() - from].as_rchunks::<N>().1.iter();
        let others = utf16[..utf16.len() - from].as_rchunks::<N>().1.iter();
        let blocks = blocks.rev().zip(others.rev());
        from + N * blocks.take_while(|&(a, b)| is_same_block(a, b)).count()
    }
    let same = by::<8>(latin1, utf16, by::<64>(latin1, utf16, 0));
    by::<1>(latin1, utf16, same)
}

#[inline(always)]
pub(crate) fn common_prefix<A: Unit, B: Unit>(a: &[A], b: &[B]) -> usize {
    #[inline(always)]
    fn of_one_width<T: Unit>(a: &[T], b: &[T]) -> usize {
        // `memcmp` is the fastest way through a long head.
        let blocks = a.as_chunks::<512>().0.iter().zip(b.as_chunks().0);
        let head = 512 * blocks.take_while(|(a, b)| a == b).count();
        head + u8::common_prefix(slice_as_bytes(&a[head..]), slice_as_bytes(&b[head..]))
            / size_of::<T>()
    }
    match (A::units(a), B::units(b)) {
        (CodeUnits::U8(a), CodeUnits::U8(b)) => of_one_width(a, b),
        (CodeUnits::U16(a), CodeUnits::U16(b)) => of_one_width(a, b),
        (CodeUnits::U8(a), CodeUnits::U16(b)) | (CodeUnits::U16(b), CodeUnits::U8(a)) => {
            common_prefix_across(a, b)
        }
    }
}

#[inline(always)]
fn common_suffix<A: Unit, B: Unit>(a: &[A], b: &[B]) -> usize {
    #[inline(always)]
    fn of_one_width<T: Unit>(a: &[T], b: &[T]) -> usize {
        let blocks = a.as_rchunks::<512>().1.iter().rev();
        let blocks = blocks.zip(b.as_rchunks().1.iter().rev());
        let tail = 512 * blocks.take_while(|(a, b)| a == b).count();
        let [rest_a, rest_b] = [a, b].map(|text| slice_as_bytes(&text[..text.len() - tail]));
        tail + u8::common_suffix(rest_a, rest_b) / size_of::<T>()
    }
    match (A::units(a), B::units(b)) {
        (CodeUnits::U8(a), CodeUnits::U8(b)) => of_one_width(a, b),
        (CodeUnits::U16(a), CodeUnits::U16(b)) => of_one_width(a, b),
        (CodeUnits::U8(a), CodeUnits::U16(b)) | (CodeUnits::U16(b), CodeUnits::U8(a)) => {
            common_suffix_across(a, b)
        }
    }
}

#[inline(always)]
pub(crate) fn is_same<A: Unit, B: Unit>(a: &[A], b: &[B]) -> bool {
    match (A::units(a), B::units(b)) {
        (CodeUnits::U8(a), CodeUnits::U16(b)) | (CodeUnits::U16(b), CodeUnits::U8(a)) => {
            let Some((last_a, last_b)) = a.last_chunk::<16>().zip(b.last_chunk::<16>()) else {
                return a.len() == b.len() && is_same_block(a, b);
            };
            let mut blocks = a.as_chunks::<16>().0.iter().zip(b.as_chunks::<16>().0);
            a.len() == b.len()
                && blocks.all(|(a, b)| is_same_block(a, b))
                && is_same_block(last_a, last_b)
        }
        _ => slice_as_bytes(a) == slice_as_bytes(b),
    }
}

/// What a token is.
#[derive(Clone, Copy)]
pub enum Split {
    /// A line with its `\n`.
    Lines,
    /// A word, a run of spaces, a line ending, or any other code point.
    Words,
    /// A code point.
    Chars,
}

fn is_high<T: Unit>(unit: T) -> bool {
    unit.into() & 0xFC00 == 0xD800
}

fn is_low<T: Unit>(unit: T) -> bool {
    unit.into() & 0xFC00 == 0xDC00
}

/// What a unit is to [`Split::Words`].
#[derive(Clone, Copy, PartialEq, Eq)]
enum Class {
    Word,
    /// Particles follow words of other scripts without a space.
    Hangul,
    Space,
    Return,
    Newline,
    HighSurrogate,
    LowSurrogate,
    Other,
}

impl Class {
    const fn of_latin1(unit: u32) -> Self {
        match unit {
            0x0A => Self::Newline,
            0x0D => Self::Return,
            0xD7 | 0xF7 => Self::Other,
            0x30..=0x39 | 0x41..=0x5A | 0x5F | 0x61..=0x7A => Self::Word,
            0xAA | 0xAD | 0xB5 | 0xBA | 0xC0..=0xFF => Self::Word,
            _ if is_js_whitespace(unit) => Self::Space,
            _ => Self::Other,
        }
    }

    /// Han, kana, Yi, Thai, Lao, Myanmar, Khmer and the Tai scripts have no spaces between words.
    const fn by_range(unit: u32) -> Option<Self> {
        Some(match unit {
            0x2C7 | 0x2D8..=0x2DD | 0x387 | 0x2190..=0x2BFF => Self::Other,
            0x100..=0x2FF | 0x400..=0x47F => Self::Word,
            0xE00..=0xEFF | 0x1000..=0x109F | 0x1780..=0x17FF | 0x1950..=0x19FF => Self::Other,
            0x1A20..=0x1AAF | 0xA9E0..=0xA9FF | 0xAA60..=0xAADF => Self::Other,
            0x1100..=0x11FF | 0x3130..=0x318F | 0xAC00..=0xD7FF => Self::Hangul,
            0xA960..=0xA97F | 0xFFA0..=0xFFDC => Self::Hangul,
            0x2E80..=0x2FFF | 0x3001..=0xA4CF | 0xE000..=0xFAFF | 0xFF61..=0xFF9F => Self::Other,
            0xD800..=0xDBFF => Self::HighSurrogate,
            0xDC00..=0xDFFF => Self::LowSurrogate,
            // These follow emoji and other symbols.
            0x20D0..=0x20FF | 0xFE00..=0xFE0F => Self::Other,
            _ => return None,
        })
    }

    /// And the class that the next unit needs to be in the same token.
    const fn with_next(self) -> (Self, Option<Self>) {
        let next = match self {
            Self::Word | Self::Hangul | Self::Space => Some(self),
            Self::Return => Some(Self::Newline),
            Self::HighSurrogate => Some(Self::LowSurrogate),
            Self::Newline | Self::LowSurrogate | Self::Other => None,
        };
        (self, next)
    }

    /// Inlined, it makes the loops over Latin-1 a call for each unit.
    #[inline(never)]
    fn look_up(unit: u32) -> (Self, Option<Self>) {
        let class = match Self::by_range(unit) {
            Some(class) => class,
            None if is_identifier_part(unit as i32) => Self::Word,
            None if is_js_whitespace(unit) => Self::Space,
            None => Self::Other,
        };
        class.with_next()
    }

    #[inline]
    fn of(unit: u32) -> (Self, Option<Self>) {
        static LATIN1: [(Class, Option<Class>); 256] = {
            let (mut table, mut unit) = ([Class::Other.with_next(); 256], 0);
            while unit < table.len() {
                table[unit] = Class::of_latin1(unit as u32).with_next();
                unit += 1;
            }
            table
        };
        /// For 64 units each, if they have the same class.
        static BLOCKS: [Option<(Class, Option<Class>)>; 1024] = {
            let (mut table, mut unit) = ([None; 1024], 0);
            while unit <= 0xFFFF {
                let block = &mut table[unit as usize / 64];
                match (Class::by_range(unit), *block) {
                    (Some(class), None) => *block = Some(class.with_next()),
                    (Some(class), Some((first, _))) if class as u8 == first as u8 => {}
                    _ => (*block, unit) = (None, unit | 63),
                }
                unit += 1;
            }
            table
        };
        match LATIN1.get(unit as usize) {
            Some(&known) => known,
            None => BLOCKS[unit as usize / 64 % 1024].unwrap_or_else(|| Self::look_up(unit)),
        }
    }
}

impl Split {
    /// For each unit, whether it is in the same token of [`Split::Words`] as the one before it.
    #[inline]
    fn joined<T: Unit>(text: &[T], expected: &mut Option<Class>) -> impl Iterator<Item = bool> {
        text.iter().map(move |&unit| {
            let (class, next) = Class::of(unit.into());
            core::mem::replace(expected, next) == Some(class)
        })
    }

    /// The end of the token that `text[at]` is in.
    #[inline]
    pub(crate) fn end<T: Unit>(self, text: &[T], at: usize) -> usize {
        let rest = &text[at..];
        at + match self {
            Split::Lines => {
                T::index_of_unit(rest, T::from_u8(b'\n')).map_or(rest.len(), |at| at + 1)
            }
            Split::Chars => {
                1 + usize::from(is_high(rest[0]) && rest.get(1).is_some_and(|&low| is_low(low)))
            }
            Split::Words => {
                1 + Self::joined(rest, &mut None)
                    .skip(1)
                    .take_while(|&it| it)
                    .count()
            }
        }
    }

    /// [`Self::end`] out of line: the common tail is read from many places.
    #[inline(never)]
    fn end_in_tail<T: Unit>(self, text: &[T], at: usize) -> usize {
        self.end(text, at)
    }

    pub fn count<T: Unit>(self, text: &[T]) -> usize {
        let unterminated = usize::from(!text.is_empty() && !is(text.last(), b'\n'));
        match (self, T::units(text)) {
            (Split::Lines, _) => count_newlines(text) + unterminated,
            (Split::Chars, CodeUnits::U8(text)) => text.len(),
            (Split::Chars, CodeUnits::U16(text)) => text.len() - count_pairs(text),
            (Split::Words, _) => count_words(text),
        }
    }

    /// The number of tokens from the code unit `from` on.
    #[inline]
    pub fn count_from(self, text: CodeUnits<'_>, from: usize) -> usize {
        as_slice!(text => self.count(&text[from..]))
    }

    fn is_boundary<T: Unit>(self, text: &[T], at: usize) -> bool {
        at == 0 || at == text.len() || self.end(&text[at - 1..=at], 0) == 1
    }

    /// The length of the tokens that both texts start with.
    pub(crate) fn common_head<A: Unit, B: Unit>(self, a: &[A], b: &[B]) -> usize {
        let mut head = common_prefix(a, b);
        if let Split::Lines = self
            && head < a.len().max(b.len())
        {
            return line_start(a, head);
        }
        while !(self.is_boundary(a, head) && self.is_boundary(b, head)) {
            head -= 1;
        }
        head
    }

    /// The length of the tokens that both texts, which start at a token, end with.
    #[inline(always)]
    fn common_tail<A: Unit, B: Unit>(self, a: &[A], b: &[B]) -> usize {
        let tail = common_suffix(a, b);
        if self.is_boundary(a, a.len() - tail) && self.is_boundary(b, b.len() - tail) {
            return tail;
        }
        a.len() - self.end_in_tail(a, a.len() - tail)
    }

    /// What is between the common head and the common tail.
    fn changed(self, a: CodeUnits<'_>, b: CodeUnits<'_>) -> Hunk {
        as_slices!(a, b => {
            let head = self.common_head(a, b);
            let tail = self.common_tail(&a[head..], &b[head..]);
            Hunk { a_lo: head, a_hi: a.len() - tail, b_lo: head, b_hi: b.len() - tail }
        })
    }

    /// `from`, and where each code point of `text[from..to]` ends.
    fn char_offsets<T: Unit>(text: &[T], from: usize, to: usize) -> Vec<u32> {
        const BLOCK: usize = 32;
        let mut offsets = Vec::with_capacity(to - from + 16);
        offsets.push(from as u32);
        let mut at = from;
        while at < to {
            let end = to.min(at + BLOCK);
            if !has_high_surrogate(&text[at..end]) {
                offsets.extend(at as u32 + 1..end as u32 + 1);
                at = end;
            }
            while at < end {
                at = Split::Chars.end(text, at);
                offsets.push(at as u32);
            }
        }
        offsets
    }

    /// The same for the tokens of [`Split::Words`].
    fn word_offsets<T: Unit>(text: &[T], from: usize, to: usize) -> Vec<u32> {
        let (mut offsets, mut tokens) = (Vec::with_capacity((to - from).min(256) + 16), 0);
        let (mut expected, mut at) = (None, from as u32);
        for block in text[from..to].chunks(WORD_BLOCK) {
            if offsets.len() < tokens + block.len() {
                offsets.resize(tokens + (to - at as usize).min(4 * WORD_BLOCK), 0);
            }
            let (starts, mut count) = (&mut offsets[tokens..], 0);
            if let Some(mut bits) = ascii_word_starts(block, &mut expected) {
                count = bits.count_ones() as usize;
                // Eight at a time, also past the last: fewer branches to predict.
                for starts in starts[..count.next_multiple_of(8)].as_chunks_mut::<8>().0 {
                    for start in starts {
                        *start = at + bits.trailing_zeros();
                        bits &= bits.wrapping_sub(1);
                    }
                }
                at += WORD_BLOCK as u32;
            } else {
                // Written whether or not a token starts here: no branch to predict.
                for is_joined in Self::joined(block, &mut expected) {
                    starts[count] = at;
                    count += usize::from(!is_joined);
                    at += 1;
                }
            }
            tokens += count;
        }
        offsets.truncate(tokens);
        offsets.push(to as u32);
        offsets
    }

    pub(crate) fn offsets(self, text: CodeUnits<'_>, from: usize, to: usize) -> Vec<u32> {
        as_slice!(text => match self {
            Split::Lines => Lines::new(text, from..to).offsets(),
            Split::Words => Self::word_offsets(text, from, to),
            Split::Chars => Self::char_offsets(text, from, to),
        })
    }
}

const WORD_BLOCK: usize = u64::BITS as usize;

/// [`Class::with_next`] as a bit for each class that can go on with a token.
#[inline(always)]
const fn ascii_class(unit: u8) -> (u8, u8) {
    const fn is_in(unit: u8, first: u8, last: u8) -> bool {
        unit.wrapping_sub(first) <= last - first
    }
    let is_word = is_in(unit | 0x20, b'a', b'z') | is_in(unit, b'0', b'9') | (unit == b'_');
    let is_space = (unit == b' ') | (unit == b'\t') | is_in(unit, 0x0B, 0x0C);
    let run = is_word as u8 | (is_space as u8) << 1;
    (
        run | ((unit == b'\n') as u8) << 2,
        run | ((unit == b'\r') as u8) << 2,
    )
}

const _: () = {
    const fn bit(class: Option<Class>) -> u8 {
        match class {
            Some(Class::Word) => 1,
            Some(Class::Space) => 1 << 1,
            Some(Class::Newline) => 1 << 2,
            _ => 0,
        }
    }
    let mut unit = 0u8;
    while unit.is_ascii() {
        let ((class, next), bits) = (Class::of_latin1(unit as u32).with_next(), ascii_class(unit));
        assert!(bit(Some(class)) == bits.0 && bit(next) == bits.1);
        unit += 1;
    }
};

/// If `block` is `WORD_BLOCK` units of ASCII: a bit for each unit that is not [`Split::joined`].
#[inline(always)]
fn ascii_word_starts<T: Unit>(block: &[T], expected: &mut Option<Class>) -> Option<u64> {
    /// Loops without a table or a branch are vectorized. The first bit is not known here, and 0.
    #[inline(never)]
    fn starts(block: &[u8; WORD_BLOCK]) -> u64 {
        let (mut classes, mut next) = ([0u8; WORD_BLOCK], [0u8; WORD_BLOCK + 1]);
        // Iterators make this several times slower in a debug build.
        let mut at = 0;
        while at < WORD_BLOCK {
            (classes[at], next[at + 1]) = ascii_class(block[at]);
            at += 1;
        }
        let mut joined = 0;
        for at in (0..WORD_BLOCK).step_by(8) {
            let both = u64::from_le_bytes(bytes_at(&classes, at))
                & u64::from_le_bytes(bytes_at(&next, at));
            // Adding 7 sets bit 3 of each byte that is not 0, and the product has those bits in its highest byte.
            let is_joined = (both + 0x0707_0707_0707_0707) >> 3 & 0x0101_0101_0101_0101;
            joined |= is_joined.wrapping_mul(0x0102_0408_1020_4080) >> 56 << at;
        }
        !joined & !1
    }
    let ascii = match T::units(block.first_chunk::<WORD_BLOCK>()?) {
        CodeUnits::U8(block) => block.is_ascii().then(|| bytes_at(block, 0))?,
        // Most blocks of other scripts end here.
        CodeUnits::U16(block) if block[0] | block[1] > 0x7F => return None,
        CodeUnits::U16(block) => {
            let (mut ascii, mut all, mut at) = ([0; WORD_BLOCK], 0, 0);
            while at < WORD_BLOCK {
                (ascii[at], all) = (block[at] as u8, all | block[at]);
                at += 1;
            }
            (all <= 0x7F).then_some(ascii)?
        }
    };
    let is_first_a_start = *expected != Some(Class::of(ascii[0].into()).0);
    *expected = Class::of(ascii[WORD_BLOCK - 1].into()).1;
    Some(starts(&ascii) | u64::from(is_first_a_start))
}

#[inline(never)]
fn count_words<T: Unit>(text: &[T]) -> usize {
    let (mut expected, mut count) = (None, 0);
    for block in text.chunks(WORD_BLOCK) {
        count += match ascii_word_starts(block, &mut expected) {
            Some(bits) => bits.count_ones() as usize,
            None => Split::joined(block, &mut expected).filter(|it| !it).count(),
        };
    }
    count
}

fn has_high_surrogate<T: Unit>(text: &[T]) -> bool {
    const BLOCK: usize = 1024;
    // A loop without an early exit is vectorized.
    let is_in = |block: &[T]| block.iter().fold(false, |any, &unit| any | is_high(unit));
    text.chunks(BLOCK).any(is_in)
}

/// How many surrogate pairs there are.
#[inline(never)]
fn count_pairs(text: &[u16]) -> usize {
    // A sum as wide as a unit fills the lanes of a vector.
    let pairs = |(these, next): (&[u16], &[u16])| {
        let is_pair = |(&one, &next)| u16::from(is_high(one) & is_low(next));
        usize::from(these.iter().zip(next).map(is_pair).sum::<u16>())
    };
    let next = text.get(1..).unwrap_or_default();
    let parts = text.chunks(1 << 15).zip(next.chunks(1 << 15));
    parts.map(pairs).sum()
}

pub(crate) fn count_newlines<T: Unit>(text: &[T]) -> usize {
    match T::units(text) {
        CodeUnits::U8(text) => count_char(text, b'\n'),
        // A sum as wide as a unit fills the lanes of a vector.
        CodeUnits::U16(text) => text
            .chunks(usize::from(u16::MAX))
            .map(|part| {
                part.iter()
                    .map(|&unit| u16::from(unit == 0x0A))
                    .sum::<u16>()
            })
            .map(usize::from)
            .sum(),
    }
}

/// In units.
pub(crate) const LONG_LINE: usize = 256;

/// Calls `found` with the place after each `\n`. A search is the fastest way through a long line, and slow to start
/// for each of many short ones.
pub(crate) fn for_each_line_end<T: Unit>(text: &[T], mut found: impl FnMut(usize)) {
    let newline = T::from_u8(b'\n');
    let (mut from, mut bits, mut narrow) = (0, Vec::new(), Vec::new());
    while let Some(length) = T::index_of_unit(&text[from..], newline) {
        from += length + 1;
        found(from);
        if length >= LONG_LINE || text.len() - from < LONG_LINE {
            continue;
        }
        let block = &text[from..text.len().min(from + 4096)];
        let bytes = match T::units(block) {
            CodeUnits::U8(bytes) => bytes,
            // A unit above 0xFF becomes 0xFF, so U+010A is not a newline. The bytes of the units are not searched because
            // every letter of Gujarati and Punjabi has a 0x0A.
            CodeUnits::U16(units) => {
                narrow.clear();
                narrow.extend(units.iter().map(|&unit| unit.min(0xFF) as u8));
                &narrow
            }
        };
        byte_bits(bytes, b'\n', &mut bits);
        for (mut word, start) in bits.iter().copied().zip((from + 1..).step_by(64)) {
            while word != 0 {
                found(start + word.trailing_zeros() as usize);
                word &= word - 1;
            }
        }
        from += block.len();
    }
}

/// Just after the last `\n` before `at`.
pub(crate) fn line_start<T: Unit>(text: &[T], at: usize) -> usize {
    T::last_index_of_unit(&text[..at], T::from_u8(b'\n')).map_or(0, |at| at + 1)
}

/// One replacement, as code units of the texts and as indices of their tokens.
#[derive(Clone, Copy)]
pub struct Edit {
    pub units: Hunk,
    pub tokens: Hunk,
}

/// How [`Ids`] keeps a token.
trait Token<'a>: Key {
    fn of<T: Unit>(units: &'a [T]) -> Self;
    /// `units` do not have to live as long as the tokens in `known`.
    fn find<T: Unit>(known: &Interner<Self>, units: &[T]) -> Option<u32>;
}

/// If all tokens have the same width, the bytes are enough.
impl<'a> Token<'a> for &'a [u8] {
    fn of<T: Unit>(units: &'a [T]) -> Self {
        slice_as_bytes(units)
    }
    fn find<T: Unit>(known: &Interner<Self>, units: &[T]) -> Option<u32> {
        known.find(slice_as_bytes(units))
    }
}

/// Equal to a token of the other width that has the same units. No larger than a slice.
#[derive(Clone, Copy)]
struct EitherWidth<'a>(EncodedSlice<'a>);

impl<'a> EitherWidth<'a> {
    #[inline]
    fn units(self) -> CodeUnits<'a> {
        match self.0.is_16bit() {
            true => CodeUnits::U16(self.0.utf16_slice()),
            false => CodeUnits::U8(self.0.slice()),
        }
    }
}

impl<'a> Token<'a> for EitherWidth<'a> {
    fn of<T: Unit>(units: &'a [T]) -> Self {
        Self(match T::units(units) {
            CodeUnits::U8(units) => EncodedSlice::latin1(units),
            CodeUnits::U16(units) => EncodedSlice::utf16(units),
        })
    }
    fn find<T: Unit>(known: &Interner<Self>, units: &[T]) -> Option<u32> {
        known.find(EitherWidth::of(units))
    }
}

impl Key for EitherWidth<'_> {
    /// Of the UTF-16 form, so that it is the same for both widths.
    #[inline(always)]
    fn hash(self) -> u64 {
        let mut wide;
        let utf16 = match self.units() {
            CodeUnits::U16(utf16) => utf16,
            CodeUnits::U8(latin1) if latin1.len() > PART => return hash_in_parts(latin1),
            CodeUnits::U8(latin1) => {
                wide = [0; PART];
                copy_u8_into_u16(&mut wide, latin1);
                &wide[..latin1.len()]
            }
        };
        slice_as_bytes(utf16).hash()
    }
}

/// How many units of Latin-1 are widened at a time.
const PART: usize = 64;

#[inline(never)]
fn hash_in_parts(latin1: &[u8]) -> u64 {
    let (mut hash, mut wide) = (Wyhash::init(0), [0; PART]);
    for part in latin1.chunks(PART) {
        copy_u8_into_u16(&mut wide, part);
        hash.update(slice_as_bytes(&wide[..part.len()]));
    }
    hash.final_()
}

impl PartialEq for EitherWidth<'_> {
    fn eq(&self, other: &Self) -> bool {
        let (a, b) = (self.units(), other.units());
        as_slices!(a, b => is_same(a, b))
    }
}
impl Eq for EitherWidth<'_> {}
impl PartialOrd for EitherWidth<'_> {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for EitherWidth<'_> {
    fn cmp(&self, other: &Self) -> Ordering {
        let (a, b) = (self.units(), other.units());
        as_slices!(a, b => {
            let at = common_prefix(a, b);
            let unit = a.get(at).map(|&unit| u32::from(unit));
            unit.cmp(&b.get(at).map(|&unit| u32::from(unit)))
        })
    }
}

/// Tokens of one width are numbered faster than [`EitherWidth`]. Many `tokens` take as much memory as the copy.
fn widen_if_cheap<'a>(
    texts: [CodeUnits<'a>; 2],
    tokens: usize,
    wide: &'a mut Vec<u16>,
) -> [CodeUnits<'a>; 2] {
    let short = (1 << 20).max(tokens.saturating_mul(32));
    let (latin1, at) = match texts {
        [CodeUnits::U8(latin1), CodeUnits::U16(_)] if latin1.len() <= short => (latin1, 0),
        [CodeUnits::U16(_), CodeUnits::U8(latin1)] if latin1.len() <= short => (latin1, 1),
        _ => return texts,
    };
    wide.extend(latin1.iter().map(|&unit| u16::from(unit)));
    let mut texts = texts;
    texts[at] = CodeUnits::U16(wide);
    texts
}

/// How the tokens of two texts are kept.
trait Widths {
    const IS_ONE: bool;
    type Token<'a>: Token<'a>;
}
struct OneWidth;
impl Widths for OneWidth {
    const IS_ONE: bool = true;
    type Token<'a> = &'a [u8];
}
struct TwoWidths;
impl Widths for TwoWidths {
    const IS_ONE: bool = false;
    type Token<'a> = EitherWidth<'a>;
}

fn have_one_width(a: CodeUnits<'_>, b: CodeUnits<'_>) -> bool {
    matches!(a, CodeUnits::U8(_)) == matches!(b, CodeUnits::U8(_))
}

/// If `token` is one code point: a number that is unique to it.
#[inline(always)]
fn point_of<T: Unit>(token: &[T]) -> Option<u32> {
    match *token {
        // First, so that a line takes one test.
        [_, _, _, ..] => None,
        [unit] => Some(unit.into()),
        [high, low] if is_high(high) => Some((high.into() << 10) + low.into()),
        _ => None,
    }
}

const NO_POINT: u32 = u32::MAX;

/// Numbers tokens in the order in which they first come.
struct Ids<K> {
    /// By the low bits of a token that is one code point: the first such point and its number. Empty for lines.
    points: Vec<(u32, u32)>,
    hashed: Interner<K>,
    /// By hash: the last token of up to 15 bytes, with its length and width in the 16th, and its number.
    recent: Vec<([u64; 2], u32)>,
}

/// With fewer tokens, too few are repeats for [`Ids::recent`] to pay off.
const RECENT_FROM: usize = 1024;
/// Nor does it if tokens have more bytes than this on average: with a space after each, most words are too long for it.
const RECENT_BYTES: usize = 8;
const MAX_RECENT: usize = 1 << 14;

impl<'a, K: Token<'a>> Ids<K> {
    #[inline(never)]
    fn new(split: Split, tokens: usize, units: usize) -> Self {
        let (points, hashed) = match split {
            // Short lines are repeats.
            Split::Lines => (0, tokens.min(units / 4)),
            // Most are repeats.
            Split::Words | Split::Chars => (
                (tokens / 4).next_power_of_two().clamp(128, 1 << 16),
                tokens.min(1024),
            ),
        };
        Self {
            points: vec![(NO_POINT, EMPTY); points],
            hashed: Interner::with_capacity(hashed),
            recent: Vec::new(),
        }
    }

    /// [`point_of`], and its slot.
    #[inline]
    fn slot<T: Unit>(&mut self, token: &[T]) -> Option<(u32, &mut (u32, u32))> {
        let point = point_of(token)?;
        let mask = self.points.len().wrapping_sub(1);
        Some((point, self.points.get_mut(point as usize & mask)?))
    }

    #[inline]
    fn intern<T: Unit>(&mut self, token: &'a [T]) -> u32 {
        let next = self.hashed.lines.len() as u32;
        match self.slot(token) {
            Some((point, slot)) if slot.1 == EMPTY => {
                *slot = (point, next);
                self.hashed.push_new(K::of(token))
            }
            Some((point, &mut (owner, id))) if owner == point => id,
            _ => self.hashed.intern(K::of(token)),
        }
    }

    /// For the loops that seldom get here, so that each has no copy of [`Self::intern`].
    #[inline(never)]
    fn intern_rare<T: Unit>(&mut self, token: &'a [T]) -> u32 {
        self.intern(token)
    }

    /// [`Self::find`] out of line, for [`diff_keys_of`], which has four calls.
    #[inline(never)]
    fn find_key<T: Unit>(&mut self, key: &[T]) -> Option<u32> {
        self.find(key)
    }

    /// Calls `found` with the number and the end of up to `part` tokens from `at` on, until one has no number.
    #[inline(never)]
    fn read_tail<T: Unit>(
        &mut self,
        split: Split,
        text: &[T],
        mut at: usize,
        mut part: usize,
        mut found: impl FnMut(u32, usize),
    ) -> (usize, usize) {
        while at < text.len() && part > 0 {
            let end = match split {
                Split::Chars => Split::Chars.end(text, at),
                Split::Lines | Split::Words => split.end_in_tail(text, at),
            };
            let Some(id) = self.find(&text[at..end]) else {
                break;
            };
            found(id, end);
            (at, part) = (end, part - 1);
        }
        (at, part)
    }

    #[inline(always)]
    fn find<T: Unit>(&mut self, token: &[T]) -> Option<u32> {
        match self.slot(token) {
            Some((_, &mut (_, EMPTY))) => None,
            Some((point, &mut (owner, id))) if owner == point => Some(id),
            _ => K::find(&self.hashed, token),
        }
    }

    /// Of the tokens between `offsets`, or of each unit of `text[head..]`.
    fn intern_all<T: Unit>(
        &mut self,
        text: &'a [T],
        head: usize,
        offsets: Option<&Vec<u32>>,
    ) -> Vec<u32> {
        // With room for the few tokens of the tail that most diffs add.
        let mut ids = Vec::new();
        if let Some(offsets) = offsets {
            let token = |&[from, to]: &[u32; 2]| &text[from as usize..to as usize];
            ids.reserve_exact(offsets.len() + 8);
            let tokens = offsets.array_windows().map(token);
            let units = (offsets[tokens.len()] - offsets[0]) as usize;
            let are_lines = self.points.is_empty();
            if !are_lines && 2 * units < 3 * tokens.len() {
                self.intern_points(tokens, &mut ids);
            } else if are_lines
                || tokens.len() < RECENT_FROM
                || units * size_of::<T>() > RECENT_BYTES * tokens.len()
            {
                ids.extend(tokens.map(|it| self.intern(it)));
            } else {
                self.intern_short(text, offsets, &mut ids);
            }
        } else {
            let (units, _) = text[head..].as_chunks::<1>();
            ids.reserve_exact(units.len() + 8);
            const LATIN1_UNITS: usize = 1 << u8::BITS;
            if size_of::<T>() == 1 && units.len() > LATIN1_UNITS {
                let mut known = [EMPTY; LATIN1_UNITS];
                ids.extend(units.iter().map(|unit| {
                    let id = &mut known[unit[0].into() as usize];
                    if *id == EMPTY {
                        *id = self.intern_rare(unit);
                    }
                    *id
                }));
            } else {
                self.intern_points(units.iter().map(|unit| &unit[..]), &mut ids);
            }
        }
        ids
    }

    #[inline(never)]
    fn intern_keys<T: Unit>(&mut self, keys: impl Iterator<Item = &'a [T]>) -> Vec<u32> {
        keys.map(|it| self.intern(it)).collect()
    }

    /// Of tokens that are mostly one code point.
    #[inline(always)]
    fn intern_points<T: Unit>(
        &mut self,
        tokens: impl ExactSizeIterator<Item = &'a [T]>,
        ids: &mut Vec<u32>,
    ) {
        ids.resize(tokens.len(), 0);
        let mut rest = tokens.zip(ids);
        loop {
            // In a loop that cannot change the table, its place stays in registers.
            let (points, mask) = (&self.points[..], self.points.len() - 1);
            let unknown = rest.find_map(|(token, id)| {
                let Some(point) = point_of(token) else {
                    return Some((token, id));
                };
                let (owner, known) = points[point as usize & mask];
                *id = known;
                (owner != point).then_some((token, id))
            });
            let Some((token, id)) = unknown else { return };
            *id = self.intern_rare(token);
        }
    }

    /// Of tokens that are mostly short and repeats. Finding one in `recent` takes no branch that depends on its length.
    #[inline(never)]
    fn intern_short<T: Unit>(&mut self, text: &'a [T], offsets: &[u32], ids: &mut Vec<u32>) {
        const BYTES: usize = size_of::<u128>();
        static MASKS: [u128; BYTES] = {
            let (mut masks, mut length) = ([0; BYTES], 0);
            while length < BYTES {
                masks[length] = (1 << (8 * length)) - 1;
                length += 1;
            }
            masks
        };
        let mut recent = core::mem::take(&mut self.recent);
        if recent.is_empty() {
            recent = vec![([0; 2], 0); (offsets.len() / 2).next_power_of_two().min(MAX_RECENT)];
        }
        let (bytes, mask, slots) = (slice_as_bytes(text), recent.len() - 1, &mut recent[..]);
        ids.resize(offsets.len() - 1, 0);
        for (&[from, to], id) in offsets.array_windows().zip(ids) {
            let (from, to) = (from as usize, to as usize);
            let (start, length) = (from * size_of::<T>(), (to - from) * size_of::<T>());
            if length >= BYTES || start + BYTES > bytes.len() {
                *id = self.intern_rare(&text[from..to]);
                continue;
            }
            // The two texts can differ in width, and then the same bytes are another token.
            let size = (length + BYTES * size_of::<T>()) as u64;
            let token = u128::from_le_bytes(bytes_at(bytes, start)) & MASKS[length];
            let (low, high) = (token as u64, (token >> 64) as u64 | size << 56);
            let hash = (low ^ high).wrapping_mul(Grams::BASE) >> (64 - MAX_RECENT.ilog2());
            let slot = &mut slots[hash as usize & mask];
            if (slot.0[0] ^ low) | (slot.0[1] ^ high) != 0 {
                *slot = ([low, high], self.intern_rare(&text[from..to]));
            }
            *id = slot.1;
        }
        self.recent = recent;
    }
}

/// `None`: it takes more than `max_edits` insertions and deletions. The texts are no longer than a JS string.
fn diff_text(
    split: Split,
    a: CodeUnits<'_>,
    b: CodeUnits<'_>,
    max_edits: usize,
) -> Option<Vec<Edit>> {
    let changed @ Hunk {
        a_lo: head,
        a_hi: end_a,
        b_hi: end_b,
        ..
    } = split.changed(a, b);
    if end_a == head && end_b == head {
        return Some(Vec::new());
    }
    // As a unit, a lone high surrogate would match the first half of a pair in the common tail.
    let is_unit = |text, end| match text {
        CodeUnits::U8(_) => true,
        CodeUnits::U16(text) => {
            !has_high_surrogate(&text[head..end])
                || count_pairs(&text[head..end]) == 0 && count_pairs(&text[end..]) == 0
        }
    };
    let before = || as_slice!(a => split.count(&a[..head]));
    /// Returns from the function unless `follow` gives up.
    macro_rules! offsets_after_following {
        ($a:expr, $b:expr) => {{
            let (mut a, mut b) = ($a, $b);
            match follow(&mut a, &mut b, max_edits) {
                Followed::Found(hunks) => {
                    let starts = a.starts().zip(b.starts()).map(<[_; 2]>::from);
                    return Some(edits(hunks, head, before(), starts.as_ref()));
                }
                Followed::TooFar => return None,
                Followed::GaveUp => a.all_starts().zip(b.all_starts()).map(<[_; 2]>::from),
            }
        }};
    }
    // `None` if each token is one unit. A surrogate pair then has no number, so reading the tail stops at the first.
    let mut offsets = match split {
        Split::Lines => offsets_after_following!(
            as_slice!(a => Lines::new(a, head..end_a)),
            as_slice!(b => Lines::new(b, head..end_b))
        ),
        Split::Chars if is_unit(a, end_a) && is_unit(b, end_b) => offsets_after_following!(
            as_slice!(a => Units::new(a, head..end_a)),
            as_slice!(b => Units::new(b, head..end_b))
        ),
        Split::Chars | Split::Words => offsets_after_following!(
            Tokens::new(split, a, head..end_a),
            Tokens::new(split, b, head..end_b)
        ),
    };
    let tokens = match &offsets {
        Some([of_a, of_b]) => of_a.len() + of_b.len(),
        None => changed.deleted() + changed.inserted(),
    };
    let mut wide = Vec::new();
    let hashed = if offsets.is_some() { tokens } else { 0 };
    let [a, b] = widen_if_cheap([a, b], hashed, &mut wide);
    let diff = match have_one_width(a, b) {
        true => diff_tokens::<OneWidth>,
        false => diff_tokens::<TwoWidths>,
    };
    let hunks = diff(split, a, b, changed, &mut offsets, tokens, max_edits)?;
    Some(edits(hunks, head, before(), offsets.as_ref()))
}

/// Adds the tokens of the common tail that it reads to `offsets`.
fn diff_tokens<W: Widths>(
    split: Split,
    a: CodeUnits<'_>,
    b: CodeUnits<'_>,
    changed: Hunk,
    offsets: &mut Option<[Vec<u32>; 2]>,
    tokens: usize,
    max_edits: usize,
) -> Option<Vec<Hunk>> {
    let (head, end_a, end_b) = (changed.a_lo, changed.a_hi, changed.b_hi);
    let units = changed.deleted() + changed.inserted();
    debug_assert_eq!(W::IS_ONE, have_one_width(a, b));
    let mut interner = Ids::<W::Token<'_>>::new(split, tokens, units);
    let (of_a, of_b) = offsets.as_ref().map(|[of_a, of_b]| (of_a, of_b)).unzip();
    let mut ids_a = as_slice!(a => interner.intern_all(&a[..end_a], head, of_a));
    let mut ids_b = as_slice!(b => interner.intern_all(&b[..end_b], head, of_b));
    let length = as_slice!(a => a.len());

    let (mut at, mut part) = (end_a, part_of_tail(&ids_a, &ids_b, tokens));
    loop {
        let found = |id, end: usize| {
            ids_a.push(id);
            ids_b.push(id);
            if let Some([of_a, of_b]) = offsets {
                of_a.push(end as u32);
                of_b.push((end - end_a + end_b) as u32);
            }
        };
        (at, part) = as_slice!(a => interner.read_tail(split, a, at, part, found));
        let distinct = interner.hashed.lines.len();
        if part > 0 || at == length {
            drop(interner);
            return diff_ids(&ids_a, &ids_b, distinct, max_edits);
        }
        let hunks = diff_ids(&ids_a, &ids_b, distinct, max_edits)?;
        if hunks.last().is_none_or(|last| last.a_hi < ids_a.len()) {
            return Some(hunks);
        }
        part = usize::MAX;
    }
}

/// An edit can move into the tail (`x a` → `a a` is `-x a +a`), but not past a token that nothing before it equals,
/// and not past one that the shortest script keeps when the texts are cut off after it. So this many tokens of the
/// tail are tried first, if that is within `ROW_WORK` and so is sure to give the shortest.
fn part_of_tail(ids_a: &[u32], ids_b: &[u32], tokens: usize) -> usize {
    let part = tokens + 1024;
    if (ids_a.len() + part) * (ids_b.len() + part).div_ceil(64) > ROW_WORK {
        return usize::MAX;
    }
    part
}

/// What tokens can differ in and still match.
#[derive(Clone, Copy)]
pub struct Ignore {
    pub case: bool,
    /// At both ends.
    pub whitespace: bool,
}

impl Ignore {
    #[inline]
    fn trim<T: Unit>(self, token: &[T]) -> &[T] {
        #[inline(never)]
        fn trimmed<T: Unit>(token: &[T]) -> &[T] {
            trim(token)
        }
        if self.whitespace {
            trimmed(token)
        } else {
            token
        }
    }

    /// How many tokens match at the start, and how many of the others at the end.
    #[inline(never)]
    fn common_ends(
        self,
        (text_a, of_a): (CodeUnits<'_>, &[u32]),
        (text_b, of_b): (CodeUnits<'_>, &[u32]),
    ) -> (usize, usize) {
        as_slices!(text_a, text_b => {
            let pairs = self.keys(text_a, of_a).zip(self.keys(text_b, of_b));
            let head = pairs.take_while(|&(a, b)| is_same(a, b)).count();
            let pairs = self.keys(text_a, &of_a[head..]).rev();
            let pairs = pairs.zip(self.keys(text_b, &of_b[head..]).rev());
            (head, pairs.take_while(|&(a, b)| is_same(a, b)).count())
        })
    }

    fn key<'a, T: Unit>(self, token: &'a [T], lower: &'a mut Vec<T>) -> &'a [T] {
        lower.clear();
        if self.case {
            T::push_lowercase(token, lower);
        }
        self.trim(if self.case { lower } else { token })
    }

    fn keys<'a, T: Unit>(
        self,
        text: &'a [T],
        offsets: &[u32],
    ) -> impl DoubleEndedIterator<Item = &'a [T]> {
        let key = move |&[from, to]: &[u32; 2]| self.trim(&text[from as usize..to as usize]);
        offsets.array_windows().map(key)
    }
}

/// As [`diff_text`]. What is between two edits can be longer on one side.
#[inline]
pub fn diff_text_ignoring(
    split: Split,
    a: CodeUnits<'_>,
    b: CodeUnits<'_>,
    ignore: Ignore,
    max_edits: usize,
) -> Option<Vec<Edit>> {
    if !ignore.case && !ignore.whitespace {
        return diff_text(split, a, b, max_edits);
    }
    diff_keys(split, a, b, ignore, max_edits)
}

#[cold]
fn diff_keys(
    split: Split,
    a: CodeUnits<'_>,
    b: CodeUnits<'_>,
    ignore: Ignore,
    max_edits: usize,
) -> Option<Vec<Edit>> {
    // In Latin-1 every token stays where it is.
    if let (false, CodeUnits::U8(a), CodeUnits::U8(b)) = (ignore.whitespace, a, b) {
        let [a, b] = [a, b].map(|text| lowercase(text, &[0, text.len() as u32]).0);
        return diff_text(split, CodeUnits::U8(&a), CodeUnits::U8(&b), max_edits);
    }
    let changed @ Hunk {
        a_lo: head,
        a_hi: end_a,
        b_hi: end_b,
        ..
    } = split.changed(a, b);
    let mut offsets = [(a, end_a), (b, end_b)].map(|(text, end)| split.offsets(text, head, end));
    let mut wide = Vec::new();
    let [a, b] = widen_if_cheap([a, b], offsets[0].len() + offsets[1].len(), &mut wide);
    let diff = match have_one_width(a, b) {
        true => diff_keys_of::<OneWidth>,
        false => diff_keys_of::<TwoWidths>,
    };
    let (hunks, same_head, ends) = diff(split, a, b, changed, &offsets, ignore, max_edits)?;
    for (offsets, own_end) in offsets.iter_mut().zip([end_a, end_b]) {
        offsets.drain(..same_head);
        offsets.extend(ends.iter().map(|end| (end - end_a + own_end) as u32));
    }
    let before = as_slice!(a => split.count(&a[..head])) + same_head;
    Some(edits(hunks, head, before, Some(&offsets)))
}

/// Returns the hunks, how many tokens come before those that the hunks count, and the ends in `a` of the tokens of
/// the common tail that were read.
fn diff_keys_of<W: Widths>(
    split: Split,
    a: CodeUnits<'_>,
    b: CodeUnits<'_>,
    changed: Hunk,
    offsets: &[Vec<u32>; 2],
    ignore: Ignore,
    max_edits: usize,
) -> Option<(Vec<Hunk>, usize, Vec<usize>)> {
    let lower = (ignore.case).then(|| {
        [
            Lowercase::new(a, &offsets[0]),
            Lowercase::new(b, &offsets[1]),
        ]
    });
    let [(text_a, of_a), (text_b, of_b)] = match &lower {
        Some([a, b]) => [a.get(), b.get()],
        None => [(a, &offsets[0][..]), (b, &offsets[1][..])],
    };
    // Of what is spelled differently, these many match at the start and at the end.
    let (same_head, same_tail) = ignore.common_ends((text_a, of_a), (text_b, of_b));
    let mut same_tokens = of_a[of_a.len() - 1 - same_tail..].array_windows();
    let [of_a, of_b] = [of_a, of_b].map(|it| &it[same_head..it.len() - same_tail]);

    let tokens = of_a.len() + of_b.len();
    let units = changed.deleted() + changed.inserted();
    debug_assert_eq!(W::IS_ONE, have_one_width(a, b));
    let mut interner = Ids::<W::Token<'_>>::new(split, tokens, units);
    let mut ids_a = as_slice!(text_a => interner.intern_keys(ignore.keys(text_a, of_a)));
    let mut ids_b = as_slice!(text_b => interner.intern_keys(ignore.keys(text_b, of_b)));
    let (mut at, mut part) = (changed.a_hi, part_of_tail(&ids_a, &ids_b, tokens));
    let (mut ends, mut narrow, mut wide) = (Vec::new(), Vec::new(), Vec::new());
    loop {
        while part > 0 {
            let id = match same_tokens.next() {
                Some(&[from, to]) => {
                    let token = from as usize..to as usize;
                    as_slice!(text_a => interner.find_key(ignore.trim(&text_a[token])))
                }
                None if at == as_slice!(a => a.len()) => break,
                None => {
                    let token = at..as_slice!(a => split.end_in_tail(a, at));
                    at = token.end;
                    ends.push(at);
                    match a {
                        CodeUnits::U8(a) => interner.find_key(ignore.key(&a[token], &mut narrow)),
                        CodeUnits::U16(a) => interner.find_key(ignore.key(&a[token], &mut wide)),
                    }
                }
            };
            let Some(id) = id else {
                break;
            };
            ids_a.push(id);
            ids_b.push(id);
            part -= 1;
        }
        let hunks = diff_ids(&ids_a, &ids_b, interner.hashed.lines.len(), max_edits)?;
        if part > 0 || hunks.last().is_none_or(|last| last.a_hi < ids_a.len()) {
            return Some((hunks, same_head, ends));
        }
        part = usize::MAX;
    }
}

/// What [`lowercase`] returns, for a text of either width.
enum Lowercase {
    U8((Vec<u8>, Vec<u32>)),
    U16((Vec<u16>, Vec<u32>)),
}

impl Lowercase {
    fn new(text: CodeUnits<'_>, offsets: &[u32]) -> Self {
        match text {
            CodeUnits::U8(text) => Self::U8(lowercase(text, offsets)),
            CodeUnits::U16(text) => Self::U16(lowercase(text, offsets)),
        }
    }

    fn get(&self) -> (CodeUnits<'_>, &[u32]) {
        match self {
            Self::U8((text, offsets)) => (CodeUnits::U8(text), offsets),
            Self::U16((text, offsets)) => (CodeUnits::U16(text), offsets),
        }
    }
}

/// Each token between `offsets` on its own, and where they are then. At most twice as long, so that fits too.
#[inline(never)]
fn lowercase<T: Unit>(text: &[T], offsets: &[u32]) -> (Vec<T>, Vec<u32>) {
    let (mut lower, mut ends) = (
        Vec::with_capacity((offsets[offsets.len() - 1] - offsets[0]) as usize),
        Vec::with_capacity(offsets.len()),
    );
    ends.push(0);
    for &[from, to] in offsets.array_windows() {
        T::push_lowercase(&text[from as usize..to as usize], &mut lower);
        ends.push(lower.len() as u32);
    }
    (lower, ends)
}

/// `text.replaceAll("\r\n", "\n")`. `None` if there is no `\r`.
pub fn strip_trailing_cr<T: Unit>(text: &[T]) -> Option<Vec<T>> {
    T::index_of_unit(text, T::from_u8(b'\r'))?;
    let (mut out, mut from) = (Vec::with_capacity(text.len()), 0);
    for_each_line_end(text, |end| {
        if let [.., cr, _] = &text[from..end]
            && is(Some(cr), b'\r')
        {
            out.extend_from_slice(&text[from..end - 2]);
            from = end - 1;
        }
    });
    out.extend_from_slice(&text[from..]);
    Some(out)
}

/// `hunks` and `offsets` count from the token at the unit `head`, which has `before` tokens before it.
#[inline(always)]
fn edits(
    hunks: Vec<Hunk>,
    head: usize,
    before: usize,
    offsets: Option<&[Vec<u32>; 2]>,
) -> Vec<Edit> {
    let unit = |side: usize, token: usize| match offsets {
        Some(offsets) => offsets[side][token] as usize,
        None => head + token,
    };
    let edit = |h: Hunk| Edit {
        units: Hunk {
            a_lo: unit(0, h.a_lo),
            a_hi: unit(0, h.a_hi),
            b_lo: unit(1, h.b_lo),
            b_hi: unit(1, h.b_hi),
        },
        tokens: Hunk {
            a_lo: before + h.a_lo,
            a_hi: before + h.a_hi,
            b_lo: before + h.b_lo,
            b_hi: before + h.b_hi,
        },
    };
    hunks.into_iter().map(edit).collect()
}

/// As [`diff_text`], of tokens that are numbers below `distinct`, at most `i32::MAX` on each side.
pub fn diff_ids(a: &[u32], b: &[u32], distinct: usize, max_edits: usize) -> Option<Vec<Hunk>> {
    if a.len().abs_diff(b.len()) > max_edits {
        return None;
    }
    let hunks = match b.len().div_ceil(64) {
        _ if a.len() + distinct > SHORT => diff_long(a, b, distinct, max_edits),
        0..=1 => diff_short::<1>(a, b, distinct),
        2 => diff_short::<2>(a, b, distinct),
        3..=4 => diff_short::<4>(a, b, distinct),
        _ => diff_long(a, b, distinct, max_edits),
    };
    let edits: usize = hunks.iter().map(|h| h.deleted() + h.inserted()).sum();
    (edits <= max_edits).then_some(hunks)
}

/// The most rows and masks of [`diff_short`], of up to 32 bytes each.
const SHORT: usize = 1024;

fn diff_long(a: &[u32], b: &[u32], distinct: usize, max_edits: usize) -> Vec<Hunk> {
    diff_shared_tokens(
        a,
        b,
        distinct,
        &|shared_a, shared_b, changed_a, changed_b| {
            let unshared = (a.len() - shared_a.len()) + (b.len() - shared_b.len());
            let max_edits = max_edits.saturating_sub(unshared);
            mark(
                shared_a, shared_b, distinct, max_edits, changed_a, changed_b,
            );
        },
    )
}

/// Enough for 70,000 rows of 70,000 bits.
const ROW_WORK: usize = 80_000_000;
const ROW_WORK_PER_TOKEN: usize = 32;
/// Enough for 8,300 insertions and as many deletions.
const SEARCH_WORK: usize = 70_000_000;
const SEARCH_WORK_PER_TOKEN: usize = 16;
/// About what it takes to find out what else there is to try.
const FIRST_WORK_PER_TOKEN: usize = 8;

/// The search is fast if the sequences are close, which only running it tells. What rows of bits cost is known before.
fn mark(
    a: &[u32],
    b: &[u32],
    distinct: usize,
    max_edits: usize,
    changed_a: &mut [bool],
    changed_b: &mut [bool],
) {
    let tokens = a.len() + b.len();
    let first = FIRST_WORK_PER_TOKEN * tokens;
    let mut rows = None;
    let mut is_too_far = false;
    let mut more = || {
        let matches = Matches::new(b, distinct);
        let cost = matches.cost(a);
        let has_rows = cost <= ROW_WORK + ROW_WORK_PER_TOKEN * tokens;
        let more = if has_rows {
            (cost / 3).saturating_sub(first)
        } else {
            SEARCH_WORK + SEARCH_WORK_PER_TOKEN * tokens - first
        };
        let least = if more > 0 { matches.least_edits(a) } else { 0 };
        if least > max_edits {
            is_too_far = true;
            return 0;
        }
        rows = has_rows.then_some((matches, cost));
        let reach = edits_within(a.len().abs_diff(b.len()), first + more).min(max_edits);
        // If the counts stop the search, all that is left to show is that `max_edits` is too few.
        if more > 0
            && (least <= reach || max_edits < a.len() / GRAMS[0])
            && let Some(read) = read_until_further_than(a, b, reach)
        {
            // Not tried if, at this rate, `a` is too short to show it.
            is_too_far = reach == max_edits
                || max_edits.saturating_mul(read) < reach * a.len()
                    && read_until_further_than(a, b, max_edits).is_some();
            return 0;
        }
        if least > reach { 0 } else { more }
    };
    let work = Work {
        left: first as isize,
        more: Some(&mut more),
    };
    match (search(a, b, max_edits, work), rows) {
        (Search::Found(script), _) => script.mark(a, b, changed_a, changed_b),
        (Search::OutOfWork, Some((matches, cost))) if !is_too_far => {
            matches.mark(a, cost, max_edits, changed_a, changed_b);
        }
        (Search::OutOfWork, None) if !is_too_far && a.len().max(b.len()) < MAX_LEN => {
            search_bounded(a, b, changed_a, changed_b);
        }
        (Search::OutOfWork | Search::TooFar, _) => {
            changed_a.fill(true);
            changed_b.fill(true);
        }
    }
}

struct Work<'a> {
    left: isize,
    /// Asked once, when none is left.
    more: Option<&'a mut dyn FnMut() -> usize>,
}

impl Work<'_> {
    /// False if that was too much.
    #[inline]
    fn spend(&mut self, steps: isize) -> bool {
        self.left -= steps;
        self.left >= 0 || self.refill()
    }

    #[cold]
    fn refill(&mut self) -> bool {
        self.left += self.more.take().map_or(0, |more| more()) as isize;
        self.left >= 0
    }
}

/// [`search`] finds no longer script in `work` steps: `pairs` rounds take `pairs` × (`difference` + `pairs`).
pub(crate) fn edits_within(difference: usize, work: usize) -> usize {
    let pairs = ((difference * difference + 4 * work).isqrt() - difference) / 2;
    difference + 2 * pairs
}

const GRAMS: [usize; 5] = [2, 4, 6, 8, 16];
const MAX_SLOTS: usize = 1 << 20;

/// The hashes of the last few tokens of a sequence.
struct Grams {
    /// Of all tokens up to each of the last places.
    prefixes: [u64; 32],
    end: usize,
}

impl Grams {
    const BASE: u64 = 0x9E37_79B9_7F4A_7C15;

    fn new() -> Self {
        let prefixes = [0; 32];
        Self { prefixes, end: 0 }
    }

    fn push(&mut self, token: u32) {
        let shifted = self.prefixes[self.end % 32].wrapping_mul(Self::BASE);
        self.end += 1;
        self.prefixes[self.end % 32] = shifted.wrapping_add(u64::from(token) + 1);
    }

    /// The top bits are the best. `shift` is `BASE` to the power of `length`.
    fn last(&self, length: usize, shift: u64) -> u64 {
        let before = self.prefixes[self.end.wrapping_sub(length) % 32];
        let gram = self.prefixes[self.end % 32].wrapping_sub(before.wrapping_mul(shift));
        gram.wrapping_mul(Self::BASE)
    }
}

/// How many tokens of `a` show that every script has more than `edits` edits, which are at least the difference of the
/// lengths.
///
/// Consecutive tokens of `a` that `b` does not have within `edits` of the same place have an edit among them
/// (Ukkonen, "Approximate string-matching with q-grams and maximal matches", 1992).
fn read_until_further_than(a: &[u32], b: &[u32], edits: usize) -> Option<usize> {
    if a.len() / GRAMS[0] <= edits {
        return None;
    }
    let max_deleted = (edits + a.len() - b.len()) / 2;
    let max_inserted = edits - max_deleted;
    let shifts = GRAMS.map(|length| Grams::BASE.wrapping_pow(length as u32));
    // By hash: the last place in `b` where such a gram ends. Sharing a slot only hides an edit.
    let slots = (4 * GRAMS.len() * (edits + 1))
        .next_power_of_two()
        .min(MAX_SLOTS);
    let slot = |hash: u64| (hash >> (64 - slots.trailing_zeros())) as usize;
    let mut last_end = vec![0u32; slots];
    let (mut in_a, mut in_b) = (Grams::new(), Grams::new());
    let (mut found, mut since_found) = (0, 0);
    for &token in a {
        in_a.push(token);
        since_found += 1;
        for &token in &b[in_b.end..b.len().min(in_a.end + max_inserted)] {
            in_b.push(token);
            for (length, shift) in GRAMS.into_iter().zip(shifts) {
                last_end[slot(in_b.last(length, shift))] = in_b.end as u32;
            }
        }
        let Some(longest) = GRAMS.iter().rposition(|&length| length <= since_found) else {
            continue;
        };
        let end = last_end[slot(in_a.last(GRAMS[longest], shifts[longest]))] as usize;
        if end == 0 || end + max_deleted < in_a.end {
            (found, since_found) = (found + 1, 0);
            if found > edits {
                return Some(in_a.end);
            }
        }
    }
    None
}

enum Search {
    Found(Script),
    TooFar,
    OutOfWork,
}

/// For each edit, last to first, whether it is an insertion. After each come all the matches there are.
struct Script(Vec<bool>);

impl Script {
    fn mark(&self, a: &[u32], b: &[u32], changed_a: &mut [bool], changed_b: &mut [bool]) {
        let (mut x, mut y) = (0, 0);
        for &is_insertion in self.0.iter().rev() {
            let matches = u32::common_prefix(&a[x..], &b[y..]);
            (x, y) = (x + matches, y + matches);
            if is_insertion {
                changed_b[y] = true;
                y += 1;
            } else {
                changed_a[x] = true;
                x += 1;
            }
        }
    }
}

/// A script has as many edits as the lengths differ by, and some pairs of an insertion and a deletion. Each round
/// allows one more pair (Wu, Manber, Myers and Miller, "An O(NP) sequence comparison algorithm", 1990) and moves from
/// both sides to the goal, the diagonal k = x - y that has the end. A path that reaches the end of `a` or `b` gets to
/// the end of both in the same round, so no step leaves the grid.
fn search(a: &[u32], b: &[u32], max_edits: usize, mut work: Work<'_>) -> Search {
    let difference = a.len().abs_diff(b.len());
    let Some(spare) = max_edits.checked_sub(difference) else {
        return Search::TooFar;
    };
    let head = u32::common_prefix(a, b);
    let (a, b) = (&a[head..], &b[head..]);
    let max_pairs = (spare / 2).min(a.len()).min(b.len());
    let goal = a.len() as isize - b.len() as isize;

    // By diagonal, from the outermost one of the round before to the goal: one more than the furthest x, so that 0
    // loses to every path.
    let [mut from_below, mut from_above] = [(a, b), (b, a)].map(|(one, other)| {
        let diagonals = one.len().saturating_sub(other.len());
        // Each round adds a diagonal. A long list has work for few rounds, so with room for 64 it seldom has to move.
        let mut furthest = vec![0u32; diagonals + 64];
        furthest.truncate(diagonals);
        furthest
    });
    let mut trace = Trace::default();
    for _ in 0..=max_pairs {
        let (deleted, inserted) = (from_below.len(), from_above.len());
        if !work.spend((deleted + inserted + 1) as isize) {
            return Search::OutOfWork;
        }
        let mut sweep = Sweep {
            a,
            b,
            work: &mut work,
            trace: &mut trace,
        };
        let end = sweep
            .run::<1>(&mut from_below, 0, -(inserted as isize))
            .and_then(|below| {
                let above = sweep.run::<-1>(&mut from_above, 0, deleted as isize)?;
                sweep.run::<1>(&mut [above], below, goal)
            });
        let Some(end) = end else {
            return Search::OutOfWork;
        };
        if end as usize > a.len() {
            return Search::Found(trace.backtrack(deleted, inserted));
        }
        from_below.push(end);
        from_above.push(end);
    }
    Search::TooFar
}

struct Sweep<'a, 'w> {
    a: &'a [u32],
    b: &'a [u32],
    work: &'a mut Work<'w>,
    trace: &'a mut Trace,
}

impl Sweep<'_, '_> {
    /// The matches from `x` and `y` on. Not rare, but cold and out of line, or the loop of [`Self::run`] runs out of
    /// registers.
    #[cold]
    #[inline(never)]
    fn slide(&mut self, x: usize, y: usize) -> Option<u32> {
        let matches = u32::common_prefix(&self.a[x..], &self.b[y..]);
        self.work.spend(matches as isize).then_some(matches as u32)
    }

    /// Steps the diagonals from `k` on in `DIRECTION`. Each reads from `furthest` what the round before found for the
    /// diagonal after it, and writes its own result there. `last` is the result of the diagonal before `k`. Returns that
    /// of the last one, or `None` if out of work.
    #[inline(never)]
    fn run<const DIRECTION: isize>(
        &mut self,
        furthest: &mut [u32],
        mut last: u32,
        mut k: isize,
    ) -> Option<u32> {
        let (a, b) = (self.a, self.b);
        for diagonals in furthest.chunks_mut(64) {
            let mut word = 0u64;
            for next in diagonals.iter_mut() {
                let (below, above) = if DIRECTION > 0 {
                    (last, *next)
                } else {
                    (*next, last)
                };
                last = above.max(below + 1);
                // Appends `last == above`. This form compiles to a subtraction with borrow.
                word = (word << 1 | 1) - u64::from(last != above);
                let x = last as usize - 1;
                let y = (x as isize - k) as usize;
                if let (Some(in_a), Some(in_b)) = (a.get(x), b.get(y))
                    && in_a == in_b
                {
                    last += self.slide(x, y)?;
                }
                *next = last;
                k += DIRECTION;
            }
            self.trace.push(word, diagonals.len());
        }
        Some(last)
    }
}

/// For each step of [`search`], whether it is an insertion.
#[derive(Default)]
struct Trace {
    /// From the highest bit of each.
    words: Vec<u64>,
    bits: usize,
}

impl Trace {
    /// The lowest `count` bits of `word`, 1 to 64.
    fn push(&mut self, word: u64, count: usize) {
        let (word, used) = (word << (64 - count), self.bits % 64);
        self.bits += count;
        match self.words.last_mut() {
            Some(last) if used > 0 => {
                *last |= word >> used;
                if used + count > 64 {
                    self.words.push(word << (64 - used));
                }
            }
            _ => self.words.push(word),
        }
    }

    /// From the end, which is the last step.
    fn backtrack(&self, deleted: usize, inserted: usize) -> Script {
        // How many diagonals the round has below and above the goal, and how far the path is from the goal.
        let (mut below, mut above, mut k) = (deleted as isize, inserted as isize, 0);
        let mut start = self.bits as isize - (below + above + 1);
        let step = |_| {
            let at = (start + below + if k < 0 { k } else { above - k }) as usize;
            let is_insertion = self.words[at / 64] << (at % 64) >> 63 == 1;
            if k != 0 && is_insertion == (k < 0) {
                (below, above) = (below - 1, above - 1);
                start -= below + above + 1;
            }
            k += if is_insertion { 1 } else { -1 };
            is_insertion
        };
        Script((0..deleted + inserted).map(step).collect())
    }
}
