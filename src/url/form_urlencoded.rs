//! <https://url.spec.whatwg.org/#application/x-www-form-urlencoded>
#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_collections::smallvec::SmallVec;
use bun_core::strings::{self, ByteSet, CodeUnits};
use bun_core::vec::BorrowedCursor;
use bun_core::{CompactString, EncodedSlice, InlineString, String, WTFString};

use crate::uri_component::{PercentEncoding, take_escaped_byte};

/// Calls `each` with the name and the value. `input` is Latin-1, or UTF-16 without unpaired surrogates.
pub fn parse(
    input: EncodedSlice<'_>,
    mut each: impl FnMut(CompactString, CompactString) -> Result<(), AllocError>,
) -> Result<(), AllocError> {
    let max_utf8_length = String::max_length() / size_of::<u16>();
    let may_be_too_long = input.len * 3 > max_utf8_length;
    if !may_be_too_long && let CodeUnits::U8(latin1) = input.code_units() {
        return parse_latin1(latin1, each);
    }
    let decode = |part: EncodedSlice<'_>| {
        if may_be_too_long
            && (!part.is_ascii() || part.contains_ascii(b'%'))
            && part.utf8_byte_length() > max_utf8_length
        {
            return Err(AllocError);
        }
        decode(part)
    };
    input.non_empty_parts(b'&').try_for_each(|pair| {
        let (name, value) = (pair.split_once_ascii(b'=')).unwrap_or((pair, EncodedSlice::EMPTY));
        each(decode(name)?, decode(value)?)
    })
}

/// Reads what needs no decoding only once.
fn parse_latin1(
    mut rest: &[u8],
    mut each: impl FnMut(CompactString, CompactString) -> Result<(), AllocError>,
) -> Result<(), AllocError> {
    loop {
        while let [b'&', after @ ..] = rest {
            rest = after;
        }
        if rest.is_empty() {
            return Ok(());
        }
        let name = take_part(&mut rest, *b"%+&=", &PLAIN_IN_NAME, |it| {
            IN_NAME.short_prefix_len(it)
        })?;
        let value = match rest {
            [b'=', after @ ..] => {
                rest = after;
                take_part(&mut rest, *b"%+&", &PLAIN_IN_VALUE, |it| {
                    (EncodedSlice::latin1(it).split_once_ascii(b'&'))
                        .map_or(it.len(), |it| it.0.len)
                })?
            }
            _ => CompactString::empty(),
        };
        each(name, value)?;
    }
}

static IN_NAME: ByteSet = ByteSet::new(&[0..=b'%', b'\''..=b'<', b'>'..=0xff]);
static PLAIN_IN_NAME: ByteSet = ByteSet::new(&[0..=b'$', b'\''..=b'*', b','..=b'<', b'>'..=0xff]);
static PLAIN_IN_VALUE: ByteSet = ByteSet::new(&[0..=b'$', b'\''..=b'*', b','..=0xff]);

/// `plain` is everything but `stops`.
#[inline(always)]
fn take_part<const N: usize>(
    rest: &mut &[u8],
    stops: [u8; N],
    plain: &ByteSet,
    find_end: impl Fn(&[u8]) -> usize,
) -> Result<CompactString, AllocError> {
    let (text, mut length) = (*rest, 0);
    length = loop {
        let Some(&word) = text[length..].first_chunk().filter(|_| length < 24) else {
            break length + plain.prefix_len(&text[length..]);
        };
        if let Some(index) = strings::index_of_any_in_word(word, stops) {
            break length + index;
        }
        length += word.len();
    };
    *rest = &text[length..];
    if !matches!(rest, [b'%' | b'+', ..]) {
        return CompactString::try_from_prefix(text, length);
    }
    let part;
    (part, *rest) = text.split_at(length + find_end(rest));
    decode(EncodedSlice::latin1(part))
}

fn decode(part: EncodedSlice<'_>) -> Result<CompactString, AllocError> {
    if !part.contains_ascii(b'%') {
        return WTFString::try_copy_replacing(part, b'+', b' ').map(Into::into);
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
    let decoded = &decoded[..length];
    match InlineString::from_latin1(decoded) {
        Some(inline) if strings::is_all_ascii(decoded) => Ok(inline.into()),
        _ => WTFString::try_from_utf8(decoded).map(Into::into),
    }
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

type Pairs = [(CompactString, CompactString)];

pub fn serialize(pairs: &Pairs) -> Result<WTFString, AllocError> {
    let mut buffer = [0; _];
    let serializer = Serializer::new(pairs, &mut buffer);
    let length = serializer.length();
    if length > String::max_length() {
        return Err(AllocError);
    }
    WTFString::try_latin1_with(length, |to| serializer.write(to))
}

pub fn serialize_to_vec(pairs: &Pairs) -> Result<Vec<u8>, AllocError> {
    let (mut buffer, mut bytes) = ([0; _], Vec::new());
    let serializer = Serializer::new(pairs, &mut buffer);
    (bytes.try_reserve_exact(serializer.length())).map_err(|_| AllocError)?;
    bun_core::vec::append_with(&mut bytes, usize::MAX, |to| serializer.write(to));
    Ok(bytes)
}

/// The short pairs at the start are encoded in one pass. The others are measured first.
struct Serializer<'s> {
    encoded: &'s [u8],
    others: &'s Pairs,
}

impl<'s> Serializer<'s> {
    fn new(mut others: &'s Pairs, buffer: &'s mut [u8; 384]) -> Self {
        /// From here on, to look for runs that need no escapes is faster.
        const LONG_PAIR: usize = 40;
        let mut length = 0;
        while let [(name, value), after @ ..] = others
            && let CodeUnits::U8(name) = name.to_encoded_slice().code_units()
            && let CodeUnits::U8(value) = value.to_encoded_slice().code_units()
            && let size @ ..LONG_PAIR = name.len() + value.len()
            && PercentEncoding::room_for_latin1(size) + "=&".len() <= buffer.len() - length
        {
            for (part, separator) in [(name, b'='), (value, b'&')] {
                length += FORM.encode_short_latin1(part, &mut buffer[length..]);
                buffer[length] = separator;
                length += 1;
            }
            others = after;
        }
        let encoded = &buffer[..length.saturating_sub(others.is_empty().into())];
        Self { encoded, others }
    }

    fn length(&self) -> usize {
        let mut length = self.encoded.len() + (self.others.len() * 2).saturating_sub(1);
        for (name, value) in self.others {
            length += FORM.encoded_length(name.to_encoded_slice());
            length += FORM.encoded_length(value.to_encoded_slice());
        }
        length
    }

    fn write(&self, mut to: BorrowedCursor<'_, u8>) {
        to.append(self.encoded);
        let parts = self.others.iter().flat_map(|(name, value)| [name, value]);
        for (index, part) in parts.enumerate() {
            if index > 0 {
                to.append(if index % 2 == 0 { b"&" } else { b"=" });
            }
            FORM.encode(part.to_encoded_slice(), to.reborrow());
        }
    }
}
