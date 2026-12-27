//! The keys of AES, ChaCha20-Poly1305, HMAC, HKDF and PBKDF2.

use crate::ErrorKind::{Data, NotSupported, Operation};
use crate::error::{OrFail as _, invalid_key_data};
use crate::jwk::{self, Member as _};
use crate::key::Material;
use crate::{Algorithm, Exported, ExportedJwk, Format, Hash, Key, KeyData, Result, Secret};

pub(crate) const CHACHA_KEY_LEN: usize = 32;
const CHACHA_ALG: &str = "C20P";
const INVALID_LENGTH: &str = "Invalid key length";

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

/// Of the "get key length" operation, and of the generation of a secret key.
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
        Ok(Some(match self {
            Self::Aes { length } if is_aes_length(length.into()) => length.into(),
            Self::Aes { .. } => {
                return Err(Operation.with("AES key length must be 128, 192, or 256 bits"));
            }
            Self::Hmac {
                length: Some(0), ..
            } => return Err(Operation.with("HmacKeyGenParams.length cannot be 0")),
            Self::Hmac { hash, length } => length
                .or_else(|| hash.default_key_bits())
                .ok_or_else(|| NotSupported.with("Explicit algorithm length member is required"))?,
            Self::ChaCha => 8 * CHACHA_KEY_LEN as u32,
            Self::Kdf => return Ok(None),
        }))
    }
}

pub(crate) fn generate(params: LengthParams) -> Result<Material> {
    let bits = params.bits()?.or_fail()?;
    let bytes = Secret::try_random(bits.div_ceil(8) as usize).or_fail()?;
    match params {
        LengthParams::Hmac { hash, .. } => hmac(hash, bytes, Some(bits)),
        _ => Ok(Material::Bytes(bytes)),
    }
}

/// Of the first `bits` of `bytes`, which have to end in the last byte.
pub(crate) fn hmac(hash: Hash, mut bytes: Secret, bits: Option<u32>) -> Result<Material> {
    let len = bytes.len();
    let last = (bytes.last_mut()).ok_or_else(|| Data.with("Zero-length key is not supported"))?;
    Data.unless(
        bits.is_none_or(|it| it.div_ceil(8) as usize == len),
        INVALID_LENGTH,
    )?;
    let bits = bits.filter(|it| !it.is_multiple_of(8));
    if let Some(bits) = bits {
        *last &= 0xff << (8 - bits % 8);
    }
    Ok(Material::Hmac(hash, bytes, bits))
}

pub(crate) fn import_aes(algorithm: Algorithm, data: KeyData<'_>) -> Result<Material> {
    let (bytes, jwk) = match data {
        KeyData::Bytes(_, bytes) => (Some(bytes), None),
        KeyData::Jwk(jwk) => (jwk.k.decode(), Some(jwk)),
    };
    let bytes = bytes.filter(|it| is_aes_length(it.len() * 8));
    let bytes = bytes.ok_or_else(|| Data.with(INVALID_LENGTH))?;
    if let Some(jwk) = jwk {
        jwk.check_alg(aes_alg(algorithm, &bytes))?;
    }
    Ok(Material::Bytes(bytes))
}

pub(crate) fn import_chacha(data: KeyData<'_>) -> Result<Material> {
    let bytes = match data {
        KeyData::Bytes(_, bytes) => bytes,
        KeyData::Jwk(jwk) => {
            jwk.check_alg(Some(CHACHA_ALG))?;
            jwk.k.decode().ok_or_else(invalid_key_data)?
        }
    };
    Data.unless(bytes.len() == CHACHA_KEY_LEN, INVALID_LENGTH)?;
    Ok(Material::Bytes(bytes))
}

pub(crate) fn import_hmac(hash: Hash, bits: Option<u32>, data: KeyData<'_>) -> Result<Material> {
    let bytes = match data {
        KeyData::Bytes(_, bytes) => bytes,
        KeyData::Jwk(jwk) => {
            // SHA-3 has no `alg`, so any will do.
            if let Some(alg) = jwk::alg_with_hash(Algorithm::Hmac, hash) {
                jwk.check_alg(Some(alg))?;
            }
            // Node.js makes no bytes of what is not base64url.
            jwk.k.decode().unwrap_or_else(|| Vec::new().into())
        }
    };
    hmac(hash, bytes, bits)
}

pub(crate) fn export(key: &Key, bytes: &[u8], format: Format) -> Option<Exported> {
    let (algorithm, copy) = (key.attributes.algorithm, Secret::try_copy(bytes)?);
    if format != Format::Jwk {
        return Some(Exported::Bytes(copy));
    }
    let mut jwk = ExportedJwk::new("oct", key.attributes);
    jwk.k = Some(copy);
    jwk.alg = match key.hash() {
        Some(hash) => jwk::alg_with_hash(algorithm, hash),
        None if algorithm == Algorithm::ChaCha20Poly1305 => Some(CHACHA_ALG),
        None => aes_alg(algorithm, bytes),
    };
    Some(Exported::Jwk(jwk))
}
