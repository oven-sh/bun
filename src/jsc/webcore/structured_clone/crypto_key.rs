//! The records of a `CryptoKey` and of a `KeyObject`. What makes a valid key is for `bun_crypto` to say.

use bun_boringssl_sys::{BIGNUM, ClearErrorOnReturn, Container, PKey, PointForm, RsaPrivateParts};
use bun_core::{EncodedSlice, RacyBytes, SensitiveBytes};
use bun_crypto::key::{self, Key};
use bun_crypto::web::{self, Algorithm, Cloned, CryptoKey, Curve, Family, Hash, Usages};

use super::format::{self, Reader, Text, Writer, tag};
use super::{Failure, Result};
use crate::js_string::TextEncoding;

const KEY_FORMAT_VERSION: u32 = 2;

/// The tag of a usage is the number of its bit.
const USAGES: u8 = 12;

#[derive(Clone, Copy, PartialEq)]
#[repr(u8)]
enum Class {
    Hmac,
    Aes,
    Rsa,
    Ec,
    Raw,
    Okp,
    Akp,
}

impl Class {
    fn of(algorithm: Algorithm) -> Self {
        match algorithm.family() {
            Family::Hmac => Self::Hmac,
            Family::Aes => Self::Aes,
            Family::Rsa => Self::Rsa,
            Family::Ec => Self::Ec,
            Family::ChaCha20Poly1305 | Family::Derivation => Self::Raw,
            Family::OctetKeyPair(_) => Self::Okp,
            Family::PostQuantum(_) => Self::Akp,
        }
    }
}

const ALGORITHMS: [(u8, Algorithm); 21] = [
    (1, Algorithm::RsassaPkcs1V15),
    (2, Algorithm::RsaPss),
    (3, Algorithm::RsaOaep),
    (4, Algorithm::Ecdsa),
    (5, Algorithm::Ecdh),
    (6, Algorithm::AesCtr),
    (7, Algorithm::AesCbc),
    (9, Algorithm::AesGcm),
    (10, Algorithm::AesCfb),
    (11, Algorithm::AesKw),
    (12, Algorithm::Hmac),
    (20, Algorithm::Hkdf),
    (21, Algorithm::Pbkdf2),
    (22, Algorithm::Ed25519),
    (23, Algorithm::X25519),
    (27, Algorithm::ChaCha20Poly1305),
    (28, Algorithm::MlDsa44),
    (29, Algorithm::MlDsa65),
    (30, Algorithm::MlDsa87),
    (31, Algorithm::MlKem768),
    (32, Algorithm::MlKem1024),
];

const HASHES: [(u8, Hash); 8] = [
    (14, Hash::Sha1),
    (15, Hash::Sha224),
    (16, Hash::Sha256),
    (17, Hash::Sha384),
    (18, Hash::Sha512),
    (24, Hash::Sha3_256),
    (25, Hash::Sha3_384),
    (26, Hash::Sha3_512),
];

const CURVE_X25519: u8 = 0;
const CURVE_ED25519: u8 = 1;

fn tag_in<T: PartialEq>(tags: &[(u8, T)], item: &T) -> Option<u8> {
    tags.iter().find(|it| it.1 == *item).map(|it| it.0)
}

fn read_tag_in<T: Copy>(tags: &[(u8, T)], input: &mut Reader<'_>) -> Result<T> {
    let tag = input.u8()?;
    let found = tags.iter().find(|it| it.0 == tag);
    found.map(|it| it.1).ok_or(Failure::Invalid)
}

fn write_numbers(writer: &mut Writer, numbers: &[&BIGNUM]) -> Option<()> {
    for number in numbers {
        writer.counted(&number.to_be_bytes()?);
    }
    Some(())
}

