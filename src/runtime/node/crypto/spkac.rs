//! The functions of `Certificate`.

#![forbid(unsafe_code)]

use bun_core::RacyBytes;
use bun_crypto::spkac;
use bun_jsc::bindgen::{JsHeap, JsLocal, Result, to_js};

use super::util::{Buffer, check_size_int32};

/// An empty string for empty input, and where `f` returns `None`.
fn with_spkac_bytes<'a>(
    heap: &JsHeap<'a>,
    spkac: Buffer<'a>,
    f: impl FnOnce(RacyBytes<'_>) -> Option<Result<'a, JsLocal<'a>>>,
) -> Result<'a, JsLocal<'a>> {
    spkac.with_racy_bytes(heap, |spkac| {
        check_size_int32(heap, spkac.len(), "spkac is too large")?;
        // https://github.com/nodejs/node/blob/v26.12.1/src/crypto/crypto_spkac.cc#L26
        let spkac = Some(spkac).filter(|it| !it.is_empty());
        (spkac.and_then(f)).unwrap_or_else(|| Ok(heap.empty_string().as_value()))
    })
}

pub(crate) fn cert_verify_spkac<'a>(
    heap: &JsHeap<'a>,
    spkac: Buffer<'a>,
) -> Result<'a, JsLocal<'a>> {
    with_spkac_bytes(heap, spkac, |it| Some(to_js::bool(heap, spkac::verify(it))))
}

pub(crate) fn cert_export_public_key<'a>(
    heap: &JsHeap<'a>,
    spkac: Buffer<'a>,
) -> Result<'a, JsLocal<'a>> {
    with_spkac_bytes(heap, spkac, |it| {
        Some(
            heap.create_buffer(&spkac::export_public_key(it)?)
                .map(JsLocal::as_value),
        )
    })
}

pub(crate) fn cert_export_challenge<'a>(
    heap: &JsHeap<'a>,
    spkac: Buffer<'a>,
) -> Result<'a, JsLocal<'a>> {
    with_spkac_bytes(heap, spkac, |it| {
        Some(
            heap.create_buffer(&spkac::export_challenge(it)?)
                .map(JsLocal::as_value),
        )
    })
}
