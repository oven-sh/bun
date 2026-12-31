//! The record of a `CryptoKey`. What makes a valid key is for WebCrypto to say.

use bun_core::RacyBytes;
use bun_webcrypto::{
    Algorithm, Attributes, Curve, Hash, Key, KeyType, RsaPrivate, Secret, Stored, Usages,
};

use super::format::{self, Reader, Text, Writer};
use super::{Failure, Result};
use crate::bindgen::{JsHeap, JsLocal};
use crate::js_string::TextEncoding;
use crate::webcore::CryptoKey;

const KEY_FORMAT_VERSION: u32 = 2;
/// The tag of a usage is the number of its bit.
const USAGES: u8 = Usages::all().bits().count_ones() as u8;

mod class {
    pub(super) const HMAC: u8 = 0;
    pub(super) const AES: u8 = 1;
    pub(super) const RSA: u8 = 2;
    pub(super) const EC: u8 = 3;
    pub(super) const RAW: u8 = 4;
    pub(super) const OKP: u8 = 5;
    pub(super) const AKP: u8 = 6;
    /// Before `length_bits:u32`.
    pub(super) const HMAC_WITH_LENGTH: u8 = 7;
}

const CURVE_X25519: u8 = 0;
const CURVE_ED25519: u8 = 1;
const RSA_PRIMES: u32 = 2;

fn algorithm_tag(algorithm: Algorithm) -> u8 {
    match algorithm {
        Algorithm::RsassaPkcs1 => 1,
        Algorithm::RsaPss => 2,
        Algorithm::RsaOaep => 3,
        Algorithm::Ecdsa => 4,
        Algorithm::Ecdh => 5,
        Algorithm::AesCtr => 6,
        Algorithm::AesCbc => 7,
        Algorithm::AesGcm => 9,
        Algorithm::AesCfb8 => 10,
        Algorithm::AesKw => 11,
        Algorithm::Hmac => 12,
        Algorithm::Hkdf => 20,
        Algorithm::Pbkdf2 => 21,
        Algorithm::Ed25519 => 22,
        Algorithm::X25519 => 23,
        Algorithm::ChaCha20Poly1305 => 27,
        Algorithm::MlDsa44 => 28,
        Algorithm::MlDsa65 => 29,
        Algorithm::MlDsa87 => 30,
        Algorithm::MlKem768 => 31,
        Algorithm::MlKem1024 => 32,
    }
}

fn hash_tag(hash: Hash) -> u8 {
    match hash {
        Hash::Sha1 => 14,
        Hash::Sha224 => 15,
        Hash::Sha256 => 16,
        Hash::Sha384 => 17,
        Hash::Sha512 => 18,
        Hash::Sha3_256 => 24,
        Hash::Sha3_384 => 25,
        Hash::Sha3_512 => 26,
    }
}

pub(super) fn write(writer: &mut Writer, attributes: Attributes, key: &Stored) {
    let (algorithm, usages) = (
        algorithm_tag(attributes.algorithm),
        attributes.usages.bits(),
    );
    let length_at = writer.len();
    writer.u32(0);
    writer.u32(format::VERSION);
    writer.u32(KEY_FORMAT_VERSION);
    writer.boolean(attributes.is_extractable);
    writer.u32(usages.count_ones());
    for usage in (0..USAGES).filter(|usage| usages >> usage & 1 != 0) {
        writer.u8(usage);
    }
    match key {
        Stored::Hmac(hash, bytes, bits) => {
            match *bits {
                None => writer.u8(class::HMAC),
                Some(bits) => writer.tagged_u32(class::HMAC_WITH_LENGTH, bits),
            }
            writer.counted(bytes);
            writer.u8(hash_tag(*hash));
        }
        Stored::Aes(bytes) => {
            writer.slice(&[class::AES, algorithm]);
            writer.counted(bytes);
        }
        Stored::Raw(bytes) => {
            writer.slice(&[class::RAW, algorithm]);
            writer.counted(bytes);
        }
        Stored::Ec(curve, kind, bytes) => {
            writer.slice(&[class::EC, algorithm]);
            writer.text(Text::new(curve.name().as_bytes(), TextEncoding::Latin1));
            writer.u8(*kind as u8);
            writer.counted(bytes);
        }
        Stored::Akp(kind, bytes) => {
            writer.slice(&[class::AKP, algorithm, *kind as u8]);
            writer.counted(bytes);
        }
        Stored::Okp(kind, bytes) => {
            if attributes.algorithm == Algorithm::X25519 {
                writer.slice(&[class::OKP, algorithm, CURVE_X25519, *kind as u8]);
            } else {
                writer.slice(&[class::OKP, algorithm, CURVE_ED25519]);
            }
            writer.counted(bytes);
        }
        Stored::Rsa {
            hash,
            n,
            e,
            private,
        } => {
            writer.slice(&[class::RSA, algorithm]);
            writer.boolean(true);
            writer.slice(&[hash_tag(*hash), private.is_some().into()]);
            writer.counted(n);
            writer.counted(e);
            if let Some(it) = private {
                writer.counted(&it.d);
                writer.u32(RSA_PRIMES);
                for number in [&it.p, &it.dp, &it.q, &it.dq, &it.qi] {
                    writer.counted(number);
                }
            }
        }
    }
    if !writer.has_failed {
        writer.patch_u32(length_at, (writer.len() - length_at - 4) as u32);
    }
}