fn write_material(writer: &mut Writer, key: &CryptoKey) -> Option<()> {
    let (algorithm, class) = (key.algorithm(), Class::of(key.algorithm()));
    let tag = tag_in(&ALGORITHMS, &algorithm)?;
    let hash = key.hash().and_then(|it| tag_in(&HASHES, &it));
    writer.u8(class as u8);
    let (pair, is_private) = match key.key() {
        Key::Public(pair) => (pair, false),
        Key::Private(pair) => (pair, true),
        Key::Secret(secret) if class == Class::Hmac => {
            writer.counted(secret);
            writer.u8(hash?);
            return Some(());
        }
        Key::Secret(secret) => {
            writer.u8(tag);
            writer.counted(secret);
            return Some(());
        }
    };
    writer.u8(tag);
    if let Some(rsa) = pair.rsa() {
        writer.boolean(true);
        writer.slice(&[hash?, is_private.into()]);
        write_numbers(writer, &[rsa.n(), rsa.e()])?;
        if is_private {
            let it = rsa.private_parts()?;
            write_numbers(writer, &[it.d])?;
            writer.u32(2);
            write_numbers(writer, &[it.p, it.dp, it.q, it.dq, it.qi])?;
        }
        return Some(());
    }
    if let Some(curve) = key.curve() {
        writer.text(Text::new(curve.name().as_bytes(), TextEncoding::Latin1));
    }
    match algorithm {
        Algorithm::X25519 => writer.slice(&[CURVE_X25519, is_private.into()]),
        Algorithm::Ed25519 => writer.u8(CURVE_ED25519),
        _ => writer.u8(is_private.into()),
    }
    match algorithm {
        _ if !is_private => {
            writer.counted(&key::raw_public(pair, PointForm::Uncompressed).ok()?);
        }
        Algorithm::X25519 => writer.counted(&pair.raw_private_key()?),
        Algorithm::Ed25519 => {
            let (private, public) = (pair.raw_private_key()?, pair.raw_public_key()?);
            writer.u32((private.len() + public.len()) as u32);
            writer.slice(&private);
            writer.slice(&public);
        }
        _ => writer.counted(&web::to_pkcs8(pair)?),
    }
    Some(())
}

pub(super) fn write(writer: &mut Writer, key: &CryptoKey) -> Result<()> {
    let _clear = ClearErrorOnReturn::enter();
    let usages = key.usages().bits();
    writer.holds_secret = true;
    writer.u8(tag::CRYPTO_KEY);
    let length_at = writer.len();
    writer.u32(0);
    writer.u32(format::VERSION);
    writer.u32(KEY_FORMAT_VERSION);
    writer.boolean(key.is_extractable());
    writer.u32(usages.count_ones());
    for usage in (0..USAGES).filter(|usage| usages >> usage & 1 != 0) {
        writer.u8(usage);
    }
    write_material(writer, key).ok_or(Failure::DataClone)?;
    if !writer.has_failed {
        writer.patch_u32(length_at, (writer.len() - length_at - 4) as u32);
    }
    Ok(())
}

fn is_private(input: &mut Reader<'_>) -> Result<bool> {
    match input.u8()? {
        0 => Ok(false),
        1 => Ok(true),
        _ => Err(Failure::Invalid),
    }
}

fn counted(input: &mut Reader<'_>) -> Result<SensitiveBytes> {
    Ok(SensitiveBytes::try_copy(input.counted()?)?)
}

fn curve(input: &mut Reader<'_>) -> Result<Curve> {
    let text = input.inline_text()?;
    let name: Vec<u16> = match text.encoding {
        TextEncoding::Latin1 => text.bytes.chunks::<u8>().take(6).map(u16::from).collect(),
        TextEncoding::Utf16 => text.bytes.chunks().take(6).collect(),
    };
    Curve::by_name(EncodedSlice::utf16(&name)).ok_or(Failure::Invalid)
}

