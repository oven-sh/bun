//! `new` makes the checks that take no time. What comes after it can run on another thread.

use bun_boringssl_sys::{
    AES_BLOCK_SIZE, AES_KEY_WRAP_BLOCK_SIZE, AesKey, CHACHA20_POLY1305_TAG_LENGTH, CipherCtx,
    CipherDirection, ClearErrorOnReturn, DigestBytes, EVP_CIPHER, EVP_PKEY, EVP_aes_128_cbc,
    EVP_aes_128_ctr, EVP_aes_128_gcm, EVP_aes_192_cbc, EVP_aes_192_ctr, EVP_aes_192_gcm,
    EVP_aes_256_cbc, EVP_aes_256_ctr, EVP_aes_256_gcm, KeyTransform, MLKEM1024_CIPHERTEXT_BYTES,
    PkeyOperation, RSA_PKCS1_OAEP_PADDING, RSA_PKCS1_PSS_PADDING, X25519_SHARED_KEY_LEN,
    chacha20_poly1305, constant_time_eq,
};
use bun_core::{RacyBytes, SensitiveBytes};

use super::algorithm::{MAX_BUFFER_LENGTH, aes_key_index, check_max_length};
use super::error::{MUST_BE_PRIVATE, MUST_BE_PUBLIC, NAMED_CURVE_MISMATCH, check};
use super::{
    Algorithm, CryptoKey, Error, ErrorKind, HashAlgorithm, KeyUsage, NormalizedAlgorithm, Params,
    Result,
};
use crate::ec::NamedCurve;
use crate::key::{Key, KeyType};
use crate::sign::{self, MessageOptions, RsaSignOptions, SignMode};

impl CryptoKey {
    /// Node starts the message with a capital in some places only.
    pub(super) fn check_algorithm(
        &self,
        algorithm: Algorithm,
        message: &'static str,
    ) -> Result<()> {
        let is_same = self.algorithm == algorithm;
        check(is_same, ErrorKind::InvalidAccessError, message)
    }

    pub fn check_algorithm_and_usage(&self, algorithm: Algorithm, usage: KeyUsage) -> Result<()> {
        self.check_algorithm(algorithm, "Key algorithm mismatch")?;
        if self.usages.contains(usage) {
            return Ok(());
        }
        let usage = usage.name();
        Err(ErrorKind::InvalidAccessError.with(format!("Unable to use this key to {usage}")))
    }

    fn require_usage(&self, argument: &str, usage: KeyUsage) -> Result<()> {
        if self.usages.contains(usage) {
            return Ok(());
        }
        let usage = usage.name();
        Err(ErrorKind::InvalidAccessError.with(format!("{argument} does not have {usage} usage")))
    }
}

