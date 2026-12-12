//! What `new` refuses can be told at once. The rest may take a while.

use bun_boringssl_sys::*;
use bun_core::vec::BorrowedCursor;
use bun_core::{RacyBytes, SensitiveBytes};

use super::algorithm::{MAX_BUFFER_LENGTH, check_max_length};
use super::{
    Algorithm, Cause, CryptoKey, Curve, Error, ErrorKind, Hash, Normalized, Params, Result, Usages,
    check,
};
use crate::key::{Key, KeyType};
use crate::sign::{self, MessageOptions, RsaOptions};

impl Error {
    #[cold]
    fn job_failed(message: &'static str) -> Self {
        Self {
            cause: Some(Cause::OperationFailed(message)),
            ..Self::operation_failed()
        }
    }

    /// Empties the error queue.
    #[cold]
    fn deriving_failed() -> Self {
        match ERR_peek_error() {
            0 => Self::job_failed("Deriving bits failed"),
            _ => Self::operation_failed_because(""),
        }
    }
}

impl CryptoKey {
    pub fn check_use(&self, algorithm: Algorithm, usage: Usages) -> Result<()> {
        use ErrorKind::InvalidAccess;
        check(
            self.algorithm == algorithm,
            InvalidAccess,
            "Key algorithm mismatch",
        )?;
        if self.usages.contains(usage) {
            return Ok(());
        }
        let usage: String = usage.names().collect();
        Err(InvalidAccess.with(format!("Unable to use this key to {usage}")))
    }

    fn check_usage(&self, argument: &str, usage: Usages) -> Result<()> {
        if self.usages.contains(usage) {
            return Ok(());
        }
        let usage: String = usage.names().collect();
        Err(ErrorKind::InvalidAccess.with(format!("{argument} does not have {usage} usage")))
    }
}

