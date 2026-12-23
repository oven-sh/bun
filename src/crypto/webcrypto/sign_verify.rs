//! `sign()` and `verify()`

use bun_boringssl_sys::{ClearErrorOnReturn, DigestBytes, RSA_PKCS1_PSS_PADDING, constant_time_eq};

use super::error::{PRIVATE_KEY_REQUIRED, PUBLIC_KEY_REQUIRED};
use super::{CryptoKey, Error, HashAlgorithm, KeyUsage, NormalizedAlgorithm, Params, Result};
use crate::key::{KeyObjectData, KeyType};
use crate::sign::{self, MessageSignOptions, RsaSignOptions, SignMode};

/// `new` does the cheap checks. The rest can run on another thread.
pub struct SignOperation {
    key: CryptoKey,
    params: Params,
}

impl SignOperation {
    pub fn new(mode: SignMode, normalized: NormalizedAlgorithm, key: &CryptoKey) -> Result<Self> {
        let usage = match mode {
            SignMode::Sign => KeyUsage::Sign,
            SignMode::Verify => KeyUsage::Verify,
        };
        key.check_algorithm_and_usage(normalized.identifier, usage)?;
        if key.key_type() != KeyType::Secret {
            match mode {
                SignMode::Sign => key.require_private(PRIVATE_KEY_REQUIRED)?,
                SignMode::Verify => key.require_public(PUBLIC_KEY_REQUIRED)?,
            };
        }
        normalized.validate()?;
        Ok(Self {
            key: key.clone(),
            params: normalized.params,
        })
    }

    /// `None` if the salt length overflows `c_int`: negative values are special to BoringSSL.
    fn message_sign_options(&self) -> Option<MessageSignOptions<'_>> {
        let mut options = MessageSignOptions {
            md: self.key.hash.map(HashAlgorithm::md),
            ..Default::default()
        };
        match &self.params {
            Params::RsaPss { salt_length } => {
                options.rsa_options = RsaSignOptions {
                    padding: Some(RSA_PKCS1_PSS_PADDING),
                    salt_length: Some((*salt_length).try_into().ok()?),
                };
            }
            Params::Context { context } => options.context = context,
            _ => {}
        }
        Some(options)
    }

    fn compute_hmac(&self, key: &[u8], data: &[u8]) -> Option<DigestBytes> {
        self.key.hash?.md().hmac(key, data)
    }

    pub fn sign(&self, data: &[u8]) -> Result<Vec<u8>> {
        let _clear = ClearErrorOnReturn::new();
        let signature = match (&self.key.handle, &self.params) {
            (KeyObjectData::Secret(key), _) => self.compute_hmac(key, data).map(|it| it.to_vec()),
            (KeyObjectData::Private(key), Params::Ecdsa { hash }) => {
                (key.ec_key()).and_then(|key| key.sign_p1363(&hash.md().digest(data.into())))
            }
            (KeyObjectData::Private(key), _) => {
                let options = self
                    .message_sign_options()
                    .ok_or_else(Error::operation_failed)?;
                sign::sign_message(key, options, data)
            }
            (KeyObjectData::Public(_), _) => None,
        };
        signature.ok_or_else(Error::deriving_bits_failed)
    }

    pub fn verify(&self, signature: &[u8], data: &[u8]) -> Result<bool> {
        let _clear = ClearErrorOnReturn::new();
        let is_valid = match (&self.key.handle, &self.params) {
            (KeyObjectData::Secret(key), _) => (self.compute_hmac(key, data))
                .map(|expected| constant_time_eq(&expected, signature)),
            (KeyObjectData::Public(key), Params::Ecdsa { hash }) => (key.ec_key())
                .map(|key| key.verify_p1363(signature, &hash.md().digest(data.into()))),
            (KeyObjectData::Public(key), _) => match self.message_sign_options() {
                Some(options) => sign::verify_message(key, options, signature, data),
                None => Some(false),
            },
            (KeyObjectData::Private(_), _) => None,
        };
        is_valid.ok_or_else(Error::deriving_bits_failed)
    }
}
