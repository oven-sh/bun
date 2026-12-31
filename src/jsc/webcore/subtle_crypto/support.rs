//! <https://wicg.github.io/webcrypto-modern-algos/#SubtleCrypto-method-supports>, as Node.js has it: the
//! conversion of an argument throws, and what fails after that is `false`.

use bun_webcrypto::ImportParams;

use super::convert::{Convert as _, Extent, Place};
use super::normalize::{DigestParams, Identifier, MAX_NAME_LEN};
use super::settle::{Fallible, ignore};
use crate::bindgen::{JsLocal, JsScope, Result};

/// The third argument.
#[derive(Clone, Copy)]
enum Overload<'a> {
    Length(Option<u32>),
    Algorithm(Identifier<'a>),
}

#[inline(never)]
pub(crate) fn supports<'a>(
    cx: &mut JsScope<'a>,
    operation: JsLocal<'a>,
    algorithm: Option<JsLocal<'a>>,
    third: JsLocal<'a>,
) -> Result<'a, bool> {
    bun_removable_features::removable_definition!(WebCrypto, supports);
    let algorithm = algorithm.ok_or_else(|| cx.heap.not_enough_arguments())?;
    let operation = operation.to_js().to_bun_string(cx.global())?;
    let operation = operation.trunc(MAX_NAME_LEN).to_utf8();
    let algorithm = Identifier::new(cx, algorithm)?;
    // https://webidl.spec.whatwg.org/#dfn-overload-resolution-algorithm
    let third = if third.is_undefined_or_null() {
        Overload::Length(None)
    } else if third.to_js().is_number() {
        let place = Place::Argument {
            method: "supports",
            position: 3,
        };
        Overload::Length(Some(u32::convert(cx, third, place)?))
    } else if let Some(object) = third.downcast() {
        Overload::Algorithm(Identifier::Object(object))
    } else {
        Overload::Algorithm(Identifier::new(cx, third)?)
    };
    let answer = answer(cx, &operation, algorithm, third);
    Ok(ignore(cx, answer)? == Some(true))
}

fn answer<'a>(
    cx: &mut JsScope<'a>,
    operation: &[u8],
    algorithm: Identifier<'a>,
    third: Overload<'a>,
) -> Fallible<'a, bool> {
    use Overload::{Algorithm, Length};
    Ok(match (operation, third) {
        (b"encrypt" | b"decrypt", _) => enciphers(cx, algorithm)?,
        (b"sign" | b"verify", _) => algorithm
            .for_signature(cx, Extent::Prefix)?
            .1
            .check()
            .is_ok(),
        (b"digest", _) => match algorithm.for_digest(cx, Extent::Prefix)? {
            DigestParams::Hash(_) => true,
            DigestParams::Xof(xof) => xof.check().is_ok(),
        },
        (b"generateKey", _) => algorithm.for_generation(cx)?.1.check().is_ok(),
        (b"importKey", _) => imports(cx, algorithm)?,
        (b"exportKey", _) => algorithm.for_export(cx).map(|_| true)?,
        (b"getPublicKey", _) => algorithm.for_export(cx)?.has_key_pairs(),
        (b"deriveBits", Length(bits)) => derives_bits(cx, algorithm, bits)?,
        (b"deriveBits", Algorithm(_)) => derives_bits(cx, algorithm, None)?,
        (b"deriveKey", Algorithm(key)) => {
            imports(cx, key)? && {
                let bits = key.for_key_length(cx)?.bits()?;
                derives_bits(cx, algorithm, bits)?
            }
        }
        (b"wrapKey", Algorithm(key)) => {
            key.for_export(cx)?;
            wraps(cx, algorithm)?
        }
        (b"unwrapKey", Algorithm(key)) => imports(cx, key)? && wraps(cx, algorithm)?,
        (b"wrapKey" | b"unwrapKey", Length(_)) => wraps(cx, algorithm)?,
        (b"encapsulateKey" | b"decapsulateKey", Algorithm(key)) => {
            algorithm.for_kem(cx)?;
            takes_shared_key(cx, key)? && algorithm.for_kem(cx).map(|_| true)?
        }
        (b"encapsulateBits" | b"decapsulateBits" | b"encapsulateKey" | b"decapsulateKey", _) => {
            algorithm.for_kem(cx).map(|_| true)?
        }
        _ => false,
    })
}

fn enciphers<'a>(cx: &mut JsScope<'a>, algorithm: Identifier<'a>) -> Fallible<'a, bool> {
    let (algorithm, params) = algorithm.for_cipher(cx, Extent::Prefix)?;
    Ok(params.check(algorithm).is_ok())
}

fn imports<'a>(cx: &mut JsScope<'a>, algorithm: Identifier<'a>) -> Fallible<'a, bool> {
    Ok(algorithm.for_import(cx)?.1.check().is_ok())
}

fn derives_bits<'a>(
    cx: &mut JsScope<'a>,
    algorithm: Identifier<'a>,
    bits: Option<u32>,
) -> Fallible<'a, bool> {
    let (algorithm, params) = algorithm.for_derivation(cx, Extent::Prefix)?;
    Ok(params.supports_length(algorithm, bits))
}

fn wraps<'a>(cx: &mut JsScope<'a>, algorithm: Identifier<'a>) -> Fallible<'a, bool> {
    let is_key_wrap = algorithm.is_key_wrap(cx);
    Ok(ignore(cx, is_key_wrap)? == Some(true) || enciphers(cx, algorithm)?)
}

/// That of ML-KEM has 32 bytes.
fn takes_shared_key<'a>(cx: &mut JsScope<'a>, key: Identifier<'a>) -> Fallible<'a, bool> {
    Ok(match key.for_import(cx)? {
        (_, ImportParams::Hmac { length, .. }) => length.is_none_or(|it| it.div_ceil(8) == 32),
        (algorithm, _) => !algorithm.has_key_pairs(),
    })
}
