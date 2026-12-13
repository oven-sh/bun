//! The records of `CryptoKey` and `KeyObject`. `bun_crypto` validates the keys.

use bun_boringssl_sys::{
    Asn1Format, BIGNUM, ClearErrorOnReturn, OwnedEvpPkey, PointConversionForm, RsaPrivateComponents,
};
use bun_core::{EncodedSlice, RacyBytes, SensitiveBytes};
use bun_crypto::ec::NamedCurve;
use bun_crypto::key::{self, Key};
use bun_crypto::web::{
    self, Algorithm, HashAlgorithm, KeyClass, KeyUsage, KeyUsages, SerializedKey,
};

use super::format::{self, Reader, Text, Writer, tag};
use super::{Failure, Result};
use crate::js_string::TextEncoding;

const KEY_FORMAT_VERSION: u32 = 2;

#[derive(Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
enum KeyClassTag {
    Hmac = 0,
    Aes = 1,
    Rsa = 2,
    Ec = 3,
    Raw = 4,
    Okp = 5,
    Akp = 6,
}

#[derive(Clone, Copy, PartialEq, Eq, strum::FromRepr)]
#[repr(u8)]
enum AsymmetricTypeTag {
    Public = 0,
    Private = 1,
}

#[derive(Clone, Copy, strum::FromRepr)]
#[repr(u8)]
enum KeyObjectTypeTag {
    Public = 0,
    Private = 1,
    Secret = 2,
}

impl KeyClassTag {
    fn from_algorithm(algorithm: Algorithm) -> Self {
        match algorithm.key_class() {
            KeyClass::Hmac => Self::Hmac,
            KeyClass::Aes => Self::Aes,
            KeyClass::Rsa => Self::Rsa,
            KeyClass::Ec => Self::Ec,
            KeyClass::ChaCha20Poly1305 | KeyClass::Kdf => Self::Raw,
            KeyClass::Okp(_) => Self::Okp,
            KeyClass::Akp(_) => Self::Akp,
        }
    }
}

const USAGES: [(u8, KeyUsage); 12] = [
    (0, KeyUsage::Encrypt),
    (1, KeyUsage::Decrypt),
    (2, KeyUsage::Sign),
    (3, KeyUsage::Verify),
    (4, KeyUsage::DeriveKey),
    (5, KeyUsage::DeriveBits),
    (6, KeyUsage::WrapKey),
    (7, KeyUsage::UnwrapKey),
    (8, KeyUsage::EncapsulateKey),
    (9, KeyUsage::EncapsulateBits),
    (10, KeyUsage::DecapsulateKey),
    (11, KeyUsage::DecapsulateBits),
];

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

const HASHES: [(u8, HashAlgorithm); 8] = [
    (14, HashAlgorithm::Sha1),
    (15, HashAlgorithm::Sha224),
    (16, HashAlgorithm::Sha256),
    (17, HashAlgorithm::Sha384),
    (18, HashAlgorithm::Sha512),
    (24, HashAlgorithm::Sha3_256),
    (25, HashAlgorithm::Sha3_384),
    (26, HashAlgorithm::Sha3_512),
];

const CURVE_X25519: u8 = 0;
const CURVE_ED25519: u8 = 1;

const RSA_PRIME_COUNT: u32 = 2;

fn to_tag<T: PartialEq>(tags: &[(u8, T)], item: &T) -> Option<u8> {
    tags.iter().find(|it| it.1 == *item).map(|it| it.0)
}

fn from_tag<T: Copy>(tags: &[(u8, T)], tag: u8) -> Result<T> {
    let found = tags.iter().find(|it| it.0 == tag);
    found.map(|it| it.1).ok_or(Failure::Invalid)
}

fn write_bignums(writer: &mut Writer, numbers: &[&BIGNUM]) -> Option<()> {
    for number in numbers {
        writer.counted(&number.to_be_bytes()?);
    }
    Some(())
}