fn aes(
    key: &[u8],
    by_length: [extern "C" fn() -> &'static EVP_CIPHER; 3],
    direction: CipherDirection,
    iv: &[u8],
) -> Option<CipherCtx> {
    let cipher = by_length.get(aes_key_index(key.len())?)?();
    CipherCtx::new(cipher, direction, key.into(), iv.into()).ok()
}

fn aes_cbc(
    key: &[u8],
    direction: CipherDirection,
    iv: &[u8],
    data: &[u8],
) -> Option<SensitiveBytes> {
    let by_length = [EVP_aes_128_cbc, EVP_aes_192_cbc, EVP_aes_256_cbc];
    let mut ctx = aes(key, by_length, direction, iv)?;
    SensitiveBytes::try_filled_by(data.len() + AES_BLOCK_SIZE, |mut out| {
        ctx.update(data.into(), out.reborrow()) && ctx.finish(out)
    })
}

fn aes_cfb8(
    key: &[u8],
    direction: CipherDirection,
    iv: &[u8],
    data: &[u8],
) -> Option<SensitiveBytes> {
    let mut register = u128::from_be_bytes(iv.try_into().ok()?);
    let mut out = SensitiveBytes::try_zeroed(data.len()).ok()?;
    AesKey::with(CipherDirection::Encrypt, key, |key| {
        let mut stream = [0; AES_BLOCK_SIZE];
        for (&input, output) in data.iter().zip(out.iter_mut()) {
            key.encrypt_block(&register.to_be_bytes(), &mut stream);
            *output = input ^ stream[0];
            let ciphertext = match direction {
                CipherDirection::Encrypt => *output,
                CipherDirection::Decrypt => input,
            };
            register = register << 8 | u128::from(ciphertext);
        }
        bun_core::secure_zero(&mut stream);
    })?;
    Some(out)
}

/// Only the last `bits` of the counter block count, and they wrap around.
fn aes_ctr(key: &[u8], counter: &[u8], bits: u8, data: &[u8]) -> Option<SensitiveBytes> {
    let block = u128::from_be_bytes(counter.try_into().ok()?);
    let mask = u128::MAX.checked_shr(128u32.checked_sub(bits.into())?)?;
    let more_blocks = data.len().div_ceil(AES_BLOCK_SIZE).saturating_sub(1) as u128;
    if more_blocks > mask {
        return None;
    }
    let (head, tail) = match mask - (block & mask) {
        left if left < more_blocks => {
            data.split_at_checked((left as usize + 1) * AES_BLOCK_SIZE)?
        }
        _ => (data, &[][..]),
    };
    let by_length = [EVP_aes_128_ctr, EVP_aes_192_ctr, EVP_aes_256_ctr];
    SensitiveBytes::try_filled_by(data.len(), |mut out| {
        let mut run = |block: u128, data: &[u8]| {
            aes(
                key,
                by_length,
                CipherDirection::Encrypt,
                &block.to_be_bytes(),
            )
            .is_some_and(|mut ctx| ctx.update(data.into(), out.reborrow()))
        };
        run(block, head) && (tail.is_empty() || run(block & !mask, tail))
    })
}

fn aes_gcm(
    key: &[u8],
    direction: CipherDirection,
    iv: &[u8],
    additional_data: &[u8],
    tag_length: usize,
    data: &[u8],
) -> Option<SensitiveBytes> {
    let by_length = [EVP_aes_128_gcm, EVP_aes_192_gcm, EVP_aes_256_gcm];
    let mut ctx = aes(key, by_length, direction, iv)?;
    if !ctx.update_aad(additional_data.into()) {
        return None;
    }
    match direction {
        CipherDirection::Encrypt => {
            let mut out = SensitiveBytes::try_with_capacity(data.len() + tag_length).ok()?;
            let ok = out.append_with(data.len(), |mut out| {
                ctx.update(data.into(), out.reborrow()) && ctx.finish(out)
            }) && out.append_with(tag_length, |out| ctx.write_tag(out));
            ok.then_some(out)
        }
        CipherDirection::Decrypt => {
            let (data, tag) = data.split_at(data.len().checked_sub(tag_length)?);
            SensitiveBytes::try_filled_by(data.len(), |mut out| {
                ctx.set_tag(tag.into())
                    && ctx.update(data.into(), out.reborrow())
                    && ctx.finish(out)
            })
        }
    }
}

fn aes_kw(key: &[u8], direction: CipherDirection, data: &[u8]) -> Option<SensitiveBytes> {
    AesKey::with(direction, key, |key| match direction {
        CipherDirection::Encrypt => {
            let len = data.len() + AES_KEY_WRAP_BLOCK_SIZE;
            SensitiveBytes::try_filled_by(len, |out| key.wrap_key(data, out))
        }
        CipherDirection::Decrypt => {
            let len = data.len().checked_sub(AES_KEY_WRAP_BLOCK_SIZE)?;
            SensitiveBytes::try_filled_by(len, |out| key.unwrap_key(data, out))
        }
    })?
}

fn rsa_oaep(
    key: &EVP_PKEY,
    operation: PkeyOperation,
    hash: HashAlgorithm,
    label: &[u8],
    data: &[u8],
) -> Option<SensitiveBytes> {
    let transform = KeyTransform::new(key, operation)?;
    let ctx = transform.pkey_ctx();
    let ok = ctx.set_rsa_padding(RSA_PKCS1_OAEP_PADDING)
        && ctx.set_rsa_oaep_md(hash.md())
        && ctx.set_rsa_mgf1_md(hash.md())
        && ctx.set_rsa_oaep_label(label.into());
    ok.then(|| transform.run(data))?
}

pub fn check_digest_input(len: usize) -> Result<()> {
    check_max_length(len, "data", MAX_BUFFER_LENGTH)
}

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
        check_max_length(data_len, "data", MAX_BUFFER_LENGTH)?;
        normalized.validate()?;
        if let Params::RsaOaep { label } = &normalized.params {
            check_max_length(label.len(), "algorithm.label", MAX_BUFFER_LENGTH)?;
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
    pub fn runs_off_thread(&self) -> bool {
        self.key.algorithm != Algorithm::AesKw
    }

    fn try_run(&self, data: &[u8]) -> Option<SensitiveBytes> {
        let direction = self.direction;
        match (&self.key.key, &self.params, self.key.algorithm) {
            (Key::Public(key), Params::RsaOaep { label }, _) => {
                rsa_oaep(key, PkeyOperation::Encrypt, self.key.hash?, label, data)
            }
            (Key::Private(key), Params::RsaOaep { label }, _) => {
                rsa_oaep(key, PkeyOperation::Decrypt, self.key.hash?, label, data)
            }
            (Key::Secret(key), Params::AesCtr { counter, length }, _) => {
                aes_ctr(key, counter, *length, data)
            }
            (Key::Secret(key), Params::Iv(iv), Algorithm::AesCbc) => {
                aes_cbc(key, direction, iv, data)
            }
            (Key::Secret(key), Params::Iv(iv), _) => aes_cfb8(key, direction, iv, data),
            (
                Key::Secret(key),
                Params::Aead {
                    additional_data,
                    iv,
                    tag_length,
                },
                algorithm,
            ) => match algorithm {
                Algorithm::AesGcm => {
                    let tag_length = tag_length.map_or(AES_BLOCK_SIZE, |bits| (bits / 8).into());
                    aes_gcm(key, direction, iv, additional_data, tag_length, data)
                }
                _ => SensitiveBytes::try_filled_by(
                    data.len() + CHACHA20_POLY1305_TAG_LENGTH,
                    |out| chacha20_poly1305(direction, key, iv, data, additional_data, out),
                ),
            },
            (Key::Secret(key), Params::None, _) => aes_kw(key, direction, data),
            _ => None,
        }
    }

    pub fn run(&self, data: &[u8]) -> Result<SensitiveBytes> {
        let _clear = ClearErrorOnReturn::enter();
        (self.try_run(data)).ok_or_else(|| Error::from_error_queue("Cipher job failed"))
    }
}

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
        key.check_algorithm_and_usage(normalized.algorithm, usage)?;
        if key.key_type() != KeyType::Secret {
            match mode {
                SignMode::Sign => key.require_private(MUST_BE_PRIVATE)?,
                SignMode::Verify => key.require_public(MUST_BE_PUBLIC)?,
            };
        }
        normalized.validate()?;
        Ok(Self {
            key: key.clone(),
            params: normalized.params,
        })
    }

    /// `None` if no salt is that long. BoringSSL gives negative lengths a meaning.
    fn options(&self) -> Option<MessageOptions<'_>> {
        let mut options = MessageOptions {
            md: self.key.hash.map(HashAlgorithm::md),
            ..Default::default()
        };
        match &self.params {
            Params::RsaPss { salt_length } => {
                options.rsa = RsaSignOptions {
                    padding: Some(RSA_PKCS1_PSS_PADDING),
                    salt_length: Some((*salt_length).try_into().ok()?),
                };
            }
            Params::Context(context) => options.context = context,
            _ => {}
        }
        Some(options)
    }

    fn hmac(&self, key: &[u8], data: &[u8]) -> Option<DigestBytes> {
        self.key.hash?.md().hmac(key, data)
    }

    pub fn sign(&self, data: &[u8]) -> Result<Vec<u8>> {
        let _clear = ClearErrorOnReturn::enter();
        let signature = match (&self.key.key, &self.params) {
            (Key::Secret(key), _) => self.hmac(key, data).map(|it| it.to_vec()),
            (Key::Private(key), Params::Hash(hash)) => {
                (key.ec_key()).and_then(|key| key.sign_p1363(&hash.md().digest(data.into())))
            }
            (Key::Private(key), _) => {
                let options = self.options().ok_or_else(Error::operation_failed)?;
                sign::sign_message(key, options, data)
            }
            (Key::Public(_), _) => None,
        };
        signature.ok_or_else(Error::derive_bits_job_failed)
    }

    pub fn verify(&self, signature: &[u8], data: &[u8]) -> Result<bool> {
        let _clear = ClearErrorOnReturn::enter();
        let is_valid = match (&self.key.key, &self.params) {
            (Key::Secret(key), _) => {
                (self.hmac(key, data)).map(|expected| constant_time_eq(&expected, signature))
            }
            (Key::Public(key), Params::Hash(hash)) => (key.ec_key())
                .map(|key| key.verify_p1363(signature, &hash.md().digest(data.into()))),
            (Key::Public(key), _) => match self.options() {
                Some(options) => sign::verify_message(key, options, signature, data),
                None => Some(false),
            },
            (Key::Private(_), _) => None,
        };
        is_valid.ok_or_else(Error::derive_bits_job_failed)
    }
}

