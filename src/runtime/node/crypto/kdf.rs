//! `hkdf()`, `pbkdf2()`, `scrypt()` and `argon2()`

#![forbid(unsafe_code)]

use ::argon2 as rust_argon2;
use bun_alloc::AllocError;
use bun_boringssl_sys::{
    ClearErrorOnReturn, ERR_peek_last_error, EVP_MD, ScryptParams, error_string,
};
use bun_core::SensitiveBytes;
use bun_core::vec::BorrowedCursor;
use bun_crypto::digest::{MAX_HKDF_INFO_LENGTH, max_hkdf_length};
use bun_crypto::key::SecretKey;
use bun_crypto::{ErrorQueue, OpensslError};
use bun_jsc::bindgen::{
    Callable, JsBytes, JsHeap, JsLocal, JsScope, Result, StringOrJsBytes, to_js,
};
use bun_jsc::virtual_machine::synthetic_allocation_limit;
use bun_jsc::{ArrayBuffer, ErrorCode, JSValue};
use bun_ptr::RefPtr;

use super::byte_source::{ByteSource, to_utf8};
use super::crypto_job::{CallbackArgs, CryptoJob};
use super::key_input::prepare_hkdf_key;
use super::util::{
    Buffer, Text, check_size_int32, digest_by_name, error_with_code, incompatible_option_pair,
    invalid_key_length,
};
use crate::generated_bindgen::node_crypto_binding::ScryptOptions;

type KdfResult = core::result::Result<SensitiveBytes, OpensslError>;

/// Uses `message` even if BoringSSL queued an error.
#[cold]
fn derivation_failed(message: &'static str) -> OpensslError {
    ErrorQueue::take_stack_only().with_default_message(message)
}

fn derive_bytes(
    length: usize,
    failure_message: &'static str,
    derive: impl FnOnce(BorrowedCursor<'_, u8>) -> bool,
) -> KdfResult {
    let failed = || derivation_failed(failure_message);
    let mut output = SensitiveBytes::try_with_capacity(length).map_err(|_| failed())?;
    if output.append_with(length, derive) {
        return Ok(output);
    }
    // The functions fail before they write, and zeroing would commit memory that has only been reserved.
    drop(output.into_vec());
    Err(failed())
}

fn into_buffer<'a>(result: KdfResult, cx: &mut JsScope<'a>) -> Result<'a, Buffer<'a>> {
    match result {
        Ok(bytes) => cx.heap.create_buffer_from_vec(bytes.into_vec()),
        Err(error) => Err(cx.crypto_error(&error.queue, error.default_message)),
    }
}

fn derive_hkdf(md: &EVP_MD, key: &[u8], salt: &[u8], info: &[u8], length: usize) -> KdfResult {
    // OpenSSL rejects a zero length, BoringSSL accepts it.
    derive_bytes(length, "HKDF derivation failed", |out| {
        length != 0 && md.hkdf(key, salt, info, out)
    })
}

struct HkdfJob {
    md: &'static EVP_MD,
    key: RefPtr<SecretKey>,
    salt: SensitiveBytes,
    info: SensitiveBytes,
    length: usize,
}

impl CryptoJob for HkdfJob {
    type Output = KdfResult;

    fn run(self, _: &dyn Fn() -> bool) -> KdfResult {
        derive_hkdf(self.md, &self.key, &self.salt, &self.info, self.length)
    }

    fn output_into_js<'a>(result: KdfResult, cx: &mut JsScope<'a>) -> Result<'a, CallbackArgs<'a>> {
        match result {
            Ok(bytes) => Ok((cx.heap.create_array_buffer_from_vec(bytes.into_vec())?).into()),
            Err(error) => Err(cx.crypto_error(&error.queue, error.default_message)),
        }
    }
}

