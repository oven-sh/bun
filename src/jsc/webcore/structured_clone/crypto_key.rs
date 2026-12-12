//! The record of a `CryptoKey`. What makes a valid key is for WebCrypto to say.

use bun_core::RacyBytes;

use super::format::{self, Reader, Text, Writer};
use super::{Failure, Result};
use crate::bindgen::{JsHeap, JsLocal};
use crate::crypto_key::{Algorithm, CryptoKeyProperties, JSCryptoKey, KeyClass, KeyParts};
use crate::js_string::TextEncoding;

const KEY_FORMAT_VERSION: u32 = 2;
/// The tag of a usage is the number of its bit.
const USAGES: u8 = 12;

/// By tag.
const CLASSES: [KeyClass; 7] = [
    KeyClass::Hmac,
    KeyClass::Aes,
    KeyClass::Rsa,
    KeyClass::Ec,
    KeyClass::Raw,
    KeyClass::Okp,
    KeyClass::Akp,
];

/// In the place of the tag of a class, before `length_bits:u32`.
const HMAC_WITH_LENGTH: u8 = 7;

/// By tag.
const ALGORITHMS: [Algorithm; 33] = [
    Algorithm::RsaesPkcs1V15,
    Algorithm::RsassaPkcs1V15,
    Algorithm::RsaPss,
    Algorithm::RsaOaep,
    Algorithm::Ecdsa,
    Algorithm::Ecdh,
    Algorithm::AesCtr,
    Algorithm::AesCbc,
    Algorithm::None,
    Algorithm::AesGcm,
    Algorithm::AesCfb,
    Algorithm::AesKw,
    Algorithm::Hmac,
    Algorithm::None,
    Algorithm::Sha1,
    Algorithm::Sha224,
    Algorithm::Sha256,
    Algorithm::Sha384,
    Algorithm::Sha512,
    Algorithm::None,
    Algorithm::Hkdf,
    Algorithm::Pbkdf2,
    Algorithm::Ed25519,
    Algorithm::X25519,
    Algorithm::Sha3_256,
    Algorithm::Sha3_384,
    Algorithm::Sha3_512,
    Algorithm::ChaCha20Poly1305,
    Algorithm::MlDsa44,
    Algorithm::MlDsa65,
    Algorithm::MlDsa87,
    Algorithm::MlKem768,
    Algorithm::MlKem1024,
];

const CURVE_X25519: u8 = 0;
const CURVE_ED25519: u8 = 1;

fn tag_in<T: PartialEq>(by_tag: &[T], item: &T) -> u8 {
    by_tag.iter().position(|it| it == item).unwrap() as u8
}

pub(super) fn write(writer: &mut Writer, key: &CryptoKeyProperties, parts: &KeyParts) {
    let algorithm = tag_in(&ALGORITHMS, &key.algorithm);
    let length_at = writer.len();
    writer.u32(0);
    writer.u32(format::VERSION);
    writer.u32(KEY_FORMAT_VERSION);
    writer.boolean(key.is_extractable);
    writer.u32(key.usages.count_ones());
    for usage in (0..USAGES).filter(|usage| key.usages >> usage & 1 != 0) {
        writer.u8(usage);
    }
    match key.length_bits {
        0 => writer.u8(tag_in(&CLASSES, &key.class)),
        length_bits => writer.tagged_u32(HMAC_WITH_LENGTH, length_bits),
    }
    match key.class {
        KeyClass::Hmac => {
            writer.counted(parts.at(0));
            writer.u8(tag_in(&ALGORITHMS, &key.hash));
        }
        KeyClass::Aes | KeyClass::Raw => {
            writer.u8(algorithm);
            writer.counted(parts.at(0));
        }
        KeyClass::Ec => {
            writer.u8(algorithm);
            writer.text(Text::new(parts.at(0), TextEncoding::Latin1));
            writer.u8(key.is_private.into());
            writer.counted(parts.at(1));
        }
        KeyClass::Akp => {
            writer.slice(&[algorithm, key.is_private.into()]);
            writer.counted(parts.at(0));
        }
        KeyClass::Okp => {
            // Only the length of an Ed25519 key says which half of the pair it is.
            if key.algorithm == Algorithm::X25519 {
                writer.slice(&[algorithm, CURVE_X25519, key.is_private.into()]);
            } else {
                writer.slice(&[algorithm, CURVE_ED25519]);
            }
            writer.counted(parts.at(0));
        }
        KeyClass::Rsa => {
            writer.u8(algorithm);
            writer.boolean(key.hash != Algorithm::None);
            if key.hash != Algorithm::None {
                writer.u8(tag_in(&ALGORITHMS, &key.hash));
            }
            writer.u8(key.is_private.into());
            let primes = parts.count().min(3)..parts.count();
            (0..primes.start).for_each(|part| writer.counted(parts.at(part)));
            if key.is_private {
                // Three numbers each, but two for the first.
                writer.u32(primes.len().div_ceil(3) as u32);
                primes.for_each(|part| writer.counted(parts.at(part)));
            }
        }
    }
    if !writer.has_failed {
        writer.patch_u32(length_at, (writer.len() - length_at - 4) as u32);
    }
}