fn check_whole_bytes(length: Option<u32>) -> Result<u32> {
    let length = length.ok_or_else(|| ErrorKind::OperationError.with("length cannot be null"))?;
    check(
        length % 8 == 0,
        ErrorKind::OperationError,
        "length must be a multiple of 8",
    )?;
    Ok(length)
}

fn check_derived_length(params: &Params, length: Option<u32>) -> Result<()> {
    use ErrorKind::OperationError;
    match *params {
        Params::Hkdf { hash, .. } => check(
            check_whole_bytes(length)? as usize / 8 <= crate::digest::max_hkdf_length(hash.md()),
            OperationError,
            "length exceeds the maximum derived bit length",
        ),
        Params::Pbkdf2 { iterations, .. } => {
            let length = check_whole_bytes(length)?;
            check(iterations != 0, OperationError, "iterations cannot be zero")?;
            check(
                length == 0 || i32::try_from(iterations).is_ok(),
                OperationError,
                "iterations exceeds the implementation limit",
            )
        }
        _ => Ok(()),
    }
}

/// For parameters that are valid.
pub fn can_derive(params: &Params, length: Option<u32>) -> bool {
    let Params::PublicKey(key) = params else {
        return check_derived_length(params, length).is_ok();
    };
    // https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/lib/internal/crypto/webcrypto.js#L1955-L1966
    let max_length = match key.curve() {
        None => X25519_SHARED_KEY_LEN as u32 * 8,
        Some(NamedCurve::P256) => 256,
        Some(NamedCurve::P384) => 384,
        Some(NamedCurve::P521) => 528,
    };
    length.is_none_or(|length| length <= max_length)
}