fn validate_byte_source<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    name: &str,
) -> Result<'a, ByteSource<'a>> {
    const EXPECTED: &str =
        "of type string or an instance of ArrayBuffer, TypedArray, DataView, or Buffer";
    ByteSource::from_js(&cx.heap, value, JsLocal::UNDEFINED)?
        .ok_or_else(|| cx.invalid_arg_type(&name, EXPECTED, value))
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
    let key = prepare_hkdf_key(cx, key)?;
    let salt = validate_byte_source(cx, salt, "salt")?;
    let info = validate_byte_source(cx, info, "info")?;
    let length = cx.validate_integer(length, &"length", 0..=ArrayBuffer::MAX_SIZE as i64)? as usize;
    let info_length = info.read_utf8_bounded(&cx.heap)?.len();
    if info_length > MAX_HKDF_INFO_LENGTH {
        let received = to_js::f64(&cx.heap, info_length as f64)?;
        let range = format_args!("must not contain more than {MAX_HKDF_INFO_LENGTH} bytes");
        return Err(cx.out_of_range(&"info", &range, received));
    }
    let callback: Option<JsLocal<'a, Callable>> =
        (callback.map(|it| cx.validate_function(it, &"callback"))).transpose()?;

    let heap = &cx.heap;
    let md = digest_by_name(heap, digest)?;
    let mut salt = salt.read_utf8_bounded(heap)?;
    let mut info = info.read(heap)?;
    check_size_int32(heap, salt.len(), "salt is too big")?;
    if length > max_hkdf_length(md) {
        return Err(invalid_key_length(heap));
    }
    let Some(callback) = callback else {
        let mut key = key.read(heap)?;
        let _clear = ClearErrorOnReturn::new();
        let result = derive_hkdf(
            md,
            key.make_stable()?,
            salt.make_stable()?,
            info.make_stable()?,
            length,
        );
        drop((key, salt, info));
        return Ok(HkdfJob::output_into_js(result, cx)?.value);
    };
    let job = HkdfJob {
        md,
        key: key.into_secret_key(heap)?,
        salt: salt.into_owned()?,
        info: info.into_owned()?,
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
enum PasswordKdf {
    Pbkdf2 {
        md: &'static EVP_MD,
        iterations: u32,
    },
    Scrypt(ScryptParams),
}

fn copy_for_job<'a>(
    heap: &JsHeap<'a>,
    input: StringOrJsBytes<'a>,
    size_error: &str,
) -> Result<'a, SensitiveBytes> {
    match input {
        StringOrJsBytes::String(text) => {
            let utf8 = to_utf8(text.to_encoded_slice())?;
            check_size_int32(heap, utf8.len(), size_error)?;
            Ok(utf8)
        }
        StringOrJsBytes::Bytes(bytes) => {
            check_size_int32(heap, bytes.get(heap).len(), size_error)?;
            Ok(SensitiveBytes::try_copy(bytes.get(heap))?)
        }
    }
}

impl PasswordKdf {
    fn failure_message(self) -> &'static str {
        match self {
            Self::Pbkdf2 { .. } => "PBKDF2 derivation failed",
            Self::Scrypt(_) => "scrypt derivation failed",
        }
    }

    fn derive(self, password: &[u8], salt: &[u8], out: BorrowedCursor<'_, u8>) -> bool {
        let is_empty = out.capacity() == 0;
        match self {
            // As for HKDF.
            Self::Pbkdf2 { md, iterations } => {
                !is_empty && md.pbkdf2(password, salt, iterations, out)
            }
            Self::Scrypt(scrypt) => is_empty || scrypt.derive(password, salt, out),
        }
    }

    fn run_sync<'a>(
        self,
        cx: &mut JsScope<'a>,
        password: JsBytes<'a>,
        salt: JsBytes<'a>,
        keylen: u32,
    ) -> Result<'a, Buffer<'a>> {
        let heap = &cx.heap;
        let (password, salt) = (password.get(heap), salt.get(heap));
        check_size_int32(heap, password.len(), "pass is too large")?;
        check_size_int32(heap, salt.len(), "salt is too large")?;
        let _clear = ClearErrorOnReturn::new();
        heap.create_sensitive_buffer_with(keylen as usize, |out| self.derive(password, salt, out))?
            .ok_or_else(|| cx.crypto_error(&ErrorQueue::take_stack_only(), self.failure_message()))
    }

    fn schedule<'a>(
        self,
        cx: &mut JsScope<'a>,
        password: StringOrJsBytes<'a>,
        salt: StringOrJsBytes<'a>,
        keylen: u32,
        callback: JsLocal<'a, Callable>,
    ) -> Result<'a, ()> {
        let job = PasswordKdfJob {
            kdf: self,
            password: copy_for_job(&cx.heap, password, "pass is too large")?,
            salt: copy_for_job(&cx.heap, salt, "salt is too large")?,
            length: keylen as usize,
        };
        job.schedule(cx, callback);
        Ok(())
    }
}

