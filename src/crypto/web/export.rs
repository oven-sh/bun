//! `exportKey()`

use bun_boringssl_sys::{
    ClearErrorOnReturn, EVP_PKEY, OpensslBytes, OwnedEvpPkey, PointConversionForm,
};
use bun_core::SensitiveBytes;

use super::error::{PRIVATE_KEY_REQUIRED, PUBLIC_KEY_REQUIRED, ensure};
use super::jwk::export_jwk;
use super::{CryptoKey, Error, ErrorKind, KeyClass, KeyFormat, Result};
use crate::jwk::Members;
use crate::key::{self, Key};

pub enum ExportedKey<'k> {
    Bytes(SensitiveBytes),
    /// Alphabetical.
    Jwk(Members<'k>),
}

/// Includes the uncompressed public key.
pub fn export_pkcs8(key: &EVP_PKEY) -> Option<OpensslBytes> {
    let Some(ec) = key.ec_key() else {
        return key.to_pkcs8_der();
    };
    let mut copy = ec.try_clone()?;
    copy.reset_encoding();
    OwnedEvpPkey::from_ec_key(copy)?.to_pkcs8_der()
}

pub fn export_key(format: KeyFormat, key: &CryptoKey) -> Result<ExportedKey<'_>> {
    let (name, class) = (key.algorithm.name(), key.algorithm.key_class());
    if matches!(class, KeyClass::Kdf) {
        return Err(ErrorKind::NotSupportedError
            .with_message(format!("{name} key export is not supported")));
    }
    ensure(
        key.is_extractable,
        ErrorKind::InvalidAccessError,
        "key is not extractable",
    )?;
    // A zero-modulus RSA key imports from JWK, but cannot be exported. These three formats get their own error below.
    if !matches!(
        format,
        KeyFormat::RawPublic | KeyFormat::RawPrivate | KeyFormat::RawSeed
    ) && (key.key.as_asymmetric()).is_some_and(|it| it.rsa().is_some() && it.size() == 0)
    {
        return Err(Error::operation_failed());
    }
    let _clear = ClearErrorOnReturn::new();
    let copy = |bytes: &[u8]| SensitiveBytes::try_copy(bytes).ok();
    let bytes = match (format, class, &key.key) {
        (KeyFormat::Jwk, ..) => {
            return export_jwk(key)
                .map(ExportedKey::Jwk)
                .ok_or_else(Error::operation_failed);
        }
        (KeyFormat::RawSecret, _, Key::Secret(secret))
        | (KeyFormat::Raw, KeyClass::Aes | KeyClass::Hmac, Key::Secret(secret)) => copy(secret),
        (KeyFormat::Spki, _, Key::Public(_) | Key::Private(_)) => {
            (key.require_public(PUBLIC_KEY_REQUIRED)?.to_spki_der()).and_then(|it| copy(&it))
        }
        (KeyFormat::Pkcs8, _, Key::Public(_) | Key::Private(_)) => {
            export_pkcs8(key.require_private(PRIVATE_KEY_REQUIRED)?).and_then(|it| copy(&it))
        }
        (KeyFormat::Raw | KeyFormat::RawPublic, KeyClass::Ec | KeyClass::Okp(_), _)
        | (KeyFormat::RawPublic, KeyClass::Akp(_), _) => {
            let raw = key::export_raw_public(
                key.require_public(PUBLIC_KEY_REQUIRED)?,
                PointConversionForm::Uncompressed,
            );
            raw.ok().map(Into::into)
        }
        (KeyFormat::RawSeed, KeyClass::Akp(_), _) => {
            key.require_private(PRIVATE_KEY_REQUIRED)?.private_seed()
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
