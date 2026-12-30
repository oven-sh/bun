//! `hkdf()`, `pbkdf2()`, `scrypt()` and `argon2()`

#![forbid(unsafe_code)]

use core::fmt::Display;

use ::argon2 as rust_argon2;
use bun_alloc::AllocError;
use bun_boringssl::digest;
use bun_boringssl_sys::{
    self as boringssl, ClearErrorOnReturn, ERR_peek_last_error, EVP_MD, ScryptParams, Secret,
    error_string,
};
use bun_core::vec::BorrowedCursor;
use bun_crypto::hkdf::{MAX_INFO_LENGTH, max_output_length};
use bun_crypto::key::SecretKey;
use bun_crypto::{CryptoErrorStore, OpensslError};
use bun_jsc::bindgen::{BufferSource, Callable, JsBytes, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::virtual_machine::synthetic_allocation_limit;
use bun_jsc::{ArrayBuffer, ErrorCode, JSValue};
use bun_ptr::RefPtr;

use super::byte_source::{ByteSource, StringOrBufferSource};
use super::crypto_job::{CryptoJob, JobResult};
use super::key_input::PreparedSecretKey;
use super::key_object::KeyObject;
use super::util::{
    Text, check_size_int32, digest_by_name, incompatible_option_pair, invalid_key_length,
};
use crate::generated_bindgen::node_crypto_binding::{KdfInput, ScryptOptions};

type KdfResult = core::result::Result<Secret, OpensslError>;

/// Uses `message` even if BoringSSL queued an error.
#[cold]
fn derivation_failed(message: &'static str) -> OpensslError {
    CryptoErrorStore::capture_without_primary().into_openssl_error(message)
}

fn derive_bytes(
    length: usize,
    failure_message: &'static str,
    derive: impl FnOnce(BorrowedCursor<'_, u8>) -> bool,
) -> KdfResult {
    let failed = || derivation_failed(failure_message);
    let mut output = Secret::try_with_capacity(length).ok_or_else(failed)?;
    if output.append_with(length, derive) {
        return Ok(output);
    }
    // `derive` fails before it writes, and zeroing would commit memory that has only been reserved.
    drop(output.into_vec_without_zeroing());
    Err(failed())
}

fn kdf_result_to_buffer<'a>(
    cx: &mut JsScope<'a>,
    result: KdfResult,
) -> Result<'a, JsLocal<'a, BufferSource>> {
    let bytes = result.map_err(|error| cx.openssl_error(&error))?;
    (cx.heap).create_buffer_from_vec(bytes.into_vec_without_zeroing())
}

fn derive_hkdf(md: &EVP_MD, key: &[u8], salt: &[u8], info: &[u8], length: usize) -> KdfResult {
    // OpenSSL rejects a zero length, BoringSSL accepts it.
    let bytes = (length != 0).then(|| digest::hkdf(md, key, salt, info, length));
    (bytes.flatten()).ok_or_else(|| derivation_failed("HKDF derivation failed"))
}

struct HkdfJob {
    md: &'static EVP_MD,
    key: RefPtr<SecretKey>,
    salt: Secret,
    info: Secret,
    length: usize,
}

impl CryptoJob for HkdfJob {
    type Output = KdfResult;

    fn run(self, _: &dyn Fn() -> bool) -> KdfResult {
        derive_hkdf(self.md, &self.key, &self.salt, &self.info, self.length)
    }

    fn encode_output<'a>(cx: &mut JsScope<'a>, result: KdfResult) -> Result<'a, JobResult<'a>> {
        let bytes = result.map_err(|error| cx.openssl_error(&error))?;
        let buffer = (cx.heap).create_array_buffer_from_vec(bytes.into_vec_without_zeroing())?;
        Ok(buffer.into())
    }
}

fn validate_byte_source<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    name: &dyn Display,
) -> Result<'a, StringOrBufferSource<'a>> {
    const EXPECTED_BYTE_SOURCE: &str =
        "of type string or an instance of ArrayBuffer, TypedArray, DataView, or Buffer";
    StringOrBufferSource::from_js(&cx.heap, value, None)?
        .ok_or_else(|| cx.invalid_arg_type(name, EXPECTED_BYTE_SOURCE, value))
}

