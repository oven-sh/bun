//! Base64 decoding of keys and other secrets.

use bun_alloc::AllocError;
use bun_base64::Alphabet;
use bun_core::strings::{self, CodeUnits};
use bun_core::{EncodedSlice, SensitiveBytes};
use bun_simdutf_sys::simdutf::base64::{self, DecodeError};

/// Node decodes the low byte of each UTF-16 code unit.
fn with_narrowed_bytes<T>(
    text: EncodedSlice<'_>,
    f: impl FnOnce(&[u8]) -> Result<T, AllocError>,
) -> Result<T, AllocError> {
    match text.code_units() {
        CodeUnits::U8(bytes) => f(bytes),
        CodeUnits::U16(units) => {
            let mut narrowed = SensitiveBytes::try_zeroed(units.len())?;
            strings::copy_u16_into_u8(&mut narrowed, units);
            f(&narrowed)
        }
    }
}

/// As `Buffer.from()` does. It takes both alphabets, and is faster at the one it expects.
pub fn decode_lenient(
    text: EncodedSlice<'_>,
    alphabet: Alphabet,
) -> Result<SensitiveBytes, AllocError> {
    with_narrowed_bytes(text, |text| {
        let mut bytes = SensitiveBytes::try_zeroed(bun_base64::decode_lenient_len(text.len()))?;
        let len = bun_base64::decode_lenient(&mut bytes, text, alphabet);
        bytes.truncate(len);
        Ok(bytes)
    })
}

/// Takes one alphabet throughout, white space and trailing `=`. `None` for anything else.
pub(crate) fn decode_forgiving(
    text: EncodedSlice<'_>,
) -> Result<Option<SensitiveBytes>, AllocError> {
    if text.is_16bit() && !text.is_ascii() {
        return Ok(None);
    }
    with_narrowed_bytes(text, |text| {
        let text = strings::trim_right(text, b"= \t\n\x0c\r");
        let len = bun_base64::decode_lenient_len(text.len());
        let mut bytes = SensitiveBytes::try_with_capacity(len)?;
        let mut decode =
            |alphabet| bytes.append_with(len, |out| base64::decode(text, out, alphabet));
        let result = match decode(Alphabet::UrlSafe) {
            Err(DecodeError::Invalid) => decode(Alphabet::Standard),
            result => result,
        };
        Ok(result.is_ok().then_some(bytes))
    })
}
