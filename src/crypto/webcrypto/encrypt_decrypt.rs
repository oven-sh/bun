//! `encrypt()`, `decrypt()`, and the cipher of `wrapKey()` and `unwrapKey()`.

use bun_boringssl_sys::{
    AES_BLOCK_SIZE, AES_KEY_WRAP_BLOCK_SIZE, AesKey, CHACHA20_POLY1305_TAG_LENGTH, CipherCtx,
    CipherDirection, ClearErrorOnReturn, EVP_PKEY, EVP_aes_128_cbc, EVP_aes_128_ctr,
    EVP_aes_128_gcm, EVP_aes_192_cbc, EVP_aes_192_ctr, EVP_aes_192_gcm, EVP_aes_256_cbc,
    EVP_aes_256_ctr, EVP_aes_256_gcm, PkeyOperation, PublicKeyCipher, RSA_PKCS1_OAEP_PADDING,
    chacha20_poly1305,
};
use bun_core::SensitiveBytes;

use super::algorithm::{
    DEFAULT_TAG_LENGTH, MAX_BUFFER_LENGTH, check_data_length, select_by_aes_key_len,
    validate_max_buffer_length,
};
use super::{
    Algorithm, Cause, CryptoKey, Error, HashAlgorithm, NormalizedAlgorithm, Params, Result,
};
use crate::cipher::EvpCipherGetter;
use crate::key::KeyObjectData;

fn new_aes_ctx(
    key: &[u8],
    ciphers: [EvpCipherGetter; 3],
    direction: CipherDirection,
    iv: &[u8],
) -> Option<CipherCtx> {
    let cipher = select_by_aes_key_len(key.len(), ciphers)?();
    CipherCtx::new(cipher, direction, key.into(), iv.into()).ok()
}

fn aes_cbc_cipher(
    key: &[u8],
    direction: CipherDirection,
    iv: &[u8],
    data: &[u8],
) -> Option<SensitiveBytes> {
    let ciphers = [EVP_aes_128_cbc, EVP_aes_192_cbc, EVP_aes_256_cbc];
    let mut ctx = new_aes_ctx(key, ciphers, direction, iv)?;
    SensitiveBytes::try_new_with(data.len() + AES_BLOCK_SIZE, |mut out| {
        ctx.update(data.into(), out.reborrow()) && ctx.finish(out)
    })
}

/// BoringSSL has no CFB-8.
fn aes_cfb8_cipher(
    key: &[u8],
    direction: CipherDirection,
    iv: &[u8],
    data: &[u8],
) -> Option<SensitiveBytes> {
    let mut register = u128::from_be_bytes(iv.try_into().ok()?);
    let mut out = SensitiveBytes::try_zeroed(data.len()).ok()?;
    AesKey::with(CipherDirection::Encrypt, key, |key| {
        let mut keystream = [0; AES_BLOCK_SIZE];
        for (&input, output) in data.iter().zip(out.iter_mut()) {
            key.encrypt_block(&register.to_be_bytes(), &mut keystream);
            *output = input ^ keystream[0];
            let ciphertext = match direction {
                CipherDirection::Encrypt => *output,
                CipherDirection::Decrypt => input,
            };
            register = register << 8 | u128::from(ciphertext);
        }
        bun_core::secure_zero(&mut keystream);
    })?;
    Some(out)
}

/// Only the last `counter_bits` of the counter block count, and they wrap around.
fn aes_ctr_cipher(
    key: &[u8],
    counter: &[u8],
    counter_bits: u8,
    data: &[u8],
) -> Option<SensitiveBytes> {
    let counter_block = u128::from_be_bytes(counter.try_into().ok()?);
    let mask = u128::MAX.checked_shr(128u32.checked_sub(counter_bits.into())?)?;
    let increments = data.len().div_ceil(AES_BLOCK_SIZE).saturating_sub(1) as u128;
    if increments > mask {
        return None;
    }
    let (head, tail) = match mask - (counter_block & mask) {
        remaining if remaining < increments => {
            data.split_at_checked((remaining as usize + 1) * AES_BLOCK_SIZE)?
        }
        _ => (data, &[][..]),
    };
    let ciphers = [EVP_aes_128_ctr, EVP_aes_192_ctr, EVP_aes_256_ctr];
    SensitiveBytes::try_new_with(data.len(), |mut out| {
        let mut encrypt = |counter_block: u128, data: &[u8]| {
            new_aes_ctx(
                key,
                ciphers,
                CipherDirection::Encrypt,
                &counter_block.to_be_bytes(),
            )
            .is_some_and(|mut ctx| ctx.update(data.into(), out.reborrow()))
        };
        encrypt(counter_block, head) && (tail.is_empty() || encrypt(counter_block & !mask, tail))
    })
}

fn aes_gcm_cipher(
    key: &[u8],
    direction: CipherDirection,
    iv: &[u8],
    additional_data: &[u8],
    tag_len: usize,
    data: &[u8],
) -> Option<SensitiveBytes> {
    let ciphers = [EVP_aes_128_gcm, EVP_aes_192_gcm, EVP_aes_256_gcm];
    let mut ctx = new_aes_ctx(key, ciphers, direction, iv)?;
    if !ctx.update_aad(additional_data.into()) {
        return None;
    }
    match direction {
        CipherDirection::Encrypt => {
            let mut out = SensitiveBytes::try_with_capacity(data.len() + tag_len).ok()?;
            let is_encrypted = out.append_with(data.len(), |mut out| {
                ctx.update(data.into(), out.reborrow()) && ctx.finish(out)
            }) && out.append_with(tag_len, |out| ctx.get_tag(out));
            is_encrypted.then_some(out)
        }
        CipherDirection::Decrypt => {
            let (data, tag) = data.split_at(data.len().checked_sub(tag_len)?);
            SensitiveBytes::try_new_with(data.len(), |mut out| {
                ctx.set_tag(tag.into())
                    && ctx.update(data.into(), out.reborrow())
                    && ctx.finish(out)
            })
        }
    }
}

