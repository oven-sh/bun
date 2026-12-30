//! <https://url.spec.whatwg.org/#application/x-www-form-urlencoded>
#![forbid(unsafe_code)]

use core::mem::MaybeUninit;

use bun_alloc::AllocError;
use bun_collections::smallvec::SmallVec;
use bun_core::string::wtf::append_mapped;
use bun_core::strings::{self, ByteSet, CodeUnits};
use bun_core::vec::{BorrowedBuf, BorrowedCursor};
use bun_core::{EncodedSlice, String, WTFString, WTFStringImplExt as _};

use crate::uri_component::{PercentEncoding, take_escaped_byte};

/// Calls `each` with the name and the value. `input` is Latin-1, or UTF-16 without unpaired surrogates.
pub fn parse<'i>(
    input: EncodedSlice<'i>,
    mut each: impl FnMut(WTFString, WTFString) -> Result<(), AllocError>,
) -> Result<(), AllocError> {
    let max_utf8_length = String::max_length() / size_of::<u16>();
    let may_be_too_long = input.len * 3 > max_utf8_length;
    if !may_be_too_long && let CodeUnits::U8(latin1) = input.code_units() {
        return parse_latin1(latin1, each);
    }
    let checked = |part: EncodedSlice<'i>| {
        if may_be_too_long
            && (!part.is_ascii() || part.contains_ascii(b'%'))
            && part.utf8_byte_length() > max_utf8_length
        {
            return Err(AllocError);
        }
        Ok(part)
    };
    input.non_empty_parts(b'&').try_for_each(|pair| {
        let (name, value) = (pair.split_once_ascii(b'=')).unwrap_or((pair, EncodedSlice::EMPTY));
        each(decode_name(checked(name)?)?, decode(checked(value)?)?)
    })
}

/// Reads what needs no decoding only once.
fn parse_latin1(
    mut rest: &[u8],
    mut each: impl FnMut(WTFString, WTFString) -> Result<(), AllocError>,
) -> Result<(), AllocError> {
    loop {
        while let [b'&', after @ ..] = rest {
            rest = after;
        }
        if rest.is_empty() {
            return Ok(());
        }
        let name = take_part(&mut rest, NAME_STOPS, &PLAIN_IN_NAME, |it| {
            IN_NAME.short_prefix_len(it)
        })?;
        let value = match rest {
            [b'=', after @ ..] => {
                rest = after;
                take_part(&mut rest, VALUE_STOPS, &PLAIN_IN_VALUE, |it| {
                    (EncodedSlice::latin1(it).split_once_ascii(b'&'))
                        .map_or(it.len(), |it| it.0.len)
                })?
            }
            _ => WTFString::empty(),
        };
        each(name, value)?;
    }
}

static IN_NAME: ByteSet = ByteSet::new(&[0..=b'%', b'\''..=b'<', b'>'..=0xff]);
static PLAIN_IN_NAME: ByteSet = ByteSet::new(&[0..=b'$', b'\''..=b'*', b','..=b'<', b'>'..=0xff]);
static PLAIN_IN_VALUE: ByteSet = ByteSet::new(&[0..=b'$', b'\''..=b'*', b','..=0xff]);

const NAME_STOPS: [u8; 4] = stops_of(&PLAIN_IN_NAME);
const VALUE_STOPS: [u8; 3] = stops_of(&PLAIN_IN_VALUE);

const fn stops_of<const N: usize>(plain: &ByteSet) -> [u8; N] {
    let (mut stops, mut count, mut byte) = ([0; N], 0, 0usize);
    while byte <= 0xff {
        if !plain.contains(byte as u8) {
            stops[count] = byte as u8;
            count += 1;
        }
        byte += 1;
    }
    assert!(count == N);
    stops
}

/// So much of a part is read a word at a time, which spares a short one the call of the SIMD kernel.
const WORD_SCAN_LENGTH: usize = 3 * size_of::<u64>();

/// `plain` is everything but `stops`.
#[inline(always)]
fn take_part<const N: usize>(
    rest: &mut &[u8],
    stops: [u8; N],
    plain: &ByteSet,
    find_end: impl Fn(&[u8]) -> usize,
) -> Result<WTFString, AllocError> {
    let (text, mut length) = (*rest, 0);
    length = loop {
        let Some(&word) = text[length..]
            .first_chunk()
            .filter(|_| length < WORD_SCAN_LENGTH)
        else {
            break length + plain.prefix_len(&text[length..]);
        };
        if let Some(index) = strings::index_of_any_in_word(word, stops) {
            break length + index;
        }
        length += word.len();
    };
    *rest = &text[length..];
    if !matches!(rest, [b'%' | b'+', ..]) {
        return WTFString::try_from_latin1(&text[..length]);
    }
    let part;
    (part, *rest) = text.split_at(length + find_end(rest));
    decode(EncodedSlice::latin1(part))
}

