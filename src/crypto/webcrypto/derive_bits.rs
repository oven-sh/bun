//! `deriveBits()` and `deriveKey()`

use bun_boringssl_sys::{ClearErrorOnReturn, X25519_SHARED_KEY_LEN, hkdf, pbkdf2_hmac_buf};
use bun_core::SensitiveBytes;

use super::error::{NAMED_CURVE_MISMATCH, ensure};
use super::{CryptoKey, Error, ErrorKind, NormalizedAlgorithm, Params, Result};
use crate::ec::NamedCurve;
use crate::key::KeyObjectData;

fn require_kdf_length(length: Option<u32>) -> Result<u32> {
    let length =
        length.ok_or_else(|| ErrorKind::OperationError.with_message("length cannot be null"))?;
    ensure(
        length % 8 == 0,
        ErrorKind::OperationError,
        "length must be a multiple of 8",
    )?;
    Ok(length)
}

fn check_kdf_derive_bits(params: &Params, length: Option<u32>) -> Result<()> {
    use ErrorKind::OperationError;
    match *params {
        Params::Hkdf { hash, .. } => ensure(
            require_kdf_length(length)? as usize / 8 <= crate::hkdf::max_output_length(hash.md()),
            OperationError,
            "length exceeds the maximum derived bit length",
        ),
        Params::Pbkdf2 { iterations, .. } => {
            let length = require_kdf_length(length)?;
            ensure(iterations != 0, OperationError, "iterations cannot be zero")?;
            ensure(
                length == 0 || i32::try_from(iterations).is_ok(),
                OperationError,
                "iterations exceeds the implementation limit",
            )
        }
        _ => Ok(()),
    }
}

/// `params` must be valid.
pub fn can_derive_bits(params: &Params, length: Option<u32>) -> bool {
    let Params::EcdhKeyDerive { public } = params else {
        return check_kdf_derive_bits(params, length).is_ok();
    };
    // https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/lib/internal/crypto/webcrypto.js#L1955-L1966
    let max_length = match public.named_curve() {
        None => X25519_SHARED_KEY_LEN as u32 * 8,
        Some(NamedCurve::P256) => 256,
        Some(NamedCurve::P384) => 384,
        Some(NamedCurve::P521) => 528,
    };
    length.is_none_or(|length| length <= max_length)
}

fn truncate_to_bit_length(mut secret: SensitiveBytes, bits: u32) -> Result<SensitiveBytes> {
    let len = bits.div_ceil(8) as usize;
    ensure(
        len <= secret.len(),
        ErrorKind::OperationError,
        "derived bit length is too small",
    )?;
    secret.truncate(len);
    if bits % 8 != 0
        && let Some(last) = secret.last_mut()
    {
        *last &= 0xff << (8 - bits % 8);
    }
    Ok(secret)
}

/// `new` does the cheap checks. The rest can run on another thread.
pub struct DeriveBitsOperation {
    base_key: KeyObjectData,
    params: Params,
    length: Option<u32>,
}

impl DeriveBitsOperation {
    /// After [`CryptoKey::check_as_base_key`].
    pub fn new(
        normalized: NormalizedAlgorithm,
        base_key: &CryptoKey,
        length: Option<u32>,
    ) -> Result<Self> {
        check_kdf_derive_bits(&normalized.params, length)?;
        normalized.validate()?;
        if let Params::EcdhKeyDerive { public } = &normalized.params {
            base_key.require_private("baseKey must be a private key")?;
            ensure(
                public.named_curve() == base_key.named_curve(),
                ErrorKind::InvalidAccessError,
                NAMED_CURVE_MISMATCH,
            )?;
        }
        Ok(Self {
            base_key: base_key.handle.clone(),
            params: normalized.params,
            length,
        })
    }

    pub fn run(&self) -> Result<SensitiveBytes> {
        let _clear = ClearErrorOnReturn::new();
        let derived = match (&self.base_key, &self.params, self.length) {
            (KeyObjectData::Private(private), Params::EcdhKeyDerive { public }, length) => {
                let secret = (public.handle.as_asymmetric()).and_then(|it| private.derive(it));
                match (secret, length) {
                    (Some(secret), Some(bits)) => Some(truncate_to_bit_length(secret, bits)?),
                    (secret, _) => secret,
                }
            }
            (KeyObjectData::Secret(key), Params::Hkdf { hash, info, salt }, Some(bits)) => {
                SensitiveBytes::try_new_with(bits as usize / 8, |out| {
                    hkdf(hash.md(), key, salt, info, out)
                })
            }
            (
                KeyObjectData::Secret(key),
                Params::Pbkdf2 {
                    hash,
                    iterations,
                    salt,
                },
                Some(bits),
            ) => SensitiveBytes::try_new_with(bits as usize / 8, |out| {
                pbkdf2_hmac_buf(key, salt, *iterations, hash.md(), out)
            }),
            _ => None,
        };
        derived.ok_or_else(Error::deriving_bits_failed)
    }
}
