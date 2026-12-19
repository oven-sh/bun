//! Percent-encoding of the strings of JavaScript.
#![forbid(unsafe_code)]

use core::ops::RangeInclusive;

use bun_alloc::AllocError;
use bun_collections::smallvec::SmallVec;
use bun_core::fmt::{hex_byte_upper, hex_pair_value};
use bun_core::strings::{self, ByteSet, CodeUnits};
use bun_core::vec::BorrowedCursor;
use bun_core::{EncodedSlice, WTFString};

/// An unpaired surrogate is taken for U+FFFD.
pub struct PercentEncoding {
    encodes_to_itself: ByteSet,
    /// What a character becomes that needs no escape, or zero.
    as_one_byte: [u8; 256],
    latin1_lengths: [u8; 256],
}

/// `encodeURIComponent()`
pub static URI_COMPONENT: PercentEncoding = PercentEncoding::keeping(&[
    b'!'..=b'!',
    b'\''..=b'*',
    b'-'..=b'.',
    b'0'..=b'9',
    b'A'..=b'Z',
    b'_'..=b'_',
    b'a'..=b'z',
    b'~'..=b'~',
]);

const MAX_ESCAPED_LENGTH: usize = 4 * 3;

#[inline]
fn escape(character: char, to: &mut [u8]) -> usize {
    let mut utf8 = [0; 4];
    let utf8 = character.encode_utf8(&mut utf8).as_bytes();
    for (&byte, to) in utf8.iter().zip(to[..MAX_ESCAPED_LENGTH].as_chunks_mut().0) {
        let [high, low] = hex_byte_upper(byte);
        *to = [b'%', high, low];
    }
    utf8.len() * 3
}

impl PercentEncoding {
    pub(crate) const fn keeping(ascii: &[RangeInclusive<u8>]) -> Self {
        let (encodes_to_itself, mut as_one_byte) = (ByteSet::new(ascii), [0; 256]);
        let (mut latin1_lengths, mut byte) = ([2 * 3; 256], 0);
        while byte < 0x80 {
            latin1_lengths[byte as usize] = 3;
            if encodes_to_itself.contains(byte) {
                as_one_byte[byte as usize] = byte;
                latin1_lengths[byte as usize] = 1;
            }
            byte += 1;
        }
        Self {
            encodes_to_itself,
            as_one_byte,
            latin1_lengths,
        }
    }

    pub(crate) const fn with_plus_for_space(mut self) -> Self {
        self.as_one_byte[b' ' as usize] = b'+';
        self.latin1_lengths[b' ' as usize] = 1;
        self
    }

    #[inline]
    fn as_one_byte(&self, unit: u16) -> u8 {
        self.as_one_byte[usize::from(unit.min(0xff))]
    }

    #[inline]
    pub fn encoded_length(&self, text: EncodedSlice<'_>) -> usize {
        match text.code_units() {
            CodeUnits::U8(latin1) => {
                let (run, rest) = latin1.split_at(self.encodes_to_itself.prefix_len(latin1));
                let length = |&it| usize::from(self.latin1_lengths[usize::from(it)]);
                run.len() + rest.iter().map(length).sum::<usize>()
            }
            CodeUnits::U16(_) => {
                3 * text.utf8_byte_length() - 2 * text.count(|it| self.as_one_byte(it) != 0)
            }
        }
    }

    #[inline]
    fn encode_each<T: Copy + Into<u16>>(&self, text: &[T], to: &mut BorrowedCursor<'_, u8>) {
        let (mut staged, mut length, mut index) = ([0; 128], 0, 0);
        while let Some(&unit) = text.get(index) {
            if length > staged.len() - MAX_ESCAPED_LENGTH {
                to.append(&staged[..length]);
                length = 0;
            }
            staged[length] = self.as_one_byte(unit.into());
            if staged[length] != 0 {
                (length, index) = (length + 1, index + 1);
                continue;
            }
            let character = char::decode_utf16(text[index..].iter().map(|&it| it.into())).next();
            let character = (character.and_then(Result::ok)).unwrap_or(char::REPLACEMENT_CHARACTER);
            index += character.len_utf16();
            length += escape(character, &mut staged[length..]);
        }
        to.append(&staged[..length]);
    }

    pub(crate) const fn room_for_latin1(length: usize) -> usize {
        length * 2 * 3 + MAX_ESCAPED_LENGTH
    }

