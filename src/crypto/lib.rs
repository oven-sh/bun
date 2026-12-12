//! What `node:crypto` and the Web Crypto API compute, without JavaScript.

#![forbid(unsafe_code)]
#![allow(non_upper_case_globals, reason = "BoringSSL's constants")]
#![feature(core_io_borrowed_buf)]

pub mod cipher;
pub mod dh;
pub mod digest;
pub mod ec;
pub mod error;
pub mod jwk;
pub mod key;
pub mod prime;
pub mod sign;
pub mod spkac;
pub mod web;
pub mod x509;

use bun_alloc::AllocError;
use bun_base64::Alphabet;
use bun_core::vec::try_zeroed;
use bun_core::{CStrRef, EncodedSlice, RacyBytes, SensitiveBytes};

/// As `Buffer.from()` does. It takes both alphabets, and is faster at the one it expects.
pub fn decode_base64(
    text: EncodedSlice<'_>,
    alphabet: Alphabet,
) -> Result<SensitiveBytes, AllocError> {
    let mut low_bytes;
    let text = if text.is_16bit() {
        low_bytes = SensitiveBytes::from(try_zeroed(text.len)?);
        bun_core::strings::copy_u16_into_u8(&mut low_bytes, text.utf16_slice());
        &low_bytes
    } else {
        text.slice()
    };
    let room = bun_base64::decode_lenient_len(text.len());
    let mut bytes = SensitiveBytes::from(try_zeroed(room)?);
    let len = bun_base64::decode_lenient(&mut bytes, text, alphabet);
    bytes.truncate(len);
    Ok(bytes)
}

/// For a table of BoringSSL's, all of whose names are shorter than the buffer.
fn look_up<T>(name: &[u8], find: impl FnOnce(CStrRef<'_>) -> Option<T>) -> Option<T> {
    let name = bun_core::slice_to_nul(name);
    let mut buffer = [0u8; 64];
    buffer[..63].get_mut(..name.len())?.copy_from_slice(name);
    find(CStrRef::from_slice_with_nul(&buffer))
}

fn skip_byte_order_mark(pem: RacyBytes<'_>) -> RacyBytes<'_> {
    match pem.split_at(3) {
        Some((mark, rest)) if mark.first() == Some([0xefu8, 0xbb, 0xbf]) && !rest.is_empty() => {
            rest
        }
        _ => pem,
    }
}

/// The lengths of the header and of the contents of the SEQUENCE that `der` starts with.
fn sequence_lengths(der: RacyBytes<'_>) -> Option<(usize, usize)> {
    match der.first::<[u8; 2]>()? {
        [0x30, len @ ..=0x7f] => Some((2, len.into())),
        [0x30, count] => {
            let count = Some(usize::from(count & 0x7f)).filter(|&it| it <= size_of::<usize>())?;
            let len = der.split_at(2)?.1.split_at(count)?.0.chunks::<u8>();
            let len = len.fold(0, |len, byte| len << 8 | usize::from(byte));
            Some((2 + count, len))
        }
        _ => None,
    }
}

/// `None` unless all of it is there.
fn first_sequence(der: RacyBytes<'_>) -> Option<RacyBytes<'_>> {
    let (header, contents) = sequence_lengths(der)?;
    Some(der.split_at(header.checked_add(contents)?)?.0)
}