fn prepare_key<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, PreparedSecretKey<'a>> {
    const EXPECTED_IKM: &str = "of type string or an instance of SecretKeyObject, ArrayBuffer, TypedArray, DataView, or Buffer";
    if let Some(key_object) = value.as_class_ref::<KeyObject>() {
        return PreparedSecretKey::from_key_object_data(&cx.heap, key_object.data().clone());
    }
    match StringOrBufferSource::from_js(&cx.heap, value, None)? {
        Some(source) => Ok(PreparedSecretKey::StringOrBuffer(source)),
        None => Err(cx.invalid_arg_type(&"ikm", EXPECTED_IKM, value)),
    }
}

fn run_hkdf<'a>(
    cx: &mut JsScope<'a>,
    digest: JsLocal<'a>,
    key: JsLocal<'a>,
    salt: JsLocal<'a>,
    info: JsLocal<'a>,
    length: JsLocal<'a>,
    callback: Option<JsLocal<'a>>,
) -> Result<'a, JsLocal<'a>> {
    let digest = cx.validate_string(digest, &"digest")?;
    let key = prepare_key(cx, key)?;
    let salt = validate_byte_source(cx, salt, &"salt")?;
    let info = validate_byte_source(cx, info, &"info")?;
    let length = cx.validate_integer(length, &"length", 0..=ArrayBuffer::MAX_SIZE as i64)? as usize;
    let info = info.to_utf8_within_max_string_length(&cx.heap)?;
    if info.len() > MAX_INFO_LENGTH {
        let received = JsLocal::number(info.len() as f64);
        drop(info);
        let range = format_args!("must not contain more than {MAX_INFO_LENGTH} bytes");
        return Err(cx.out_of_range(&"info", &range, received));
    }
    let info = info.into_owned()?;
    let callback: Option<JsLocal<'a, Callable>> =
        (callback.map(|it| cx.validate_function(it, &"callback"))).transpose()?;

    let heap = &cx.heap;
    let md = digest_by_name(heap, digest)?;
    let mut salt = salt.to_utf8_within_max_string_length(heap)?;
    check_size_int32(heap, salt.len(), "salt is too big")?;
    if length > max_output_length(md) {
        return Err(invalid_key_length(heap));
    }
    let Some(callback) = callback else {
        let mut key = key.to_byte_source(heap)?;
        let _clear = ClearErrorOnReturn::new();
        let result = derive_hkdf(
            md,
            key.copy_if_buffer()?,
            salt.copy_if_buffer()?,
            &info,
            length,
        );
        drop((key, salt));
        return Ok(HkdfJob::encode_output(cx, result)?.value);
    };
    let job = HkdfJob {
        md,
        key: key.into_secret_key(heap)?,
        salt: salt.into_owned()?,
        info,
        length,
    };
    job.schedule(cx, callback);
    Ok(JsLocal::UNDEFINED)
}

pub(crate) fn hkdf<'a>(
    cx: &mut JsScope<'a>,
    digest: JsLocal<'a>,
    key: JsLocal<'a>,
    salt: JsLocal<'a>,
    info: JsLocal<'a>,
    length: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, ()> {
    run_hkdf(cx, digest, key, salt, info, length, Some(callback)).map(|_| ())
}

pub(crate) fn hkdf_sync<'a>(
    cx: &mut JsScope<'a>,
    digest: JsLocal<'a>,
    key: JsLocal<'a>,
    salt: JsLocal<'a>,
    info: JsLocal<'a>,
    length: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    run_hkdf(cx, digest, key, salt, info, length, None)
}

#[derive(Clone, Copy)]
enum Pbkdf2OrScrypt {
    Pbkdf2 {
        md: &'static EVP_MD,
        iterations: u32,
    },
    Scrypt(ScryptParams),
}

fn to_byte_source<'h, 'a>(
    heap: &'h JsHeap<'a>,
    input: KdfInput<'a>,
) -> Result<'a, ByteSource<'h, 'a>> {
    Ok(match input {
        KdfInput::Text(text) => ByteSource::from_string_view(text)?,
        KdfInput::Buffer(buffer) => ByteSource::Buffer(buffer.bytes_guard(heap)),
    })
}

struct PasswordAndSalt<'h, 'a> {
    password: ByteSource<'h, 'a>,
    salt: ByteSource<'h, 'a>,
}