struct PasswordKdfJob {
    kdf: PasswordKdf,
    password: SensitiveBytes,
    salt: SensitiveBytes,
    length: usize,
}

impl CryptoJob for PasswordKdfJob {
    type Output = KdfResult;

    fn run(self, _: &dyn Fn() -> bool) -> KdfResult {
        derive_bytes(self.length, self.kdf.failure_message(), |out| {
            self.kdf.derive(&self.password, &self.salt, out)
        })
    }

    fn output_into_js<'a>(result: KdfResult, cx: &mut JsScope<'a>) -> Result<'a, CallbackArgs<'a>> {
        into_buffer(result, cx).map(CallbackArgs::from)
    }
}

pub(crate) fn pbkdf2<'a>(
    cx: &mut JsScope<'a>,
    password: StringOrJsBytes<'a>,
    salt: StringOrJsBytes<'a>,
    iterations: u32,
    keylen: u32,
    digest: Text<'a>,
    callback: Option<JsLocal<'a, Callable>>,
) -> Result<'a, ()> {
    let Some(callback) = callback else {
        return Err(cx.invalid_arg_type(&"callback", "of type function", JsLocal::UNDEFINED));
    };
    let md = digest_by_name(&cx.heap, digest)?;
    let kdf = PasswordKdf::Pbkdf2 { md, iterations };
    kdf.schedule(cx, password, salt, keylen, callback)
}

/// `pbkdf2(password, salt, iterations, keylen, callback)`: Node reports the digest as missing.
pub(crate) fn pbkdf2_without_digest<'a>(
    cx: &mut JsScope<'a>,
    _: StringOrJsBytes<'a>,
    _: StringOrJsBytes<'a>,
    _: u32,
    _: u32,
    _: JsLocal<'a, Callable>,
) -> Result<'a, ()> {
    Err(cx.invalid_arg_type(&"digest", "of type string", JsLocal::UNDEFINED))
}

pub(crate) fn pbkdf2_sync<'a>(
    cx: &mut JsScope<'a>,
    password: JsBytes<'a>,
    salt: JsBytes<'a>,
    iterations: u32,
    keylen: u32,
    digest: Text<'a>,
) -> Result<'a, Buffer<'a>> {
    let md = digest_by_name(&cx.heap, digest)?;
    let kdf = PasswordKdf::Pbkdf2 { md, iterations };
    kdf.run_sync(cx, password, salt, keylen)
}

fn parse_scrypt_params<'a>(heap: &JsHeap<'a>, options: &ScryptOptions) -> Result<'a, PasswordKdf> {
    const DEFAULT_N: u32 = 16384;
    const DEFAULT_R: u32 = 8;
    const DEFAULT_P: u32 = 1;
    const DEFAULT_MAXMEM: u64 = 32 << 20;
    if options.n.is_some() && options.cost.is_some() {
        return Err(incompatible_option_pair(heap, "N", "cost"));
    }
    if options.r.is_some() && options.block_size.is_some() {
        return Err(incompatible_option_pair(heap, "r", "blockSize"));
    }
    if options.p.is_some() && options.parallelization.is_some() {
        return Err(incompatible_option_pair(heap, "p", "parallelization"));
    }
    let nonzero_or = |value: Option<u32>, default| value.filter(|&it| it != 0).unwrap_or(default);
    let scrypt = ScryptParams {
        n: nonzero_or(options.n.or(options.cost), DEFAULT_N).into(),
        r: nonzero_or(options.r.or(options.block_size), DEFAULT_R).into(),
        p: nonzero_or(options.p.or(options.parallelization), DEFAULT_P).into(),
        max_mem: (options.maxmem.filter(|&it| it != 0)).unwrap_or(DEFAULT_MAXMEM) as usize,
    };
    let _clear = ClearErrorOnReturn::new();
    if scrypt.is_valid() {
        return Ok(PasswordKdf::Scrypt(scrypt));
    }
    // https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/src/crypto/crypto_scrypt.cc#L95
    let mut buf = [0; 256];
    let code = ErrorCode::CRYPTO_INVALID_SCRYPT_PARAMS;
    Err(match ERR_peek_last_error() {
        0 => error_with_code(heap, code, "Invalid scrypt params"),
        packed_error => heap.error_with_code(
            code,
            format_args!(
                "Invalid scrypt params: {}",
                bstr::BStr::new(error_string(packed_error, &mut buf))
            ),
        ),
    })
}

