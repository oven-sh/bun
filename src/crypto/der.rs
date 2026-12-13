//! The headers of DER, to tell what to hand to which of BoringSSL's parsers.

use bun_boringssl_sys::{
    V_ASN1_BIT_STRING, V_ASN1_CONSTRUCTED, V_ASN1_INTEGER, V_ASN1_OBJECT, V_ASN1_SEQUENCE,
};
use bun_core::RacyBytes;

pub(crate) const INTEGER: u8 = V_ASN1_INTEGER as u8;
pub(crate) const BIT_STRING: u8 = V_ASN1_BIT_STRING as u8;
pub(crate) const OBJECT: u8 = V_ASN1_OBJECT as u8;
pub(crate) const SEQUENCE: u8 = (V_ASN1_SEQUENCE | V_ASN1_CONSTRUCTED) as u8;

/// The lengths of the header and of the contents. As lenient as ncrypto's `IsASN1Sequence`: BoringSSL checks the rest.
fn sequence_lengths(der: RacyBytes<'_>) -> Option<(usize, usize)> {
    match der.first::<[u8; 2]>()? {
        [SEQUENCE, len @ ..=0x7f] => Some((2, len.into())),
        [SEQUENCE, long_form] => {
            let count = usize::from(long_form & 0x7f);
            if count > size_of::<usize>() {
                return None;
            }
            let (_, rest) = der.split_at(2)?;
            let (big_endian, _) = rest.split_at(count)?;
            let len = (big_endian.chunks::<u8>()).fold(0, |len, byte| len << 8 | usize::from(byte));
            Some((2 + count, len))
        }
        _ => None,
    }
}

/// `None` unless all of it is there.
pub(crate) fn first_sequence(der: RacyBytes<'_>) -> Option<RacyBytes<'_>> {
    let (header, contents) = sequence_lengths(der)?;
    Some(der.split_at(header.checked_add(contents)?)?.0)
}

pub(crate) fn start_of_first_sequence<const N: usize>(der: RacyBytes<'_>) -> Option<[u8; N]> {
    let (header, _) = sequence_lengths(der).filter(|&(_, contents)| contents >= N)?;
    der.split_at(header)?.1.first()
}

/// The contents of the first element, if it has that tag and less than 256 bytes. Strict, for what BoringSSL does not check.
pub(crate) fn take_element<'a>(input: &mut &'a [u8], tag: u8) -> Option<&'a [u8]> {
    let (len, rest) = match **input {
        [first, ..] if first != tag => return None,
        [_, len @ ..=0x7f, ref rest @ ..] | [_, 0x81, len @ 0x80..=0xff, ref rest @ ..] => {
            (usize::from(len), rest)
        }
        _ => return None,
    };
    let contents;
    (contents, *input) = rest.split_at_checked(len)?;
    Some(contents)
}