pub(super) fn read(record: RacyBytes<'_>) -> Result<CryptoKey> {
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
    let tag_of_class = input.u8()?;
    let algorithm = match tag_of_class == Class::Hmac as u8 {
        true => Algorithm::Hmac,
        false => read_tag_in(&ALGORITHMS, input)?,
    };
    let class = Class::of(algorithm);
    if class as u8 != tag_of_class {
        return Err(Failure::Invalid);
    }
    let import = |hash, cloned: Cloned<'_>| {
        web::import_clone(algorithm, hash, is_extractable, usages, cloned).ok_or(Failure::Invalid)
    };
    match class {
        Class::Hmac => {
            let secret = counted(input)?;
            import(Some(read_tag_in(&HASHES, input)?), Cloned::Secret(&secret))
        }
        Class::Aes | Class::Raw => import(None, Cloned::Secret(&counted(input)?)),
        Class::Akp => match is_private(input)? {
            true => import(None, Cloned::Pkcs8(&counted(input)?)),
            false => import(None, Cloned::RawPublic(&counted(input)?)),
        },
        Class::Ec => match (curve(input)?, is_private(input)?) {
            (curve, true) => import(None, Cloned::EcPkcs8(curve, &counted(input)?)),
            (curve, false) => import(None, Cloned::EcPoint(curve, &counted(input)?)),
        },
        Class::Okp => {
            let is_private = match (input.u8()?, algorithm) {
                (CURVE_X25519, Algorithm::X25519) => is_private(input)?,
                (CURVE_ED25519, Algorithm::Ed25519) => usages.contains(Usages::SIGN),
                _ => return Err(Failure::Invalid),
            };
            match is_private {
                true => import(None, Cloned::RawPrivate(&counted(input)?)),
                false => import(None, Cloned::RawPublic(&counted(input)?)),
            }
        }
        Class::Rsa => {
            // Only an RSAES-PKCS1-v1_5 key has no hash, and nothing can create one.
            if input.u32()? == 0 {
                return Err(Failure::Invalid);
            }
            let hash = Some(read_tag_in(&HASHES, input)?);
            let is_private = is_private(input)?;
            let (n, e) = (&counted(input)?, &counted(input)?);
            if !is_private {
                let private = None;
                return import(hash, Cloned::Rsa { n, e, private });
            }
            let d = &counted(input)?;
            if input.u32()? != 2 {
                return Err(Failure::Invalid);
            }
            let (p, dp) = (&counted(input)?, &counted(input)?);
            let (q, dq, qi) = (&counted(input)?, &counted(input)?, &counted(input)?);
            let [d, p, q, dp, dq, qi] = [d, p, q, dp, dq, qi].map(|it| &it[..]);
            let private = Some(RsaPrivateParts {
                d,
                p,
                q,
                dp,
                dq,
                qi,
            });
            import(hash, Cloned::Rsa { n, e, private })
        }
    }
}

pub(super) fn write_key_object(writer: &mut Writer, key: &Key) -> Result<()> {
    let _clear = ClearErrorOnReturn::enter();
    writer.holds_secret = true;
    let (kind, pem) = match key {
        Key::Public(key) => (0, key.write_spki(Container::Pem)),
        Key::Private(key) => (1, key.write_pkcs8(Container::Pem, None)),
        Key::Secret(secret) => {
            writer.tagged_u8(tag::KEY_OBJECT, 2);
            writer.counted(secret);
            return Ok(());
        }
    };
    let pem = pem.ok_or(Failure::DataClone)?;
    writer.tagged_u8(tag::KEY_OBJECT, kind);
    writer.u64(pem.len() as u64);
    writer.slice(&pem);
    Ok(())
}

pub(super) fn read_key_object(input: &mut Reader<'_>) -> Result<Key> {
    let _clear = ClearErrorOnReturn::enter();
    let kind = input.u8()?;
    if kind == 2 {
        return counted(input).map(Key::secret);
    }
    let length = input.u64()?;
    let pem = input.take(length)?;
    let key = match kind {
        0 => PKey::read_spki_pem(pem).map(Key::Public),
        1 => PKey::read_private_key_pem(pem, None).map(Key::Private),
        _ => None,
    };
    key.ok_or(Failure::Invalid)
}
