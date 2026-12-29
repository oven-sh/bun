//! The keys of AES, ChaCha20-Poly1305, HMAC, HKDF and PBKDF2.

use crate::ErrorKind::{Data, NotSupported, Operation, Syntax, Type};
use crate::error::{OrFail as _, invalid_key_data};
use crate::jwk::{self, Member as _};
use crate::key::Material;
use crate::{
    Algorithm, Attributes, Exported, ExportedJwk, Format, Hash, ImportedJwk, Key, KeyData, KeyType,
    Result, Secret,
};

pub(crate) const CHACHA_KEY_LEN: usize = 32;
const CHACHA_ALG: &str = "C20P";

pub(crate) fn is_aes_length(bits: usize) -> bool {
    matches!(bits, 128 | 192 | 256)
}

fn aes_alg(algorithm: Algorithm, key: &[u8]) -> Option<&'static str> {
    let [aes_128, aes_192, aes_256] = match algorithm {
        Algorithm::AesCbc => ["A128CBC", "A192CBC", "A256CBC"],
        Algorithm::AesCfb8 => ["A128CFB8", "A192CFB8", "A256CFB8"],
        Algorithm::AesCtr => ["A128CTR", "A192CTR", "A256CTR"],
        Algorithm::AesGcm => ["A128GCM", "A192GCM", "A256GCM"],
        Algorithm::AesKw => ["A128KW", "A192KW", "A256KW"],
        _ => return None,
    };
    match key.len() {
        16 => Some(aes_128),
        24 => Some(aes_192),
        32 => Some(aes_256),
        _ => None,
    }
}

/// Of the "get key length" operation.
#[derive(Clone, Copy)]
pub enum LengthParams {
    Aes { length: u16 },
    Hmac { hash: Hash, length: Option<u32> },
    ChaCha,
    Kdf,
}

impl LengthParams {
    /// `None` is as many as there are.
    pub fn bits(self) -> Result<Option<u32>> {
        const MESSAGE: &str = "Cannot get key length from derivedKeyType";
        Ok(Some(match self {
            Self::Aes { length } if is_aes_length(length.into()) => length.into(),
            Self::Aes { .. } => return Err(Operation.with(MESSAGE)),
            Self::Hmac {
                length: Some(0), ..
            } => return Err(Type.with(MESSAGE)),
            Self::Hmac { hash, length } => length.unwrap_or_else(|| hash.block_bits()),
            Self::ChaCha => 8 * CHACHA_KEY_LEN as u32,
            Self::Kdf => return Ok(None),
        }))
    }
}

pub(crate) fn generate_aes(bits: u16) -> Result<Material> {
    Operation.unless(is_aes_length(bits.into()), "")?;
    Secret::try_random(usize::from(bits / 8))
        .map(Material::Bytes)
        .or_fail()
}

pub(crate) fn generate_chacha() -> Result<Material> {
    Secret::try_random(CHACHA_KEY_LEN)
        .map(Material::Bytes)
        .or_fail()
}

pub(crate) fn generate_hmac(hash: Hash, bits: Option<u32>) -> Result<Material> {
    let bits = bits.unwrap_or_else(|| hash.block_bits());
    Operation.unless(bits != 0 && bits.is_multiple_of(8), "")?;
    Ok(Material::Hmac(
        hash,
        Secret::try_random(bits as usize / 8).or_fail()?,
    ))
}

pub(crate) fn import_aes(attributes: Attributes, data: KeyData<'_>) -> Result<Key> {
    attributes.check_usages_to_import(KeyType::Secret)?;
    let from_jwk = |jwk: &ImportedJwk| {
        jwk.check("oct", &[], attributes).ok()?;
        (jwk.k.decode()).filter(|it| jwk.check_alg(aes_alg(attributes.algorithm, it)).is_ok())
    };
    let bytes = match data {
        KeyData::Bytes(Format::Raw | Format::RawSecret, bytes) => {
            Secret::try_copy(bytes).or_fail()?
        }
        KeyData::Jwk(jwk) => from_jwk(jwk).ok_or(Data)?,
        KeyData::Bytes(..) => return Err(NotSupported.into()),
    };
    Data.unless(is_aes_length(bytes.len() * 8), "")?;
    Ok(attributes.key(KeyType::Secret, Material::Bytes(bytes)))
}