fn write_key_data(writer: &mut Writer, key: &web::CryptoKey) -> Option<()> {
    let (algorithm, class) = (
        key.algorithm(),
        KeyClassTag::from_algorithm(key.algorithm()),
    );
    let algorithm_tag = to_tag(&ALGORITHMS, &algorithm)?;
    let hash_tag = key.hash().and_then(|it| to_tag(&HASHES, &it));
    writer.u8(class as u8);
    let (pkey, key_type) = match key.key() {
        Key::Public(pkey) => (pkey, AsymmetricTypeTag::Public),
        Key::Private(pkey) => (pkey, AsymmetricTypeTag::Private),
        Key::Secret(secret) if class == KeyClassTag::Hmac => {
            writer.counted(secret);
            writer.u8(hash_tag?);
            return Some(());
        }
        Key::Secret(secret) => {
            writer.u8(algorithm_tag);
            writer.counted(secret);
            return Some(());
        }
    };
    writer.u8(algorithm_tag);
    if let Some(rsa) = pkey.rsa() {
        // It has a hash.
        writer.boolean(true);
        writer.slice(&[hash_tag?, key_type as u8]);
        write_bignums(writer, &[rsa.n(), rsa.e()])?;
        if key_type == AsymmetricTypeTag::Private {
            let components = rsa.private_components()?;
            write_bignums(writer, &[components.d])?;
            writer.u32(RSA_PRIME_COUNT);
            write_bignums(
                writer,
                &[
                    components.p,
                    components.dp,
                    components.q,
                    components.dq,
                    components.qi,
                ],
            )?;
        }
        return Some(());
    }
    if let Some(curve) = key.named_curve() {
        writer.text(Text::new(curve.name().as_bytes(), TextEncoding::Latin1));
    }
    match algorithm {
        Algorithm::X25519 => writer.slice(&[CURVE_X25519, key_type as u8]),
        // No type byte: the reader infers it from the usages.
        Algorithm::Ed25519 => writer.u8(CURVE_ED25519),
        _ => writer.u8(key_type as u8),
    }
    match (key_type, algorithm) {
        (AsymmetricTypeTag::Public, _) => {
            writer.counted(&key::export_raw_public(pkey, PointConversionForm::Uncompressed).ok()?);
        }
        (_, Algorithm::X25519) => writer.counted(&pkey.raw_private_key()?),
        (_, Algorithm::Ed25519) => {
            let (private, public) = (pkey.raw_private_key()?, pkey.raw_public_key()?);
            writer.u32((private.len() + public.len()) as u32);
            writer.slice(&private);
            writer.slice(&public);
        }
        _ => writer.counted(&web::export_pkcs8(pkey)?),
    }
    Some(())
}

pub(super) fn write_crypto_key(writer: &mut Writer, key: &web::CryptoKey) -> Result<()> {
    let _clear = ClearErrorOnReturn::new();
    let usages = key.usages();
    writer.holds_secret = true;
    writer.u8(tag::CRYPTO_KEY);
    let length_offset = writer.len();
    writer.u32(0);
    writer.u32(format::VERSION);
    writer.u32(KEY_FORMAT_VERSION);
    writer.boolean(key.is_extractable());
    writer.u32(usages.len() as u32);
    for (tag, _) in USAGES.iter().filter(|it| usages.contains(it.1)) {
        writer.u8(*tag);
    }
    write_key_data(writer, key).ok_or(Failure::DataClone)?;
    if !writer.has_failed {
        writer.patch_u32(
            length_offset,
            (writer.len() - length_offset - size_of::<u32>()) as u32,
        );
    }
    Ok(())
}

fn read_key_type(input: &mut Reader<'_>) -> Result<AsymmetricTypeTag> {
    AsymmetricTypeTag::from_repr(input.u8()?).ok_or(Failure::Invalid)
}

fn read_counted(input: &mut Reader<'_>) -> Result<SensitiveBytes> {
    Ok(SensitiveBytes::try_copy(input.counted()?)?)
}

fn read_curve(input: &mut Reader<'_>) -> Result<NamedCurve> {
    const PREFIX_LENGTH: usize = "P-256".len() + 1;
    let text = input.inline_text()?;
    let name: Vec<u16> = match text.encoding {
        TextEncoding::Latin1 => (text.bytes.chunks::<u8>().take(PREFIX_LENGTH))
            .map(u16::from)
            .collect(),
        TextEncoding::Utf16 => text.bytes.chunks().take(PREFIX_LENGTH).collect(),
    };
    NamedCurve::from_name(EncodedSlice::utf16(&name)).ok_or(Failure::Invalid)
}