    /// `to` has [`room_for_latin1`](Self::room_for_latin1). Returns how much is written.
    #[inline]
    pub(crate) fn encode_short_latin1(&self, latin1: &[u8], to: &mut [u8]) -> usize {
        let mut length = 0;
        for &unit in latin1 {
            let byte = self.as_one_byte(unit.into());
            to[length] = byte;
            length += match byte {
                0 => escape(unit.into(), &mut to[length..]),
                _ => 1,
            };
        }
        length
    }

    #[inline]
    pub fn encode(&self, text: EncodedSlice<'_>, mut to: BorrowedCursor<'_, u8>) {
        let mut rest = match text.code_units() {
            CodeUnits::U8(latin1) => latin1,
            CodeUnits::U16(utf16) => return self.encode_each(utf16, &mut to),
        };
        loop {
            let (run, after) = rest.split_at(self.encodes_to_itself.prefix_len(rest));
            to.append(run);
            if after.is_empty() {
                return;
            }
            let (mixed, after) = after.split_at(after.len().min(64));
            self.encode_each(mixed, &mut to);
            rest = after;
        }
    }
}

#[inline]
pub(crate) fn take_escaped_byte(input: &[u8]) -> Option<(u8, &[u8])> {
    let [b'%', high, low, rest @ ..] = input else {
        return None;
    };
    Some((hex_pair_value(*high, *low)?, rest))
}

#[inline]
fn is_character(sequence: [u8; 4], length: usize) -> bool {
    let code_point = strings::decode_wtf8_rune_t_multibyte(sequence, length as u8, u32::MAX);
    char::from_u32(code_point).is_some()
}

/// `decodeURIComponent()`, but a `%` that starts no escape stays, and escapes that are no character become U+FFFD.
pub fn decode(utf8: &[u8]) -> Result<WTFString, AllocError> {
    let Some(start) = strings::index_of_char_usize(utf8, b'%') else {
        return WTFString::try_from_utf8(utf8);
    };
    let mut decoded = SmallVec::<[u8; 256]>::new();
    decoded.try_reserve(utf8.len()).map_err(|_| AllocError)?;
    decoded.extend_from_slice(utf8);
    let (decoded, mut length, mut rest) = (&mut decoded[..], start, &utf8[start..]);
    // `decoded` is Latin-1 until a character is not.
    let (mut is_latin1, mut is_ascii) = (strings::is_all_ascii(utf8), true);
    while let [first, after_first @ ..] = rest {
        let Some((lead, after)) = take_escaped_byte(rest) else {
            decoded[length] = *first;
            let to = &mut decoded[length + 1..];
            let copied = strings::copy_replacing_until::<0, 0>(after_first, b'%', to);
            (length, rest) = (length + 1 + copied, &after_first[copied..]);
            continue;
        };
        rest = after;
        if lead.is_ascii() {
            decoded[length] = lead;
            length += 1;
            continue;
        }
        if is_latin1 {
            if let (0xc2 | 0xc3, Some((last @ 0x80..=0xbf, after))) =
                (lead, take_escaped_byte(rest))
            {
                decoded[length] = lead << 6 | last & 0x3f;
                (length, rest, is_ascii) = (length + 1, after, false);
                continue;
            }
            is_latin1 = false;
            if !is_ascii {
                (length, rest) = (start, &utf8[start..]);
                continue;
            }
        }
        let count = if lead < 0xf8 {
            lead.leading_ones() as usize
        } else {
            1
        };
        let mut sequence = u32::from(lead);
        for index in 1..count {
            let Some((byte @ 0x80..=0xbf, after)) = take_escaped_byte(rest) else {
                break;
            };
            (sequence, rest) = (sequence | (u32::from(byte) << (8 * index)), after);
        }
        let sequence = sequence.to_le_bytes();
        if count > 1 && is_character(sequence, count) {
            // Two escapes leave room for six bytes.
            decoded[length..][..4].copy_from_slice(&sequence);
            length += count;
        } else {
            decoded[length..][..3].copy_from_slice("\u{fffd}".as_bytes());
            length += 3;
        }
    }
    if is_latin1 {
        return WTFString::try_from_latin1(&decoded[..length]);
    }
    WTFString::try_from_utf8(&decoded[..length])
}