fn aes_kw_cipher(key: &[u8], direction: CipherDirection, data: &[u8]) -> Option<SensitiveBytes> {
    AesKey::with(direction, key, |key| match direction {
        CipherDirection::Encrypt => {
            let len = data.len() + AES_KEY_WRAP_BLOCK_SIZE;
            SensitiveBytes::try_new_with(len, |out| key.wrap_key(data, out))
        }
        CipherDirection::Decrypt => {
            let len = data.len().checked_sub(AES_KEY_WRAP_BLOCK_SIZE)?;
            SensitiveBytes::try_new_with(len, |out| key.unwrap_key(data, out))
        }
    })?
}

fn rsa_oaep_cipher(
    key: &EVP_PKEY,
    operation: PkeyOperation,
    hash: HashAlgorithm,
    label: &[u8],
    data: &[u8],
) -> Option<SensitiveBytes> {
    let cipher = PublicKeyCipher::new(key, operation)?;
    let ctx = cipher.pkey_ctx();
    let is_configured = ctx.set_rsa_padding(RSA_PKCS1_OAEP_PADDING)
        && ctx.set_rsa_oaep_md(hash.md())
        && ctx.set_rsa_mgf1_md(hash.md())
        && ctx.set_rsa_oaep_label(label.into());
    is_configured.then(|| cipher.cipher(data))?
}

/// `new` does the cheap checks. The rest can run on another thread.
pub struct CipherOperation {
    direction: CipherDirection,
    key: CryptoKey,
    params: Params,
}

impl CipherOperation {
    /// After [`CryptoKey::check_algorithm_and_usage`].
    pub fn new(
        direction: CipherDirection,
        normalized: NormalizedAlgorithm,
        key: &CryptoKey,
        data_len: usize,
    ) -> Result<Self> {
        check_data_length(data_len)?;
        normalized.validate()?;
        if let Params::RsaOaep { label } = &normalized.params {
            validate_max_buffer_length(label.len(), "algorithm.label", MAX_BUFFER_LENGTH)?;
            let message = "The requested operation is not valid for the provided key";
            match direction {
                CipherDirection::Encrypt => key.require_public(message)?,
                CipherDirection::Decrypt => key.require_private(message)?,
            };
        }
        Ok(Self {
            direction,
            key: key.clone(),
            params: normalized.params,
        })
    }

    /// AES-KW is meant for keys, which are short.
    pub fn should_run_off_thread(&self) -> bool {
        self.key.algorithm != Algorithm::AesKw
    }

    fn encrypt_or_decrypt(&self, data: &[u8]) -> Option<SensitiveBytes> {
        let direction = self.direction;
        match (&self.key.handle, &self.params, self.key.algorithm) {
            (KeyObjectData::Public(key), Params::RsaOaep { label }, _) => {
                rsa_oaep_cipher(key, PkeyOperation::Encrypt, self.key.hash?, label, data)
            }
            (KeyObjectData::Private(key), Params::RsaOaep { label }, _) => {
                rsa_oaep_cipher(key, PkeyOperation::Decrypt, self.key.hash?, label, data)
            }
            (KeyObjectData::Secret(key), Params::AesCtr { counter, length }, _) => {
                aes_ctr_cipher(key, counter, *length, data)
            }
            (KeyObjectData::Secret(key), Params::AesCbcOrCfb { iv }, Algorithm::AesCbc) => {
                aes_cbc_cipher(key, direction, iv, data)
            }
            (KeyObjectData::Secret(key), Params::AesCbcOrCfb { iv }, Algorithm::AesCfb) => {
                aes_cfb8_cipher(key, direction, iv, data)
            }
            (
                KeyObjectData::Secret(key),
                Params::Aead {
                    additional_data,
                    iv,
                    tag_length,
                },
                algorithm,
            ) => match algorithm {
                Algorithm::AesGcm => {
                    let tag_len = usize::from(tag_length.unwrap_or(DEFAULT_TAG_LENGTH) / 8);
                    aes_gcm_cipher(key, direction, iv, additional_data, tag_len, data)
                }
                Algorithm::ChaCha20Poly1305 => {
                    SensitiveBytes::try_new_with(data.len() + CHACHA20_POLY1305_TAG_LENGTH, |out| {
                        chacha20_poly1305(direction, key, iv, data, additional_data, out)
                    })
                }
                _ => None,
            },
            (KeyObjectData::Secret(key), Params::None, Algorithm::AesKw) => {
                aes_kw_cipher(key, direction, data)
            }
            _ => None,
        }
    }

    pub fn run(&self, data: &[u8]) -> Result<SensitiveBytes> {
        let _clear = ClearErrorOnReturn::new();
        (self.encrypt_or_decrypt(data)).ok_or_else(|| {
            Error::operation_failed_with(Cause::capture_openssl_error("Cipher job failed"))
        })
    }
}