pub(crate) fn scrypt<'a>(
    cx: &mut JsScope<'a>,
    password: StringOrJsBytes<'a>,
    salt: StringOrJsBytes<'a>,
    keylen: u32,
    options: &ScryptOptions,
    callback: JsLocal<'a, Callable>,
) -> Result<'a, ()> {
    let kdf = parse_scrypt_params(&cx.heap, options)?;
    if keylen as usize > synthetic_allocation_limit() {
        return Err(AllocError.into());
    }
    kdf.schedule(cx, password, salt, keylen, callback)
}

pub(crate) fn scrypt_with_defaults<'a>(
    cx: &mut JsScope<'a>,
    password: StringOrJsBytes<'a>,
    salt: StringOrJsBytes<'a>,
    keylen: u32,
    callback: JsLocal<'a, Callable>,
) -> Result<'a, ()> {
    let options = ScryptOptions::default();
    scrypt(cx, password, salt, keylen, &options, callback)
}

pub(crate) fn scrypt_sync<'a>(
    cx: &mut JsScope<'a>,
    password: JsBytes<'a>,
    salt: JsBytes<'a>,
    keylen: u32,
    options: &ScryptOptions,
) -> Result<'a, Buffer<'a>> {
    parse_scrypt_params(&cx.heap, options)?.run_sync(cx, password, salt, keylen)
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
        hash.map(SensitiveBytes::from).map_err(|_| failed())
    }
}

struct Argon2Job {
    params: Argon2Params,
    message: SensitiveBytes,
    nonce: SensitiveBytes,
    secret: SensitiveBytes,
    associated_data: SensitiveBytes,
}

impl CryptoJob for Argon2Job {
    type Output = KdfResult;
    const NO_ERROR: JSValue = JSValue::UNDEFINED;

    fn run(self, _: &dyn Fn() -> bool) -> KdfResult {
        let (message, nonce) = (&self.message, &self.nonce);
        (self.params).derive(message, nonce, &self.secret, &self.associated_data)
    }

    fn output_into_js<'a>(result: KdfResult, cx: &mut JsScope<'a>) -> Result<'a, CallbackArgs<'a>> {
        into_buffer(result, cx).map(CallbackArgs::from)
    }
}

pub(crate) fn argon2<'a>(
    cx: &mut JsScope<'a>,
    message: JsBytes<'a>,
    nonce: JsBytes<'a>,
    parallelism: u32,
    tag_length: u32,
    memory: u32,
    passes: u32,
    secret: JsBytes<'a>,
    associated_data: JsBytes<'a>,
    variant: u8,
    callback: JsLocal<'a, Callable>,
) -> Result<'a, ()> {
    let heap = &cx.heap;
    let job = Argon2Job {
        params: Argon2Params::new(parallelism, tag_length, memory, passes, variant),
        message: SensitiveBytes::try_copy(message.get(heap))?,
        nonce: SensitiveBytes::try_copy(nonce.get(heap))?,
        secret: SensitiveBytes::try_copy(secret.get(heap))?,
        associated_data: SensitiveBytes::try_copy(associated_data.get(heap))?,
    };
    job.schedule(cx, callback);
    Ok(())
}

pub(crate) fn argon2_sync<'a>(
    cx: &mut JsScope<'a>,
    message: JsBytes<'a>,
    nonce: JsBytes<'a>,
    parallelism: u32,
    tag_length: u32,
    memory: u32,
    passes: u32,
    secret: JsBytes<'a>,
    associated_data: JsBytes<'a>,
    variant: u8,
) -> Result<'a, Buffer<'a>> {
    let params = Argon2Params::new(parallelism, tag_length, memory, passes, variant);
    let heap = &cx.heap;
    let _clear = ClearErrorOnReturn::new();
    let result = params.derive(
        message.get(heap),
        nonce.get(heap),
        secret.get(heap),
        associated_data.get(heap),
    );
    into_buffer(result, cx)
}