pub(super) fn read_crypto_key(record: RacyBytes<'_>) -> Result<web::CryptoKey> {
    use AsymmetricTypeTag::{Private, Public};
    let input = &mut Reader { rest: record };
    input.u32()?;
    if input.u32()? > KEY_FORMAT_VERSION {
        return Err(Failure::Invalid);
    }
    let is_extractable = input.u32()? != 0;
    let mut usages = KeyUsages::empty();
    for tag in input.counted()?.chunks::<u8>() {
        usages |= from_tag(&USAGES, tag)?;
    }
    let class_tag = input.u8()?;
    let algorithm = if class_tag == KeyClassTag::Hmac as u8 {
        Algorithm::Hmac
    } else {
        from_tag(&ALGORITHMS, input.u8()?)?
    };
    let class = KeyClassTag::from_algorithm(algorithm);
    if class as u8 != class_tag {
        return Err(Failure::Invalid);
    }
    let import = |hash, serialized: SerializedKey<'_>| {
        web::import_serialized_key(algorithm, hash, is_extractable, usages, serialized)
            .ok_or(Failure::Invalid)
    };
    match class {
        KeyClassTag::Hmac => {
            let secret = read_counted(input)?;
            import(
                Some(from_tag(&HASHES, input.u8()?)?),
                SerializedKey::Secret(&secret),
            )
        }
        KeyClassTag::Aes | KeyClassTag::Raw => {
            import(None, SerializedKey::Secret(&read_counted(input)?))
        }
        KeyClassTag::Akp => match read_key_type(input)? {
            Private => import(None, SerializedKey::Pkcs8(&read_counted(input)?)),
            Public => import(None, SerializedKey::RawPublic(&read_counted(input)?)),
        },
        KeyClassTag::Ec => match (read_curve(input)?, read_key_type(input)?) {
            (curve, Private) => import(None, SerializedKey::EcPkcs8(curve, &read_counted(input)?)),
            (curve, Public) => import(None, SerializedKey::EcPoint(curve, &read_counted(input)?)),
        },
        KeyClassTag::Okp => {
            let key_type = match (input.u8()?, algorithm) {
                (CURVE_X25519, Algorithm::X25519) => read_key_type(input)?,
                // A private key always has this usage, and a public key never.
                (CURVE_ED25519, Algorithm::Ed25519) if usages.contains(KeyUsage::Sign) => Private,
                (CURVE_ED25519, Algorithm::Ed25519) => Public,
                _ => return Err(Failure::Invalid),
            };
            match key_type {
                Private => import(None, SerializedKey::RawPrivate(&read_counted(input)?)),
                Public => import(None, SerializedKey::RawPublic(&read_counted(input)?)),
            }
        }
        KeyClassTag::Rsa => {
            // Only an RSAES-PKCS1-v1_5 key has no hash, and nothing can create one.
            if input.u32()? == 0 {
                return Err(Failure::Invalid);
            }
            let hash = Some(from_tag(&HASHES, input.u8()?)?);
            let key_type = read_key_type(input)?;
            let (n, e) = (&read_counted(input)?, &read_counted(input)?);
            if key_type == Public {
                let private = None;
                return import(hash, SerializedKey::Rsa { n, e, private });
            }
            let d = &read_counted(input)?;
            if input.u32()? != RSA_PRIME_COUNT {
                return Err(Failure::Invalid);
            }
            let (p, dp) = (&read_counted(input)?, &read_counted(input)?);
            let (q, dq, qi) = (
                &read_counted(input)?,
                &read_counted(input)?,
                &read_counted(input)?,
            );
            let [d, p, q, dp, dq, qi] = [d, p, q, dp, dq, qi].map(|it| &it[..]);
            let private = Some(RsaPrivateComponents {
                d,
                p,
                q,
                dp,
                dq,
                qi,
            });
            import(hash, SerializedKey::Rsa { n, e, private })
        }
    }
}

pub(super) fn write_key_object(writer: &mut Writer, key: &Key) -> Result<()> {
    let _clear = ClearErrorOnReturn::new();
    writer.holds_secret = true;
    let (key_type, pem) = match key {
        Key::Public(key) => (KeyObjectTypeTag::Public, key.to_spki(Asn1Format::Pem)),
        Key::Private(key) => (
            KeyObjectTypeTag::Private,
            key.to_pkcs8(Asn1Format::Pem, None),
        ),
        Key::Secret(secret) => {
            writer.tagged_u8(tag::KEY_OBJECT, KeyObjectTypeTag::Secret as u8);
            writer.counted(secret);
            return Ok(());
        }
    };
    let pem = pem.ok_or(Failure::DataClone)?;
    writer.tagged_u8(tag::KEY_OBJECT, key_type as u8);
    writer.u64(pem.len() as u64);
    writer.slice(&pem);
    Ok(())
}

pub(super) fn read_key_object(input: &mut Reader<'_>) -> Result<Key> {
    let _clear = ClearErrorOnReturn::new();
    let key_type = KeyObjectTypeTag::from_repr(input.u8()?).ok_or(Failure::Invalid)?;
    let mut read_pem = || input.u64().and_then(|length| input.take(length));
    let key = match key_type {
        KeyObjectTypeTag::Public => OwnedEvpPkey::from_spki_pem(read_pem()?).map(Key::Public),
        KeyObjectTypeTag::Private => {
            OwnedEvpPkey::from_private_key_pem(read_pem()?, None).map(Key::Private)
        }
        KeyObjectTypeTag::Secret => return read_counted(input).map(Key::new_secret),
    };
    key.ok_or(Failure::Invalid)
}