fn read_password_and_salt<'h, 'a>(
    heap: &'h JsHeap<'a>,
    password: KdfInput<'a>,
    salt: KdfInput<'a>,
) -> Result<'a, PasswordAndSalt<'h, 'a>> {
    let read = |input, too_big_message| -> Result<'a, _> {
        let bytes = to_byte_source(heap, input)?;
        check_size_int32(heap, bytes.len(), too_big_message)?;
        Ok(bytes)
    };
    Ok(PasswordAndSalt {
        password: read(password, "pass is too large")?,
        salt: read(salt, "salt is too large")?,
    })
}

impl Pbkdf2OrScrypt {
    fn from_scrypt_options<'a>(heap: &JsHeap<'a>, options: &ScryptOptions) -> Result<'a, Self> {
        const DEFAULT_N: u32 = 16384;
        const DEFAULT_R: u32 = 8;
        const DEFAULT_P: u32 = 1;
        const DEFAULT_MAXMEM: u64 = 32 << 20;
        const MESSAGE_BUFFER_SIZE: usize = 256;
        if options.n.is_some() && options.cost.is_some() {
            return Err(incompatible_option_pair(heap, "N", "cost"));
        }
        if options.r.is_some() && options.block_size.is_some() {
            return Err(incompatible_option_pair(heap, "r", "blockSize"));
        }
        if options.p.is_some() && options.parallelization.is_some() {
            return Err(incompatible_option_pair(heap, "p", "parallelization"));
        }
        let nonzero_or =
            |value: Option<u32>, default| value.filter(|&it| it != 0).unwrap_or(default);
        let params = ScryptParams {
            n: nonzero_or(options.n.or(options.cost), DEFAULT_N).into(),
            r: nonzero_or(options.r.or(options.block_size), DEFAULT_R).into(),
            p: nonzero_or(options.p.or(options.parallelization), DEFAULT_P).into(),
            max_mem: (options.maxmem.filter(|&it| it != 0)).unwrap_or(DEFAULT_MAXMEM) as usize,
        };
        let _clear = ClearErrorOnReturn::new();
        if params.is_valid() {
            return Ok(Self::Scrypt(params));
        }
        // https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/src/crypto/crypto_scrypt.cc#L95
        let mut buf = [0; MESSAGE_BUFFER_SIZE];
        let code = ErrorCode::CRYPTO_INVALID_SCRYPT_PARAMS;
        Err(match ERR_peek_last_error() {
            0 => heap.error_with_code(code, format_args!("Invalid scrypt params")),
            packed_error => heap.error_with_code(
                code,
                format_args!(
                    "Invalid scrypt params: {}",
                    bstr::BStr::new(error_string(packed_error, &mut buf))
                ),
            ),
        })
    }

    fn failure_message(self) -> &'static str {
        match self {
            Self::Pbkdf2 { .. } => "PBKDF2 derivation failed",
            Self::Scrypt(_) => "scrypt derivation failed",
        }
    }

    fn derive(self, password: &[u8], salt: &[u8], out: BorrowedCursor<'_, u8>) -> bool {
        let is_empty = out.capacity() == 0;
        match self {
            // OpenSSL rejects a zero length.
            Self::Pbkdf2 { md, iterations } => {
                !is_empty && boringssl::pbkdf2_hmac_buf(password, salt, iterations, md, out)
            }
            // Node returns an empty key.
            Self::Scrypt(params) => is_empty || params.derive(password, salt, out),
        }
    }

    fn derive_sync<'a>(
        self,
        cx: &mut JsScope<'a>,
        password: KdfInput<'a>,
        salt: KdfInput<'a>,
        keylen: u32,
    ) -> Result<'a, JsLocal<'a, BufferSource>> {
        let heap = &cx.heap;
        let PasswordAndSalt { password, salt } = read_password_and_salt(heap, password, salt)?;
        let _clear = ClearErrorOnReturn::new();
        let key = heap.create_non_moving_buffer_with(keylen as usize, |out| {
            self.derive(password.as_slice(), salt.as_slice(), out)
        })?;
        drop((password, salt));
        key.ok_or_else(|| {
            cx.crypto_error(
                &CryptoErrorStore::capture_without_primary(),
                self.failure_message(),
            )
        })
    }

    fn derive_async<'a>(
        self,
        cx: &mut JsScope<'a>,
        password: KdfInput<'a>,
        salt: KdfInput<'a>,
        keylen: u32,
        callback: JsLocal<'a, Callable>,
    ) -> Result<'a, ()> {
        let PasswordAndSalt { password, salt } = read_password_and_salt(&cx.heap, password, salt)?;
        let job = Pbkdf2OrScryptJob {
            kdf: self,
            password: password.into_owned()?,
            salt: salt.into_owned()?,
            length: keylen as usize,
        };
        job.schedule(cx, callback);
        Ok(())
    }
}