pub(crate) fn import_chacha(attributes: Attributes, data: KeyData<'_>) -> Result<Key> {
    attributes.check_usages_to_import(KeyType::Secret)?;
    let bytes = match data {
        KeyData::Bytes(Format::RawSecret, bytes) => Secret::try_copy(bytes).or_fail()?,
        KeyData::Jwk(jwk) => {
            jwk.check("oct", &[&jwk.k], attributes)?;
            jwk.check_alg(Some(CHACHA_ALG))?;
            jwk.k.decode().ok_or_else(invalid_key_data)?
        }
        KeyData::Bytes(..) => return Err(NotSupported.into()),
    };
    Data.unless(bytes.len() == CHACHA_KEY_LEN, "Invalid key length")?;
    Ok(attributes.key(KeyType::Secret, Material::Bytes(bytes)))
}

pub(crate) fn import_hmac(
    attributes: Attributes,
    hash: Hash,
    bits: Option<u32>,
    data: KeyData<'_>,
) -> Result<Key> {
    attributes.check_usages_to_import(KeyType::Secret)?;
    Data.unless(bits != Some(0), "HmacImportParams.length cannot be 0")?;
    NotSupported.unless(
        bits.is_none_or(|it| it.is_multiple_of(8)),
        "Unsupported HmacImportParams.length",
    )?;
    let bytes = match data {
        KeyData::Bytes(Format::Raw | Format::RawSecret, bytes) => {
            Some(Secret::try_copy(bytes).or_fail()?)
        }
        KeyData::Jwk(jwk) => {
            jwk.check("oct", &[&jwk.k], attributes)?;
            jwk.check_alg(jwk::alg_with_hash(Algorithm::Hmac, hash))?;
            jwk.k.decode()
        }
        KeyData::Bytes(..) => return Err(NotSupported.into()),
    };
    // Node.js makes no bytes of what is not base64url.
    let Some(bytes) = bytes.filter(|it| !it.is_empty()) else {
        return Err(Data.with("Zero-length key is not supported"));
    };
    Data.unless(
        bits.is_none_or(|it| it as usize == bytes.len() * 8),
        "Invalid key length",
    )?;
    Ok(attributes.key(KeyType::Secret, Material::Hmac(hash, bytes)))
}

pub(crate) fn import_kdf(attributes: Attributes, data: KeyData<'_>) -> Result<Key> {
    let KeyData::Bytes(Format::Raw | Format::RawSecret, bytes) = data else {
        return Err(NotSupported.into());
    };
    attributes.check_usages_to_import(KeyType::Secret)?;
    if attributes.is_extractable {
        let name = attributes.algorithm.name();
        return Err(Syntax.with(format!("{name} keys are not extractable")));
    }
    let bytes = Secret::try_copy(bytes).or_fail()?;
    Ok(attributes.key(KeyType::Secret, Material::Bytes(bytes)))
}

pub(crate) fn export(key: &Key, bytes: &[u8], format: Format) -> Result<Exported> {
    let algorithm = key.attributes.algorithm;
    let is_chacha = algorithm == Algorithm::ChaCha20Poly1305;
    let copy = || Secret::try_copy(bytes).or_fail();
    match format {
        Format::RawSecret => copy().map(Exported::Bytes),
        Format::Raw if !is_chacha => copy().map(Exported::Bytes),
        Format::Jwk => {
            Operation.unless(jwk::is_encodable(bytes), "")?;
            let mut jwk = ExportedJwk::new("oct", key.attributes);
            jwk.k = Some(copy()?);
            jwk.alg = match key.hash() {
                Some(hash) => jwk::alg_with_hash(algorithm, hash),
                None if is_chacha => Some(CHACHA_ALG),
                None => aes_alg(algorithm, bytes),
            };
            Ok(Exported::Jwk(jwk))
        }
        _ => Err(NotSupported.into()),
    }
}