pub struct DeriveBitsOperation {
    key: Key,
    params: Params,
    length: Option<u32>,
}

impl DeriveBitsOperation {
    pub fn check_base_key(key: &CryptoKey, algorithm: Algorithm, usage: KeyUsage) -> Result<()> {
        key.require_usage("baseKey", usage)?;
        key.check_algorithm(algorithm, "Key algorithm mismatch")
    }

    /// After [`check_base_key`](Self::check_base_key).
    pub fn new(
        normalized: NormalizedAlgorithm,
        key: &CryptoKey,
        length: Option<u32>,
    ) -> Result<Self> {
        check_derived_length(&normalized.params, length)?;
        normalized.validate()?;
        if let Params::PublicKey(public) = &normalized.params {
            key.require_private("baseKey must be a private key")?;
            check(
                public.curve() == key.curve(),
                ErrorKind::InvalidAccessError,
                NAMED_CURVE_MISMATCH,
            )?;
        }
        Ok(Self {
            key: key.key.clone(),
            params: normalized.params,
            length,
        })
    }

    pub fn run(&self) -> Result<SensitiveBytes> {
        let _clear = ClearErrorOnReturn::enter();
        let len = self.length.map(|bits| bits.div_ceil(8) as usize);
        let derived = match (&self.key, &self.params, len) {
            (Key::Private(private), Params::PublicKey(public), _) => {
                let secret = (public.key.as_asymmetric()).and_then(|it| private.derive(it));
                let (mut secret, _) = secret.ok_or_else(Error::derive_bits_job_failed)?;
                if let Some((len, bits)) = len.zip(self.length) {
                    let message = "derived bit length is too small";
                    check(len <= secret.len(), ErrorKind::OperationError, message)?;
                    secret.truncate(len);
                    if bits % 8 != 0
                        && let Some(last) = secret.last_mut()
                    {
                        *last &= 0xff << (8 - bits % 8);
                    }
                }
                Some(secret)
            }
            (Key::Secret(key), Params::Hkdf { hash, info, salt }, Some(len)) => {
                SensitiveBytes::try_filled_by(len, |out| hash.md().hkdf(key, salt, info, out))
            }
            (
                Key::Secret(key),
                Params::Pbkdf2 {
                    hash,
                    iterations,
                    salt,
                },
                Some(len),
            ) => SensitiveBytes::try_filled_by(len, |out| {
                hash.md().pbkdf2(key, salt, *iterations, out)
            }),
            _ => None,
        };
        derived.ok_or_else(Error::derive_bits_job_failed)
    }
}

/// The ciphertext and the shared key.
pub fn encapsulate(
    algorithm: Algorithm,
    key: &CryptoKey,
    usage: KeyUsage,
) -> Result<(Vec<u8>, SensitiveBytes)> {
    key.check_algorithm(algorithm, "key algorithm mismatch")?;
    key.require_usage("encapsulationKey", usage)?;
    let key = key.require_public(MUST_BE_PUBLIC)?;
    let _clear = ClearErrorOnReturn::enter();
    (key.encapsulate()).ok_or_else(|| Error::job_failed("Encapsulation failed"))
}

pub fn decapsulate(
    algorithm: Algorithm,
    key: &CryptoKey,
    usage: KeyUsage,
    ciphertext: RacyBytes<'_>,
) -> Result<SensitiveBytes> {
    key.check_algorithm(algorithm, "key algorithm mismatch")?;
    key.require_usage("decapsulationKey", usage)?;
    let key = key.require_private(MUST_BE_PRIVATE)?;
    let _clear = ClearErrorOnReturn::enter();
    // Anything longer is invalid, so one more byte is enough to copy.
    let mut copy = [0; MLKEM1024_CIPHERTEXT_BYTES + 1];
    ciphertext.copy_to(&mut copy);
    let ciphertext = copy.get(..ciphertext.len()).unwrap_or(&copy);
    (key.decapsulate(ciphertext)).ok_or_else(|| Error::job_failed("Decapsulation failed"))
}
