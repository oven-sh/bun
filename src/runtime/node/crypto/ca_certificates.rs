//! The argument of `tls.setDefaultCACertificates()`.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_collections::StringSet;
use bun_crypto::CryptoErrorStore;
use bun_crypto::x509::{self, ParseCertificatesError};
use bun_jsc::bindgen::{JsLocal, JsScope, Result};

use super::byte_source::StringOrBufferSource;

fn collect_pems<'a>(
    cx: &mut JsScope<'a>,
    pems: &mut StringSet,
    bundle: JsLocal<'a>,
) -> Result<'a, ()> {
    let heap = &cx.heap;
    let Some(bundle) = StringOrBufferSource::from_js(heap, bundle, None)? else {
        return Err(heap.type_error(format_args!("expected a string or ArrayBufferView")));
    };
    if bundle.is_detached() {
        return Err(heap.type_error(format_args!("certificate buffer is detached")));
    }
    let parsed = {
        let bundle = bundle.to_byte_source(heap)?;
        if i32::try_from(bundle.len()).is_err() {
            return Err(heap.type_error(format_args!("certificate is too large")));
        }
        x509::for_each_pem_certificate(bundle.as_racy_bytes(), |cert| {
            pems.insert(&cert.to_pem().ok_or(AllocError)?);
            Ok(())
        })
    };
    parsed.map_err(|error| match error {
        ParseCertificatesError::Parse(errors) => {
            cx.crypto_error(&errors, &CryptoErrorStore::empty_queue_message())
        }
        ParseCertificatesError::Alloc(error) => error.into(),
    })
}

pub(crate) fn parse_ca_certificates<'a>(
    cx: &mut JsScope<'a>,
    certs: JsLocal<'a>,
) -> Result<'a, Vec<Box<[u8]>>> {
    let mut pems = StringSet::new();
    certs.try_for_each(cx, |cx, bundle| {
        collect_pems(cx, &mut pems, bundle).map_err(|error| error.into_js_error(cx.global()))
    })?;
    Ok(pems.keys().to_vec())
}