fn collect(
    room: usize,
    write: impl FnOnce(BorrowedCursor<'_, u8>) -> bool,
) -> Option<SensitiveBytes> {
    let mut out = SensitiveBytes::try_with_capacity(room).ok()?;
    out.append_with(room, write).then_some(out)
}

fn aes(
    key: &[u8],
    by_length: [extern "C" fn() -> &'static EVP_CIPHER; 3],
    direction: Direction,
    iv: &[u8],
) -> Option<CipherContext> {
    let cipher = by_length.get((key.len() / 8).checked_sub(2)?)?();
    CipherContext::new(cipher, direction, key.into(), iv.into()).ok()
}

fn aes_cbc(key: &[u8], direction: Direction, iv: &[u8], data: &[u8]) -> Option<SensitiveBytes> {
    let by_length = [EVP_aes_128_cbc, EVP_aes_192_cbc, EVP_aes_256_cbc];
    let mut ctx = aes(key, by_length, direction, iv)?;
    collect(data.len() + 16, |mut out| {
        ctx.update(data, out.reborrow()) && ctx.finish(out)
    })
}

fn aes_cfb8(key: &[u8], direction: Direction, iv: &[u8], data: &[u8]) -> Option<SensitiveBytes> {
    let mut register = u128::from_be_bytes(iv.try_into().ok()?);
    let mut out = SensitiveBytes::from(bun_core::vec::try_zeroed(data.len()).ok()?);
    AesKey::with(key, Direction::Encrypt, |key| {
        let mut stream = [0; 16];
        for (&input, output) in data.iter().zip(out.iter_mut()) {
            key.encrypt_block(&register.to_be_bytes(), &mut stream);
            *output = input ^ stream[0];
            let ciphertext = match direction {
                Direction::Encrypt => *output,
                Direction::Decrypt => input,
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
    let more_blocks = data.len().div_ceil(16).saturating_sub(1) as u128;
    if more_blocks > mask {
        return None;
    }
    let (head, tail) = match mask - (block & mask) {
        left if left < more_blocks => data.split_at((left as usize + 1) * 16),
        _ => (data, &[][..]),
    };
    let by_length = [EVP_aes_128_ctr, EVP_aes_192_ctr, EVP_aes_256_ctr];
    collect(data.len(), |mut out| {
        let mut run = |block: u128, data: &[u8]| {
            aes(key, by_length, Direction::Encrypt, &block.to_be_bytes())
                .is_some_and(|mut ctx| ctx.update(data, out.reborrow()))
        };
        run(block, head) && (tail.is_empty() || run(block & !mask, tail))
    })
}

fn aes_gcm(
    key: &[u8],
    direction: Direction,
    iv: &[u8],
    additional_data: &[u8],
    tag_length: usize,
    data: &[u8],
) -> Option<SensitiveBytes> {
    let by_length = [EVP_aes_128_gcm, EVP_aes_192_gcm, EVP_aes_256_gcm];
    let mut ctx = aes(key, by_length, direction, iv)?;
    if !ctx.update_aad(additional_data) {
        return None;
    }
    match direction {
        Direction::Encrypt => {
            let mut out = SensitiveBytes::try_with_capacity(data.len() + tag_length).ok()?;
            let ok = out.append_with(data.len(), |mut out| {
                ctx.update(data, out.reborrow()) && ctx.finish(out)
            }) && out.append_with(tag_length, |out| ctx.write_tag(out));
            ok.then_some(out)
        }
        Direction::Decrypt => {
            let (data, tag) = data.split_at(data.len().checked_sub(tag_length)?);
            collect(data.len(), |mut out| {
                ctx.set_tag(tag) && ctx.update(data, out.reborrow()) && ctx.finish(out)
            })
        }
    }
}

fn aes_kw(key: &[u8], direction: Direction, data: &[u8]) -> Option<SensitiveBytes> {
    AesKey::with(key, direction, |key| match direction {
        Direction::Encrypt => collect(data.len() + 8, |out| key.wrap_key(data, out)),
        Direction::Decrypt => collect(data.len().checked_sub(8)?, |out| key.unwrap_key(data, out)),
    })?
}

fn rsa_oaep(
    key: &EVP_PKEY,
    operation: KeyOperation,
    hash: Hash,
    label: &[u8],
    data: &[u8],
) -> Option<SensitiveBytes> {
    let transform = KeyTransform::new(key, operation)?;
    let options = transform.options();
    let ok = options.set_rsa_padding(RSA_PKCS1_OAEP_PADDING)
        && options.set_rsa_oaep_md(hash.md())
        && options.set_rsa_mgf1_md(hash.md())
        && options.set_rsa_oaep_label(label);
    ok.then(|| transform.run(data))?
}

pub fn check_digest_input(len: usize) -> Result<()> {
    check_max_length(len, "data", MAX_BUFFER_LENGTH)
}

pub struct Cipher {
    direction: Direction,
    key: CryptoKey,
    params: Params,
}

impl Cipher {
    /// After [`CryptoKey::check_use`].
    pub fn new(
        direction: Direction,
        normalized: Normalized,
        key: &CryptoKey,
        data_len: usize,
    ) -> Result<Self> {
        check_max_length(data_len, "data", MAX_BUFFER_LENGTH)?;
        normalized.validate()?;
        if let Params::RsaOaep { label } = &normalized.params {
            check_max_length(label.len(), "algorithm.label", MAX_BUFFER_LENGTH)?;
            let message = "The requested operation is not valid for the provided key";
            match direction {
                Direction::Encrypt => key.require_public(message)?,
                Direction::Decrypt => key.require_private(message)?,
            };
        }
        Ok(Self {
            direction,
            key: key.clone(),
            params: normalized.params,
        })
    }

    pub fn is_slow(&self) -> bool {
        self.key.algorithm != Algorithm::AesKw
    }

    fn try_run(&self, data: &[u8]) -> Option<SensitiveBytes> {
        let direction = self.direction;
        match (&self.key.key, &self.params, self.key.algorithm) {
            (Key::Public(key), Params::RsaOaep { label }, _) => {
                rsa_oaep(key, KeyOperation::Encrypt, self.key.hash?, label, data)
            }
            (Key::Private(key), Params::RsaOaep { label }, _) => {
                rsa_oaep(key, KeyOperation::Decrypt, self.key.hash?, label, data)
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
                    let tag_length = usize::from(tag_length.unwrap_or(128) / 8);
                    aes_gcm(key, direction, iv, additional_data, tag_length, data)
                }
                _ => collect(data.len() + CHACHA20_POLY1305_TAG_LENGTH, |out| {
                    chacha20_poly1305(direction, key, iv, data, additional_data, out)
                }),
            },
            (Key::Secret(key), Params::None, _) => aes_kw(key, direction, data),
            _ => None,
        }
    }

    pub fn run(&self, data: &[u8]) -> Result<SensitiveBytes> {
        let _clear = ClearErrorOnReturn::enter();
        (self.try_run(data)).ok_or_else(|| Error::operation_failed_because("Cipher job failed"))
    }
}

pub struct Signature {
    key: CryptoKey,
    params: Params,
}

impl Signature {
    /// `usage` is to sign, or to verify.
    pub fn new(normalized: Normalized, key: &CryptoKey, usage: Usages) -> Result<Self> {
        key.check_use(normalized.algorithm, usage)?;
        if key.key_type() != KeyType::Secret {
            match usage {
                Usages::SIGN => key.require_private("Key must be a private key")?,
                _ => key.require_public("Key must be a public key")?,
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
            md: self.key.hash.map(Hash::md),
            ..Default::default()
        };
        match &self.params {
            Params::RsaPss { salt_length } => {
                options.rsa = RsaOptions {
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
        Some(self.key.hash?.md().hmac(key, data)).filter(|it| !it.is_empty())
    }

    pub fn sign(&self, data: &[u8]) -> Result<Vec<u8>> {
        let _clear = ClearErrorOnReturn::enter();
        let signature = match (&self.key.key, &self.params) {
            (Key::Secret(key), _) => self.hmac(key, data).map(|it| it.to_vec()),
            (Key::Private(key), Params::Hash(hash)) => {
                (key.ec_key()).and_then(|key| key.sign_p1363(&hash.md().digest(data)))
            }
            (Key::Private(key), _) => {
                let options = self.options().ok_or_else(Error::operation_failed)?;
                sign::sign_message(key, options, data)
            }
            (Key::Public(_), _) => None,
        };
        signature.ok_or_else(Error::deriving_failed)
    }

    pub fn verify(&self, signature: &[u8], data: &[u8]) -> Result<bool> {
        let _clear = ClearErrorOnReturn::enter();
        let is_valid = match (&self.key.key, &self.params) {
            (Key::Secret(key), _) => {
                (self.hmac(key, data)).map(|expected| constant_time_eq(&expected, signature))
            }
            (Key::Public(key), Params::Hash(hash)) => {
                (key.ec_key()).map(|key| key.verify_p1363(&hash.md().digest(data), signature))
            }
            (Key::Public(key), _) => match self.options() {
                Some(options) => sign::verify_message(key, options, signature, data),
                None => Some(false),
            },
            (Key::Private(_), _) => None,
        };
        is_valid.ok_or_else(Error::deriving_failed)
    }
}

fn check_whole_bytes(length: Option<u32>) -> Result<u32> {
    let length = length.ok_or_else(|| ErrorKind::Operation.with("length cannot be null"))?;
    check(
        length % 8 == 0,
        ErrorKind::Operation,
        "length must be a multiple of 8",
    )?;
    Ok(length)
}

fn check_derived_length(params: &Params, length: Option<u32>) -> Result<()> {
    use ErrorKind::Operation;
    match *params {
        Params::Hkdf { hash, .. } => check(
            check_whole_bytes(length)? as usize / 8 <= crate::digest::max_hkdf_length(hash.md()),
            Operation,
            "length exceeds the maximum derived bit length",
        ),
        Params::Pbkdf2 { iterations, .. } => {
            let length = check_whole_bytes(length)?;
            check(iterations != 0, Operation, "iterations cannot be zero")?;
            check(
                length == 0 || i32::try_from(iterations).is_ok(),
                Operation,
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
    let most = match key.curve() {
        None | Some(Curve::P256) => 256,
        Some(Curve::P384) => 384,
        Some(Curve::P521) => 528,
    };
    length.is_none_or(|length| length <= most)
}

pub struct Derive {
    key: Key,
    params: Params,
    length: Option<u32>,
}

impl Derive {
    pub fn check_use(key: &CryptoKey, algorithm: Algorithm, usage: Usages) -> Result<()> {
        key.check_usage("baseKey", usage)?;
        check(
            key.algorithm == algorithm,
            ErrorKind::InvalidAccess,
            "Key algorithm mismatch",
        )
    }

    /// After [`check_use`](Self::check_use).
    pub fn new(normalized: Normalized, key: &CryptoKey, length: Option<u32>) -> Result<Self> {
        check_derived_length(&normalized.params, length)?;
        normalized.validate()?;
        if let Params::PublicKey(public) = &normalized.params {
            key.require_private("baseKey must be a private key")?;
            check(
                public.curve() == key.curve(),
                ErrorKind::InvalidAccess,
                "Named curve mismatch",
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
                let (mut secret, _) = secret.ok_or_else(Error::deriving_failed)?;
                if let Some((len, bits)) = len.zip(self.length) {
                    let message = "derived bit length is too small";
                    check(len <= secret.len(), ErrorKind::Operation, message)?;
                    secret.truncate(len);
                    if bits % 8 != 0 {
                        secret[len - 1] &= 0xff << (8 - bits % 8);
                    }
                }
                Some(secret)
            }
            (Key::Secret(key), Params::Hkdf { hash, info, salt }, Some(len)) => {
                collect(len, |out| hash.md().hkdf(key, salt, info, out))
            }
            (
                Key::Secret(key),
                Params::Pbkdf2 {
                    hash,
                    iterations,
                    salt,
                },
                Some(len),
            ) => (SensitiveBytes::try_with_capacity(len).ok()).and_then(|mut out| {
                let derive =
                    |to: BorrowedCursor<'_, u8>| hash.md().pbkdf2(key, salt, *iterations, to);
                out.append_with(len, derive).then_some(out)
            }),
            _ => None,
        };
        derived.ok_or_else(Error::deriving_failed)
    }
}

/// The ciphertext and the shared key.
pub fn encapsulate(
    algorithm: Algorithm,
    key: &CryptoKey,
    usage: Usages,
) -> Result<(Vec<u8>, SensitiveBytes)> {
    check(
        key.algorithm == algorithm,
        ErrorKind::InvalidAccess,
        "key algorithm mismatch",
    )?;
    key.check_usage("encapsulationKey", usage)?;
    let key = key.require_public("Key must be a public key")?;
    let _clear = ClearErrorOnReturn::enter();
    (key.encapsulate()).ok_or_else(|| Error::job_failed("Encapsulation failed"))
}

pub fn decapsulate(
    algorithm: Algorithm,
    key: &CryptoKey,
    usage: Usages,
    ciphertext: RacyBytes<'_>,
) -> Result<SensitiveBytes> {
    check(
        key.algorithm == algorithm,
        ErrorKind::InvalidAccess,
        "key algorithm mismatch",
    )?;
    key.check_usage("decapsulationKey", usage)?;
    let key = key.require_private("Key must be a private key")?;
    let _clear = ClearErrorOnReturn::enter();
    // One byte more than the longest is as wrong as all of them.
    let mut copy = [0; 1568 + 1];
    ciphertext.copy_to(&mut copy);
    let ciphertext = &copy[..ciphertext.len().min(copy.len())];
    (key.decapsulate(ciphertext)).ok_or_else(|| Error::job_failed("Decapsulation failed"))
}
