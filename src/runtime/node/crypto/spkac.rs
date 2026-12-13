//! The functions of `Certificate`.

#![forbid(unsafe_code)]

use bun_core::RacyBytes;
use bun_crypto::spkac;
use bun_jsc::bindgen::{JsHeap, JsLocal, Result, to_js};

use super::arguments::{Buffer, check_not_too_large};

/// An empty string for empty input, and where `read` returns `None`.
fn read_spkac<'a>(
    heap: &JsHeap<'a>,
    spkac: Buffer<'a>,
    read: impl FnOnce(RacyBytes<'_>) -> Option<Result<'a, JsLocal<'a>>>,
) -> Result<'a, JsLocal<'a>> {
    spkac.with_racy_bytes(heap, |spkac| {
        check_not_too_large(heap, spkac.len(), "spkac")?;
        // https://github.com/nodejs/node/blob/v26.12.1/src/crypto/crypto_spkac.cc#L26
        let spkac = Some(spkac).filter(|it| !it.is_empty());
        (spkac.and_then(read)).unwrap_or_else(|| Ok(heap.empty_string().as_value()))
    })
}

pub(crate) fn cert_verify_spkac<'a>(
    heap: &JsHeap<'a>,
    spkac: Buffer<'a>,
) -> Result<'a, JsLocal<'a>> {
    read_spkac(heap, spkac, |it| Some(to_js::bool(heap, spkac::verify(it))))
}

pub(crate) fn cert_export_public_key<'a>(
    heap: &JsHeap<'a>,
    spkac: Buffer<'a>,
) -> Result<'a, JsLocal<'a>> {
    read_spkac(heap, spkac, |it| {
        Some(
            heap.create_buffer(&spkac::public_key_pem(it)?)
                .map(JsLocal::as_value),
        )
    })
}

pub(crate) fn cert_export_challenge<'a>(
    heap: &JsHeap<'a>,
    spkac: Buffer<'a>,
) -> Result<'a, JsLocal<'a>> {
    read_spkac(heap, spkac, |it| {
        Some(
            heap.create_buffer(&spkac::challenge(it)?)
                .map(JsLocal::as_value),
        )
    })
}
