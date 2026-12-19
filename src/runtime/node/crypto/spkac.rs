//! The functions of `Certificate`.

#![forbid(unsafe_code)]

use bun_core::RacyBytes;
use bun_crypto::spkac;
use bun_jsc::bindgen::{BufferSource, JsHeap, JsLocal, Result};

use super::util::check_size_int32;

/// An empty string for empty input.
fn with_spkac_bytes<'a>(
    heap: &JsHeap<'a>,
    input: JsLocal<'a, BufferSource>,
    f: impl FnOnce(RacyBytes<'_>) -> Result<'a, JsLocal<'a>>,
) -> Result<'a, JsLocal<'a>> {
    input.with_racy_bytes(heap, |bytes| {
        check_size_int32(heap, bytes.len(), "spkac is too large")?;
        // https://github.com/nodejs/node/blob/v26.12.1/src/crypto/crypto_spkac.cc#L26
        if bytes.is_empty() {
            return Ok(heap.empty_string().as_value());
        }
        f(bytes)
    })
}

fn buffer_or_empty_string<'a>(
    heap: &JsHeap<'a>,
    exported: Option<&[u8]>,
) -> Result<'a, JsLocal<'a>> {
    match exported {
        Some(bytes) => Ok(heap.create_buffer(bytes)?.as_value()),
        None => Ok(heap.empty_string().as_value()),
    }
}

pub(crate) fn cert_verify_spkac<'a>(
    heap: &JsHeap<'a>,
    input: JsLocal<'a, BufferSource>,
) -> Result<'a, JsLocal<'a>> {
    with_spkac_bytes(heap, input, |it| Ok(JsLocal::boolean(spkac::verify(it))))
}

pub(crate) fn cert_export_public_key<'a>(
    heap: &JsHeap<'a>,
    input: JsLocal<'a, BufferSource>,
) -> Result<'a, JsLocal<'a>> {
    with_spkac_bytes(heap, input, |it| {
        buffer_or_empty_string(heap, spkac::export_public_key(it).as_deref())
    })
}

pub(crate) fn cert_export_challenge<'a>(
    heap: &JsHeap<'a>,
    input: JsLocal<'a, BufferSource>,
) -> Result<'a, JsLocal<'a>> {
    with_spkac_bytes(heap, input, |it| {
        buffer_or_empty_string(heap, spkac::export_challenge(it).as_deref())
    })
}
