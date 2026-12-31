//! Base64 decoding of keys and other secrets.

use bun_alloc::AllocError;
use bun_base64::Alphabet;
use bun_boringssl_sys::Secret;
use bun_core::EncodedSlice;
use bun_core::strings::{self, CodeUnits};

/// As `Buffer.from()` does. It takes both alphabets, and is faster at the one it expects.
pub fn decode_lenient(text: EncodedSlice<'_>, alphabet: Alphabet) -> Result<Secret, AllocError> {
    let mut low_bytes;
    let text = match text.code_units() {
        CodeUnits::U8(bytes) => bytes,
        CodeUnits::U16(units) => {
            low_bytes = Secret::try_zeroed(units.len()).ok_or(AllocError)?;
            strings::copy_u16_into_u8(&mut low_bytes, units);
            &low_bytes
        }
    };
    let capacity = bun_base64::decode_lenient_len(text.len());
    let mut bytes = Secret::try_zeroed(capacity).ok_or(AllocError)?;
    let len = bun_base64::decode_lenient(&mut bytes, text, alphabet);
    Ok(bytes.truncated(len))
}
