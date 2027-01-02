#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_core::idna::{self, Mode};
use bun_core::{WTFString, WTFStringImplExt as _};
use bun_jsc::bindgen::{JsHeap, JsLocal, Result};
use bun_jsc::{ErrorCode, JSString};
use bun_url::whatwg::{Parsed, parse_host, split_host};

type Text<'a> = JsLocal<'a, JSString>;

/// As the `hostname` setter of a `ws:` URL, which is what Node runs.
fn parse_as_host<'a>(heap: &JsHeap<'a>, domain: Text<'a>) -> Result<'a, Option<Parsed>> {
    let domain = domain.resolve(heap)?;
    let is_special = true;
    match split_host(domain.to_encoded_slice(), is_special) {
        (host, None) if host.len != 0 => Ok(parse_host(host, is_special)?),
        _ => Ok(None),
    }
}

pub(crate) fn domain_to_ascii<'a>(heap: &JsHeap<'a>, domain: Text<'a>) -> Result<'a, Text<'a>> {
    match parse_as_host(heap, domain)? {
        Some(url) => Ok(heap.try_create_string(url.host())?),
        None => Ok(heap.empty_string()),
    }
}

pub(crate) fn domain_to_unicode<'a>(heap: &JsHeap<'a>, domain: Text<'a>) -> Result<'a, Text<'a>> {
    match parse_as_host(heap, domain)?.map(|url| idna::host_to_unicode(url.host())) {
        Some(Ok(unicode)) => Ok(heap.adopt_string(unicode)),
        Some(Err(idna::Error::OutOfMemory)) => Err(AllocError.into()),
        Some(Err(idna::Error::Invalid)) | None => Ok(heap.empty_string()),
    }
}

pub(crate) fn idna_to_ascii<'a>(heap: &JsHeap<'a>, domain: WTFString) -> Text<'a> {
    // https://url.spec.whatwg.org/#idna: the `xn--` labels of an ASCII domain are not validated.
    let ascii = match domain.to_encoded_slice().is_ascii() {
        true => domain.try_into_ascii_lowercase().map_err(idna::Error::from),
        false => idna::to_ascii(domain, Mode::Default),
    };
    heap.adopt_string(ascii.unwrap_or_else(|_| WTFString::empty()))
}

fn or_cannot_convert<'a>(
    heap: &JsHeap<'a>,
    result: core::result::Result<WTFString, idna::Error>,
    form: &str,
) -> Result<'a, Text<'a>> {
    result.map(|it| heap.adopt_string(it)).map_err(|_| {
        let message = format_args!("Cannot convert name to {form}");
        heap.error_with_code(ErrorCode::ERR_INVALID_ARG_VALUE, message)
    })
}

pub(crate) fn icu_to_ascii<'a>(
    heap: &JsHeap<'a>,
    domain: WTFString,
    lenient: bool,
) -> Result<'a, Text<'a>> {
    let mode = if lenient {
        Mode::Lenient
    } else {
        Mode::Default
    };
    or_cannot_convert(heap, idna::to_ascii(domain, mode), "ASCII")
}

pub(crate) fn icu_to_unicode<'a>(heap: &JsHeap<'a>, domain: Text<'a>) -> Result<'a, Text<'a>> {
    let unicode = idna::to_unicode(domain.resolve(heap)?.to_encoded_slice());
    or_cannot_convert(heap, unicode, "Unicode")
}