fn tagged<T: Copy>(input: &mut Reader<'_>, all: &[T], tag_of: fn(T) -> u8) -> Result<T> {
    let tag = input.u8()?;
    (all.iter().copied().find(|&it| tag_of(it) == tag)).ok_or(Failure::Invalid)
}

fn key_type(input: &mut Reader<'_>) -> Result<KeyType> {
    tagged(input, &[KeyType::Public, KeyType::Private], |it| it as u8)
}

fn bytes(input: &mut Reader<'_>) -> Result<Secret> {
    Ok(input.counted()?.try_to_vec()?.into())
}

fn read_rsa(input: &mut Reader<'_>) -> Result<Stored> {
    // Only an RSAES-PKCS1-v1_5 key has no hash, and nothing can create one.
    if input.u32()? == 0 {
        return Err(Failure::Invalid);
    }
    let (hash, kind) = (tagged(input, Hash::ALL, hash_tag)?, key_type(input)?);
    let (n, e, mut private) = (bytes(input)?, bytes(input)?, None);
    if kind == KeyType::Private {
        let d = bytes(input)?;
        if input.u32()? != RSA_PRIMES {
            return Err(Failure::Invalid);
        }
        let (p, dp) = (bytes(input)?, bytes(input)?);
        let (q, dq, qi) = (bytes(input)?, bytes(input)?, bytes(input)?);
        private = Some(Box::new(RsaPrivate {
            d,
            p,
            q,
            dp,
            dq,
            qi,
        }));
    }
    Ok(Stored::Rsa {
        hash,
        n,
        e,
        private,
    })
}

pub(super) fn read<'a>(heap: &JsHeap<'a>, record: RacyBytes<'_>) -> Result<JsLocal<'a>> {
    let input = &mut Reader { rest: record };
    input.u32()?;
    if input.u32()? > KEY_FORMAT_VERSION {
        return Err(Failure::Invalid);
    }
    let is_extractable = input.u32()? != 0;
    let mut usages = Usages::empty();
    for usage in input.counted()?.chunks::<u8>() {
        if usage >= USAGES {
            return Err(Failure::Invalid);
        }
        usages |= Usages::from_bits_retain(1 << usage);
    }
    let class = input.u8()?;
    let algorithm = match class {
        class::HMAC | class::HMAC_WITH_LENGTH => Algorithm::Hmac,
        _ => tagged(input, Algorithm::ALL, algorithm_tag)?,
    };
    let stored = match class {
        class::HMAC | class::HMAC_WITH_LENGTH => {
            let bits = if class == class::HMAC {
                0
            } else {
                input.u32()?
            };
            let bytes = bytes(input)?;
            let hash = tagged(input, Hash::ALL, hash_tag)?;
            Stored::Hmac(hash, bytes, Some(bits).filter(|&it| it != 0))
        }
        class::AES => Stored::Aes(bytes(input)?),
        class::RAW => Stored::Raw(bytes(input)?),
        class::AKP => Stored::Akp(key_type(input)?, bytes(input)?),
        class::RSA => read_rsa(input)?,
        class::EC => {
            let name = heap.copy_text(input.inline_text()?)?;
            let curve =
                (Curve::ALL.into_iter()).find(|it| name.eq_ascii(heap, it.name().as_bytes()));
            Stored::Ec(
                curve.ok_or(Failure::Invalid)?,
                key_type(input)?,
                bytes(input)?,
            )
        }
        class::OKP => {
            let kind = match (input.u8()?, algorithm) {
                (CURVE_X25519, Algorithm::X25519) => key_type(input)?,
                // Only its usages say which half of the pair it is.
                (CURVE_ED25519, Algorithm::Ed25519) if usages.contains(Usages::SIGN) => {
                    KeyType::Private
                }
                (CURVE_ED25519, Algorithm::Ed25519) => KeyType::Public,
                _ => return Err(Failure::Invalid),
            };
            Stored::Okp(kind, bytes(input)?)
        }
        _ => return Err(Failure::Invalid),
    };
    let attributes = Attributes {
        algorithm,
        is_extractable,
        usages,
    };
    let key = Key::from_stored(attributes, stored).ok_or(Failure::Invalid)?;
    Ok(CryptoKey::create(heap, key))
}
