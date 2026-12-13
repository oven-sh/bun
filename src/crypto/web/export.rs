//! `exportKey()`

use bun_boringssl_sys::{ClearErrorOnReturn, EVP_PKEY, OpensslBytes, OwnedEvpPkey, PointForm};
use bun_core::SensitiveBytes;

use super::error::{MUST_BE_PRIVATE, MUST_BE_PUBLIC, check};
use super::jwk::export_jwk;
use super::{CryptoKey, Error, ErrorKind, Family, KeyFormat, Result};
use crate::jwk::Members;
use crate::key::{self, Key};

pub enum ExportedKey<'k> {
    Bytes(SensitiveBytes),
    /// In the order of the alphabet.
    Jwk(Members<'k>),
}

/// With the public key, which is not compressed.
pub fn export_pkcs8(key: &EVP_PKEY) -> Option<OpensslBytes> {
    let Some(ec) = key.ec_key() else {
        return key.to_pkcs8_der();
    };
    let mut copy = ec.try_clone()?;
    copy.reset_encoding();
    OwnedEvpPkey::from_ec_key(copy)?.to_pkcs8_der()
}

pub fn export_key(format: KeyFormat, key: &CryptoKey) -> Result<ExportedKey<'_>> {
    let (name, family) = (key.algorithm.name(), key.algorithm.family());
    if matches!(family, Family::Kdf) {
        return Err(ErrorKind::NotSupportedError
            .with_message(format!("{name} key export is not supported")));
    }
    check(
        key.is_extractable,
        ErrorKind::InvalidAccessError,
        "key is not extractable",
    )?;
    // A JWK whose modulus is 0 can be imported. These three formats are refused below, for any RSA key.
    if !matches!(
        format,
        KeyFormat::RawPublic | KeyFormat::RawPrivate | KeyFormat::RawSeed
    ) && (key.key.as_asymmetric()).is_some_and(|it| it.rsa().is_some() && it.size() == 0)
    {
        return Err(Error::operation_failed());
    }
    let _clear = ClearErrorOnReturn::enter();
    let copy = |bytes: &[u8]| SensitiveBytes::try_copy(bytes).ok();
    let bytes = match (format, family, &key.key) {
        (KeyFormat::Jwk, ..) => {
            return export_jwk(key)
                .map(ExportedKey::Jwk)
                .ok_or_else(Error::operation_failed);
        }
        (KeyFormat::RawSecret, _, Key::Secret(secret))
        | (KeyFormat::Raw, Family::Aes | Family::Hmac, Key::Secret(secret)) => copy(secret),
        (KeyFormat::Spki, _, Key::Public(_) | Key::Private(_)) => {
            (key.require_public(MUST_BE_PUBLIC)?.to_spki_der()).and_then(|it| copy(&it))
        }
        (KeyFormat::Pkcs8, _, Key::Public(_) | Key::Private(_)) => {
            export_pkcs8(key.require_private(MUST_BE_PRIVATE)?).and_then(|it| copy(&it))
        }
        (KeyFormat::Raw | KeyFormat::RawPublic, Family::Ec | Family::Okp(_), _)
        | (KeyFormat::RawPublic, Family::Akp(_), _) => {
            let raw = key::export_raw_public(
                key.require_public(MUST_BE_PUBLIC)?,
                PointForm::Uncompressed,
            );
            raw.ok().map(Into::into)
        }
        (KeyFormat::RawSeed, Family::Akp(_), _) => {
            key.require_private(MUST_BE_PRIVATE)?.private_seed()
        }
        _ => {
            let (key_type, format) = (key.key_type().name(), format.name());
            return Err(ErrorKind::NotSupportedError.with_message(format!(
                "Unable to export {name} {key_type} key using {format} format"
            )));
        }
    };
    let failed = || Error::from_error_queue("Failed to encode key");
    bytes.map(ExportedKey::Bytes).ok_or_else(failed)
}