struct Pbkdf2OrScryptJob {
    kdf: Pbkdf2OrScrypt,
    password: Secret,
    salt: Secret,
    length: usize,
}

impl CryptoJob for Pbkdf2OrScryptJob {
    type Output = KdfResult;

    fn run(self, _: &dyn Fn() -> bool) -> KdfResult {
        derive_bytes(self.length, self.kdf.failure_message(), |out| {
            self.kdf.derive(&self.password, &self.salt, out)
        })
    }

    fn encode_output<'a>(cx: &mut JsScope<'a>, result: KdfResult) -> Result<'a, JobResult<'a>> {
        kdf_result_to_buffer(cx, result).map(JobResult::from)
    }
}

pub(crate) fn pbkdf2<'a>(
    cx: &mut JsScope<'a>,
    password: KdfInput<'a>,
    salt: KdfInput<'a>,
    iterations: u32,
    keylen: u32,
    digest: Text<'a>,
    callback: Option<JsLocal<'a, Callable>>,
) -> Result<'a, ()> {
    let Some(callback) = callback else {
        return Err(cx.invalid_arg_type(&"callback", "of type function", JsLocal::UNDEFINED));
    };
    let md = digest_by_name(&cx.heap, digest)?;
    let kdf = Pbkdf2OrScrypt::Pbkdf2 { md, iterations };
    kdf.derive_async(cx, password, salt, keylen, callback)
}

/// `pbkdf2(password, salt, iterations, keylen, callback)`: Node reports the digest as missing.
pub(crate) fn pbkdf2_without_digest<'a>(
    cx: &mut JsScope<'a>,
    _: KdfInput<'a>,
    _: KdfInput<'a>,
    _: u32,
    _: u32,
    _: JsLocal<'a, Callable>,
) -> Result<'a, ()> {
    Err(cx.invalid_arg_type(&"digest", "of type string", JsLocal::UNDEFINED))
}

pub(crate) fn pbkdf2_sync<'a>(
    cx: &mut JsScope<'a>,
    password: KdfInput<'a>,
    salt: KdfInput<'a>,
    iterations: u32,
    keylen: u32,
    digest: Text<'a>,
) -> Result<'a, JsLocal<'a, BufferSource>> {
    let md = digest_by_name(&cx.heap, digest)?;
    let kdf = Pbkdf2OrScrypt::Pbkdf2 { md, iterations };
    kdf.derive_sync(cx, password, salt, keylen)
}

pub(crate) fn scrypt<'a>(
    cx: &mut JsScope<'a>,
    password: KdfInput<'a>,
    salt: KdfInput<'a>,
    keylen: u32,
    options: &ScryptOptions,
    callback: JsLocal<'a, Callable>,
) -> Result<'a, ()> {
    let kdf = Pbkdf2OrScrypt::from_scrypt_options(&cx.heap, options)?;
    if keylen as usize > synthetic_allocation_limit() {
        return Err(AllocError.into());
    }
    kdf.derive_async(cx, password, salt, keylen, callback)
}

pub(crate) fn scrypt_with_defaults<'a>(
    cx: &mut JsScope<'a>,
    password: KdfInput<'a>,
    salt: KdfInput<'a>,
    keylen: u32,
    callback: JsLocal<'a, Callable>,
) -> Result<'a, ()> {
    let options = ScryptOptions::default();
    scrypt(cx, password, salt, keylen, &options, callback)
}

pub(crate) fn scrypt_sync<'a>(
    cx: &mut JsScope<'a>,
    password: KdfInput<'a>,
    salt: KdfInput<'a>,
    keylen: u32,
    options: &ScryptOptions,
) -> Result<'a, JsLocal<'a, BufferSource>> {
    Pbkdf2OrScrypt::from_scrypt_options(&cx.heap, options)?.derive_sync(cx, password, salt, keylen)
}

#[derive(Clone, Copy)]
struct Argon2Params {
    parallelism: u32,
    tag_length: u32,
    memory: u32,
    passes: u32,
    variant: rust_argon2::Variant,
}

