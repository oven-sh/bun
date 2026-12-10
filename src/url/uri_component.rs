//! Percent-encoding of the strings of JavaScript.
#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_collections::smallvec::SmallVec;
use bun_core::fmt::{hex_byte_upper, hex_pair_value};
use bun_core::strings::{self, ByteSet, CodeUnits};
use bun_core::vec::BorrowedCursor;
use bun_core::{EncodedSlice, WTFString};

/// An unpaired surrogate is taken for U+FFFD.
pub struct PercentEncoding {
    pub(crate) encodes_to_itself: ByteSet,
    pub(crate) is_space_plus: bool,
}

/// `encodeURIComponent()`
pub static URI_COMPONENT: PercentEncoding = PercentEncoding {
    encodes_to_itself: ByteSet::new(&[
        b'!'..=b'!',
        b'\''..=b'*',
        b'-'..=b'.',
        b'0'..=b'9',
        b'A'..=b'Z',
        b'_'..=b'_',
        b'a'..=b'z',
        b'~'..=b'~',
    ]),
    is_space_plus: false,
};

impl PercentEncoding {
    #[inline]
    fn as_one_byte(&self, unit: u16) -> Option<u8> {
        match u8::try_from(unit) {
            Ok(byte) if self.encodes_to_itself.contains(byte) => Some(byte),
            Ok(b' ') if self.is_space_plus => Some(b'+'),
            _ => None,
        }
    }

    #[inline]
    pub fn encoded_length(&self, text: EncodedSlice<'_>) -> usize {
        match text.code_units() {
            CodeUnits::U8(latin1) => {
                let (run, rest) = latin1.split_at(self.encodes_to_itself.prefix_len(latin1));
                let length = |&it: &u8| match self.as_one_byte(it.into()) {
                    Some(_) => 1,
                    None => 3 * char::from(it).len_utf8(),
                };
                run.len() + rest.iter().map(length).sum::<usize>()
            }
            CodeUnits::U16(_) => {
                3 * text.utf8_byte_length() - 2 * text.count(|it| self.as_one_byte(it).is_some())
            }
        }
    }

    #[inline]
    fn encode_each<T: Copy + Into<u16>>(&self, mut rest: &[T], to: &mut BorrowedCursor<'_, u8>) {
        let (mut staged, mut length) = ([0; 128], 0);
        while let [first, after @ ..] = rest {
            if length > staged.len() - 4 * 3 {
                to.append(&staged[..length]);
                length = 0;
            }
            if let Some(byte) = self.as_one_byte((*first).into()) {
                staged[length] = byte;
                (length, rest) = (length + 1, after);
                continue;
            }
            let character = char::decode_utf16(rest.iter().map(|&it| it.into())).next();
            let character = (character.and_then(Result::ok)).unwrap_or(char::REPLACEMENT_CHARACTER);
            rest = &rest[character.len_utf16()..];
            for byte in character.encode_utf8(&mut [0; 4]).bytes() {
                let [high, low] = hex_byte_upper(byte);
                staged[length..][..3].copy_from_slice(&[b'%', high, low]);
                length += 3;
            }
        }
        to.append(&staged[..length]);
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
    let Some(first) = strings::index_of_char_usize(utf8, b'%') else {
        return WTFString::try_from_utf8(utf8);
    };
    let mut decoded = SmallVec::<[u8; 256]>::new();
    decoded.try_reserve(utf8.len()).map_err(|_| AllocError)?;
    decoded.extend_from_slice(utf8);
    let (decoded, mut length, mut rest) = (&mut decoded[..], first, &utf8[first..]);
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
    WTFString::try_from_utf8(&decoded[..length])
}
