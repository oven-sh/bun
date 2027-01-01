//! <https://url.spec.whatwg.org/#application/x-www-form-urlencoded>
#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_collections::smallvec::SmallVec;
use bun_core::string::wtf::append_mapped;
use bun_core::strings::{self, ByteSet, CodeUnits};
use bun_core::vec::BorrowedCursor;
use bun_core::{EncodedSlice, String, WTFString, WTFStringImplExt as _};

use crate::uri_component::{PercentEncoding, take_escaped_byte};

/// Calls `each` with the name and the value. `input` is Latin-1, or UTF-16 without unpaired surrogates.
pub fn parse<'i>(
    input: EncodedSlice<'i>,
    mut each: impl FnMut(WTFString, WTFString) -> Result<(), AllocError>,
) -> Result<(), AllocError> {
    let max_utf8_length = String::max_length() / size_of::<u16>();
    let may_be_too_long = input.len * 3 > max_utf8_length;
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

static DECODES_TO_ITSELF: ByteSet = ByteSet::new(&[0..=b'$', b'&'..=b'*', b','..=0xff]);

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
    if let CodeUnits::U8(latin1) = part.code_units()
        && DECODES_TO_ITSELF.contains_all(latin1)
    {
        return WTFString::try_from_latin1(latin1);
    }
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

pub fn serialize(pairs: &Pairs) -> Result<WTFString, AllocError> {
    let length = serialized_length(pairs);
    if length > String::max_length() {
        return Err(AllocError);
    }
    WTFString::try_latin1_with(length, |to| write(pairs, to))
}

pub fn serialize_to_vec(pairs: &Pairs) -> Result<Vec<u8>, AllocError> {
    let mut bytes = Vec::new();
    (bytes.try_reserve_exact(serialized_length(pairs))).map_err(|_| AllocError)?;
    bun_core::vec::append_with(&mut bytes, usize::MAX, |to| write(pairs, to));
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