impl Argon2Params {
    /// `variant` is a value of `kArgon2Types` of `crypto.ts`.
    fn new(parallelism: u32, tag_length: u32, memory: u32, passes: u32, variant: u8) -> Self {
        Self {
            parallelism,
            tag_length,
            memory,
            passes,
            variant: match variant {
                0 => rust_argon2::Variant::Argon2d,
                1 => rust_argon2::Variant::Argon2i,
                _ => rust_argon2::Variant::Argon2id,
            },
        }
    }

    /// rust-argon2 does not check the synthetic allocation limit.
    fn exceeds_allocation_limit(self) -> bool {
        const BYTES_PER_KIB: usize = 1024;
        let limit = synthetic_allocation_limit();
        (self.memory as usize).saturating_mul(BYTES_PER_KIB) > limit
            || self.tag_length as usize > limit
    }

    fn derive(
        self,
        message: &[u8],
        nonce: &[u8],
        secret: &[u8],
        associated_data: &[u8],
    ) -> KdfResult {
        let failed = || derivation_failed("Argon2 derivation failed");
        if self.exceeds_allocation_limit() {
            return Err(failed());
        }
        let config = rust_argon2::Config {
            ad: associated_data,
            hash_length: self.tag_length,
            lanes: self.parallelism,
            mem_cost: self.memory,
            secret,
            // As in `Bun.password`. The result depends on the lanes, not on the threads.
            thread_mode: rust_argon2::ThreadMode::Sequential,
            time_cost: self.passes,
            variant: self.variant,
            version: rust_argon2::Version::Version13,
        };
        // `checkArgon2()` validated the parameters, so only allocation can fail.
        let hash = rust_argon2::hash_raw(message, nonce, &config);
        hash.map(Secret::from).map_err(|_| failed())
    }
}

struct Argon2Job {
    params: Argon2Params,
    message: Secret,
    nonce: Secret,
    secret: Secret,
    associated_data: Secret,
}

impl CryptoJob for Argon2Job {
    type Output = KdfResult;
    const ERR_ON_SUCCESS: JSValue = JSValue::UNDEFINED;

    fn run(self, _: &dyn Fn() -> bool) -> KdfResult {
        let (message, nonce) = (&self.message, &self.nonce);
        (self.params).derive(message, nonce, &self.secret, &self.associated_data)
    }

    fn encode_output<'a>(cx: &mut JsScope<'a>, result: KdfResult) -> Result<'a, JobResult<'a>> {
        kdf_result_to_buffer(cx, result).map(JobResult::from)
    }
}

pub(crate) fn argon2<'a>(
    cx: &mut JsScope<'a>,
    message: KdfInput<'a>,
    nonce: JsBytes<'a>,
    parallelism: u32,
    tag_length: u32,
    memory: u32,
    passes: u32,
    secret: KdfInput<'a>,
    associated_data: JsBytes<'a>,
    variant: u8,
    callback: JsLocal<'a, Callable>,
) -> Result<'a, ()> {
    let heap = &cx.heap;
    let job = Argon2Job {
        params: Argon2Params::new(parallelism, tag_length, memory, passes, variant),
        message: to_byte_source(heap, message)?.into_owned()?,
        nonce: Secret::try_copy(nonce.get(heap)).ok_or(AllocError)?,
        secret: to_byte_source(heap, secret)?.into_owned()?,
        associated_data: Secret::try_copy(associated_data.get(heap)).ok_or(AllocError)?,
    };
    job.schedule(cx, callback);
    Ok(())
}

pub(crate) fn argon2_sync<'a>(
    cx: &mut JsScope<'a>,
    message: KdfInput<'a>,
    nonce: JsBytes<'a>,
    parallelism: u32,
    tag_length: u32,
    memory: u32,
    passes: u32,
    secret: KdfInput<'a>,
    associated_data: JsBytes<'a>,
    variant: u8,
) -> Result<'a, JsLocal<'a, BufferSource>> {
    let params = Argon2Params::new(parallelism, tag_length, memory, passes, variant);
    let heap = &cx.heap;
    let _clear = ClearErrorOnReturn::new();
    let result = params.derive(
        to_byte_source(heap, message)?.as_slice(),
        nonce.get(heap),
        to_byte_source(heap, secret)?.as_slice(),
        associated_data.get(heap),
    );
    kdf_result_to_buffer(cx, result)
}