/// It is 8-bit if it can be, for the reason of [`WTFString::into_name`].
#[inline]
fn decode_name(part: EncodedSlice<'_>) -> Result<WTFString, AllocError> {
    if let CodeUnits::U16(utf16) = part.code_units()
        && utf16.iter().all(|&it| it <= 0xff && it != u16::from(b'%'))
    {
        let literal = |it: u16| if it as u8 == b'+' { b' ' } else { it as u8 };
        return WTFString::try_latin1_with(utf16.len(), |to| append_mapped(to, utf16, literal));
    }
    decode(part)
}

fn decode(part: EncodedSlice<'_>) -> Result<WTFString, AllocError> {
    if !part.contains_ascii(b'%') {
        return WTFString::try_copy_replacing(part, b'+', b' ');
    }
    let utf8 = part.try_to_utf8()?;
    let mut rest = utf8.slice();
    let mut decoded = SmallVec::<[u8; 256]>::new();
    decoded.try_reserve(rest.len()).map_err(|_| AllocError)?;
    decoded.extend_from_slice(rest);
    let (decoded, mut length) = (&mut decoded[..], 0);
    while let [first, after_first @ ..] = rest {
        if let Some((byte, after)) = take_escaped_byte(rest) {
            decoded[length] = byte;
            (length, rest) = (length + 1, after);
            continue;
        }
        let literal = |&it| if it == b'+' { b' ' } else { it };
        decoded[length] = literal(first);
        if let [b'%', ..] = after_first {
            (length, rest) = (length + 1, after_first);
            continue;
        }
        if let [second, after_second @ ..] = after_first
            && let [b'%', ..] = after_second
        {
            decoded[length + 1] = literal(second);
            (length, rest) = (length + 2, after_second);
            continue;
        }
        let to = &mut decoded[length + 1..];
        let copied = strings::copy_replacing_until::<b'+', b' '>(after_first, b'%', to);
        (length, rest) = (length + 1 + copied, &after_first[copied..]);
    }
    WTFString::try_from_utf8(&decoded[..length])
}

static FORM: PercentEncoding = PercentEncoding::keeping(&[
    b'*'..=b'*',
    b'-'..=b'.',
    b'0'..=b'9',
    b'A'..=b'Z',
    b'_'..=b'_',
    b'a'..=b'z',
])
.with_plus_for_space();

type Pairs = [(WTFString, WTFString)];

/// Up to so many code units, with the separators, are encoded on the stack and not measured first.
const MAX_SHORT_LENGTH: usize = 256;
/// A code unit is at most three bytes of UTF-8.
const MAX_ENCODED_UNIT_LENGTH: usize = 3 * "%XX".len();
type ShortBuffer = [MaybeUninit<u8>; MAX_SHORT_LENGTH * MAX_ENCODED_UNIT_LENGTH];

#[inline]
fn serialize_short<'b>(pairs: &Pairs, buffer: &'b mut ShortBuffer) -> Option<&'b [u8]> {
    pairs
        .iter()
        .try_fold(MAX_SHORT_LENGTH, |room, (name, value)| {
            room.checked_sub(name.length() as usize + value.length() as usize + "=&".len())
        })?;
    let mut buffer = BorrowedBuf::from(&mut buffer[..]);
    write(pairs, buffer.unfilled());
    Some(buffer.into_filled())
}

pub fn serialize(pairs: &Pairs) -> Result<WTFString, AllocError> {
    if pairs.is_empty() {
        return Ok(WTFString::empty());
    }
    let mut buffer = [MaybeUninit::uninit(); _];
    let short = serialize_short(pairs, &mut buffer);
    let length = short.map_or_else(|| serialized_length(pairs), <[u8]>::len);
    if length > String::max_length() {
        return Err(AllocError);
    }
    match short {
        Some(short) => WTFString::try_from_latin1(short),
        None => WTFString::try_latin1_with(length, |to| write(pairs, to)),
    }
}

pub fn serialize_to_vec(pairs: &Pairs) -> Result<Vec<u8>, AllocError> {
    let (mut buffer, mut bytes) = ([MaybeUninit::uninit(); _], Vec::new());
    let short = serialize_short(pairs, &mut buffer);
    let length = short.map_or_else(|| serialized_length(pairs), <[u8]>::len);
    bytes.try_reserve_exact(length).map_err(|_| AllocError)?;
    if let Some(short) = short {
        bytes.extend_from_slice(short);
    } else {
        bun_core::vec::append_with(&mut bytes, usize::MAX, |to| write(pairs, to));
    }
    Ok(bytes)
}

fn parts(pairs: &Pairs) -> impl Iterator<Item = EncodedSlice<'_>> {
    let parts = pairs.iter().flat_map(|(name, value)| [name, value]);
    parts.map(|it| it.to_encoded_slice())
}

fn serialized_length(pairs: &Pairs) -> usize {
    let lengths = parts(pairs).map(|it| FORM.encoded_length(it));
    (pairs.len() * 2).saturating_sub(1) + lengths.sum::<usize>()
}

fn write(pairs: &Pairs, mut to: BorrowedCursor<'_, u8>) {
    for (index, part) in parts(pairs).enumerate() {
        if index > 0 {
            to.append(if index % 2 == 0 { b"&" } else { b"=" });
        }
        FORM.encode(part, to.reborrow());
    }
}