fn algorithm(input: &mut Reader<'_>) -> Result<Algorithm> {
    match ALGORITHMS.get(usize::from(input.u8()?)) {
        None | Some(Algorithm::None) => Err(Failure::Invalid),
        Some(&algorithm) => Ok(algorithm),
    }
}

fn is_private(input: &mut Reader<'_>) -> Result<bool> {
    match input.u8()? {
        0 => Ok(false),
        1 => Ok(true),
        _ => Err(Failure::Invalid),
    }
}

pub(super) fn read<'a>(
    heap: &JsHeap<'a>,
    record: RacyBytes<'_>,
) -> Result<JsLocal<'a, JSCryptoKey>> {
    let input = &mut Reader { rest: record };
    input.u32()?;
    if input.u32()? > KEY_FORMAT_VERSION {
        return Err(Failure::Invalid);
    }
    let is_extractable = input.u32()? != 0;
    let mut usages = 0;
    for usage in input.counted()?.chunks::<u8>() {
        if usage >= USAGES {
            return Err(Failure::Invalid);
        }
        usages |= 1 << usage;
    }
    let (class, length_bits) = match input.u8()? {
        HMAC_WITH_LENGTH => (KeyClass::Hmac, input.u32()?),
        tag => (*CLASSES.get(usize::from(tag)).ok_or(Failure::Invalid)?, 0),
    };
    let mut key = CryptoKeyProperties {
        usages,
        class,
        algorithm: Algorithm::Hmac,
        hash: Algorithm::None,
        is_private: false,
        is_extractable,
        length_bits,
    };
    if key.class != KeyClass::Hmac {
        key.algorithm = algorithm(input)?;
    }
    let mut curve = None;
    match key.class {
        KeyClass::Hmac | KeyClass::Aes | KeyClass::Raw => {}
        KeyClass::Akp => key.is_private = is_private(input)?,
        KeyClass::Ec => {
            curve = Some(input.inline_text()?);
            key.is_private = is_private(input)?;
        }
        KeyClass::Okp => match (input.u8()?, key.algorithm) {
            (CURVE_X25519, Algorithm::X25519) => key.is_private = is_private(input)?,
            (CURVE_ED25519, Algorithm::Ed25519) => {}
            _ => return Err(Failure::Invalid),
        },
        KeyClass::Rsa => {
            // Only an RSAES-PKCS1-v1_5 key has no hash, and nothing can create one.
            if input.u32()? == 0 {
                return Err(Failure::Invalid);
            }
            key.hash = algorithm(input)?;
            key.is_private = is_private(input)?;
        }
    }
    let mut parts = vec![input.counted()?];
    match key.class {
        KeyClass::Hmac => key.hash = algorithm(input)?,
        KeyClass::Rsa => {
            parts.push(input.counted()?);
            if key.is_private {
                parts.push(input.counted()?);
                let numbers = match input.u32()? {
                    0 => 0,
                    1 => return Err(Failure::Invalid),
                    primes => u64::from(primes) * 3 - 1,
                };
                for _ in 0..numbers {
                    parts.push(input.counted()?);
                }
            }
        }
        _ => {}
    }
    let curve = curve.map(|it| heap.copy_text(it)).transpose()?;
    (heap.try_import_crypto_key(&key, curve, &parts)?).ok_or(Failure::Invalid)
}
