//! <https://wicg.github.io/webcrypto-modern-algos/#SubtleCrypto-method-supports>, as Node.js has it: the
//! conversion of an argument throws, and what fails after that is `false`.

use bun_webcrypto::{Algorithm, ImportParams};

use super::convert::Convert as _;
use super::normalize::{Identifier, MAX_NAME_LEN};
use super::settle::{Fallible, ignore};
use crate::ErrorCode;
use crate::bindgen::{JsLocal, JsScope, Result};
use crate::generated_bindgen::subtle_crypto::js_SubtleCrypto as js;

pub(crate) fn supports<'a>(
    cx: &mut JsScope<'a>,
    this: JsLocal<'a>,
    operation: JsLocal<'a>,
    algorithm: Option<JsLocal<'a>>,
    third: Option<JsLocal<'a>>,
) -> Result<'a, bool> {
    // A context of node:vm has no such constructor.
    let realm = this.downcast().and_then(|it| cx.in_realm_of(it));
    if realm.is_none_or(|it| js::constructor(it.heap.default_realm()).to_js() != this.to_js()) {
        let message = format_args!("Value of \"this\" must be of type SubtleCrypto constructor");
        return Err(cx
            .heap
            .error_with_code(ErrorCode::ERR_INVALID_THIS, message));
    }
    let algorithm = algorithm.ok_or_else(|| cx.heap.not_enough_arguments())?;
    let operation = operation.to_js().to_bun_string(cx.global())?;
    let operation = operation.trunc(MAX_NAME_LEN).to_utf8();
    let algorithm = Identifier::convert(cx, algorithm)?;
    let third = third.unwrap_or(JsLocal::NULL);

    let answer = match &*operation {
        b"encrypt" | b"decrypt" => algorithm.for_cipher(cx).map(|_| true),
        b"sign" | b"verify" => algorithm.for_signature(cx).map(|_| true),
        b"digest" => algorithm.for_digest(cx).map(|_| true),
        b"encapsulateBits" | b"decapsulateBits" => algorithm.for_kem(cx).map(|_| true),
        b"importKey" => algorithm.for_import(cx).map(|_| true),
        b"exportKey" => algorithm.for_import(cx).map(|it| it.0.is_exportable()),
        b"getPublicKey" => algorithm.for_import(cx).map(|it| it.0.has_key_pairs()),
        b"generateKey" => generates(cx, algorithm),
        b"deriveBits" if third.to_js().is_null() => derives_bits(cx, algorithm, None),
        b"deriveBits" => {
            // An `unsigned long`, which wraps.
            let length = third.to_js().to_number(cx.global())?.trunc();
            derives_bits(
                cx,
                algorithm,
                Some(length.rem_euclid(f64::from(u32::MAX) + 1.0) as u32),
            )
        }
        b"deriveKey" => {
            let key = Identifier::convert(cx, third)?;
            derives_key(cx, algorithm, key)
        }
        b"wrapKey" => {
            let key = Identifier::convert(cx, third)?.for_import(cx);
            key.and_then(|it| Ok(it.0.is_exportable() && wraps(cx, algorithm)?))
        }
        b"unwrapKey" => {
            let key = Identifier::convert(cx, third)?.for_import(cx);
            key.and_then(|_| wraps(cx, algorithm))
        }
        b"encapsulateKey" | b"decapsulateKey" => {
            let key = Identifier::convert(cx, third)?;
            encapsulates_key(cx, algorithm, key)
        }
        _ => Ok(false),
    };
    Ok(ignore(cx, answer)? == Some(true))
}

fn generates<'a>(cx: &mut JsScope<'a>, algorithm: Identifier<'a>) -> Fallible<'a, bool> {
    Ok(algorithm.for_generation(cx)?.0 != Algorithm::Hmac
        || algorithm.for_key_length(cx)?.bits().is_ok())
}

fn derives_bits<'a>(
    cx: &mut JsScope<'a>,
    algorithm: Identifier<'a>,
    bits: Option<u32>,
) -> Fallible<'a, bool> {
    let (algorithm, params) = algorithm.for_derivation(cx)?;
    Ok(params.supports_length(algorithm, bits))
}

fn derives_key<'a>(
    cx: &mut JsScope<'a>,
    algorithm: Identifier<'a>,
    key: Identifier<'a>,
) -> Fallible<'a, bool> {
    key.for_import(cx)?;
    let bits = key.for_key_length(cx)?.bits()?;
    derives_bits(cx, algorithm, bits)
}

fn wraps<'a>(cx: &mut JsScope<'a>, algorithm: Identifier<'a>) -> Fallible<'a, bool> {
    let is_key_wrap = algorithm.is_key_wrap(cx);
    if ignore(cx, is_key_wrap)? == Some(true) {
        return Ok(true);
    }
    algorithm.for_cipher(cx).map(|_| true)
}

fn encapsulates_key<'a>(
    cx: &mut JsScope<'a>,
    algorithm: Identifier<'a>,
    key: Identifier<'a>,
) -> Fallible<'a, bool> {
    match key.for_import(cx)? {
        (key, _) if key.has_key_pairs() => Ok(false),
        (
            _,
            ImportParams::Hmac {
                length: Some(length),
                ..
            },
        ) if length != 256 => Ok(false),
        _ => algorithm.for_kem(cx).map(|_| true),
    }
}
