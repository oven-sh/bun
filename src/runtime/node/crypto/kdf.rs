//! `hkdf()`, `pbkdf2()`, `scrypt()` and `argon2()`

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_boringssl_sys::{ClearErrorOnReturn, ERR_peek_last_error, EVP_MD, Scrypt, error_string};
use bun_core::SensitiveBytes;
use bun_core::vec::BorrowedCursor;
use bun_crypto::error::Errors;
use bun_crypto::key::Secret;
use bun_jsc::ErrorCode;
use bun_jsc::bindgen::{
    BufferSource, Callable, Error, JsBytes, JsHeap, JsLocal, JsScope, Result, StringOrJsBytes,
    to_js,
};
use bun_jsc::virtual_machine::synthetic_allocation_limit;
use bun_ptr::RefPtr;

use super::arguments::{Input, Text, check_size, digest_named, error, utf8_of};
use super::key_input::input_keying_material;
use super::task::{Answer, Task};
use crate::generated_bindgen::node_crypto_binding::ScryptOptions;

struct Failure {
    message: &'static str,
    errors: Errors,
}

impl Failure {
    #[cold]
    fn new(message: &'static str) -> Self {
        let errors = Errors::take_with(0);
        Self { message, errors }
    }

    #[cold]
    fn to_js<'a>(&self, cx: &mut JsScope<'a>) -> Error<'a> {
        cx.crypto_error(&self.errors, self.message)
    }
}

type Buffer<'a> = JsLocal<'a, BufferSource>;
type Outcome = core::result::Result<SensitiveBytes, Failure>;

fn collect(
    length: usize,
    if_failed: &'static str,
    derive: impl FnOnce(BorrowedCursor<'_, u8>) -> bool,
) -> Outcome {
    let mut output =
        SensitiveBytes::try_with_capacity(length).map_err(|_| Failure::new(if_failed))?;
    if output.append_with(length, derive) {
        return Ok(output);
    }
    // They fail before they write, and zeroing would commit memory that has only been reserved.
    drop(output.into_vec());
    Err(Failure::new(if_failed))
}

fn to_buffer<'a>(outcome: Outcome, cx: &mut JsScope<'a>) -> Result<'a, Buffer<'a>> {
    match outcome {
        Ok(output) => cx.heap.create_buffer_from_vec(output.into_vec()),
        Err(failure) => Err(failure.to_js(cx)),
    }
}

fn derive_hkdf(md: &EVP_MD, [key, salt, info]: [&[u8]; 3], length: usize) -> Outcome {
    // OpenSSL refuses to derive nothing.
    collect(length, "HKDF derivation failed", |out| {
        length != 0 && md.hkdf(key, salt, info, out)
    })
}

struct Hkdf {
    md: &'static EVP_MD,
    key: RefPtr<Secret>,
    salt: SensitiveBytes,
    info: SensitiveBytes,
    length: usize,
}

impl Task for Hkdf {
    type Outcome = Outcome;

    fn run(self, _: &dyn Fn() -> bool) -> Outcome {
        derive_hkdf(self.md, [&self.key, &self.salt, &self.info], self.length)
    }

    fn to_js<'a>(outcome: Outcome, cx: &mut JsScope<'a>) -> Result<'a, Answer<'a>> {
        let heap = &cx.heap;
        match outcome {
            Ok(output) => Ok(heap.create_array_buffer_from_vec(output.into_vec())?.into()),
            Err(failure) => Err(failure.to_js(cx)),
        }
    }
}

fn run_hkdf<'a>(
    cx: &mut JsScope<'a>,
    [digest, key, salt, info, length]: [JsLocal<'a>; 5],
    callback: Option<JsLocal<'a>>,
) -> Result<'a, JsLocal<'a>> {
    const EXPECTED: &str =
        "of type string or an instance of ArrayBuffer, TypedArray, DataView, or Buffer";
    const LONGEST_INFO: usize = 1024;
    let digest = cx.validate_string(digest, &"digest")?;
    let key = input_keying_material(cx, key)?;
    let mut input = |value, name: &str| {
        Input::of(&cx.heap, value, JsLocal::UNDEFINED)?
            .ok_or_else(|| cx.invalid_arg_type(&name, EXPECTED, value))
    };
    let (salt, info) = (input(salt, "salt")?, input(info, "info")?);
    let longest = bun_jsc::ArrayBuffer::MAX_SIZE as i64;
    let length = cx.validate_integer(length, &"length", 0..=longest)? as usize;
    let info_length = info.read_within_string_limit(&cx.heap)?.len();
    if info_length > LONGEST_INFO {
        let received = to_js::f64(&cx.heap, info_length as f64)?;
        return Err(cx.out_of_range(&"info", &"must not contain more than 1024 bytes", received));
    }
    let callback: Option<JsLocal<'a, Callable>> =
        (callback.map(|it| cx.validate_function(it, &"callback"))).transpose()?;

    let heap = &cx.heap;
    let md = digest_named(heap, digest)?;
    let (mut salt, mut info) = (salt.read_within_string_limit(heap)?, info.read(heap)?);
    check_size(heap, salt.len(), "salt")?;
    if length > bun_crypto::digest::max_hkdf_length(md) {
        return Err(error(
            heap,
            ErrorCode::CRYPTO_INVALID_KEYLEN,
            "Invalid key length",
        ));
    }
    let Some(callback) = callback else {
        let (mut key, _clear) = (key.read(heap)?, ClearErrorOnReturn::enter());
        let outcome = derive_hkdf(md, [key.stable()?, salt.stable()?, info.stable()?], length);
        drop((key, salt, info));
        return Ok(Hkdf::to_js(outcome, cx)?.0);
    };
    let task = Hkdf {
        md,
        key: key.into_shared(heap)?,
        salt: salt.into_owned()?,
        info: info.into_owned()?,
        length,
    };
    task.schedule(cx, callback);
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
    run_hkdf(cx, [digest, key, salt, info, length], Some(callback)).map(|_| ())
}

pub(crate) fn hkdf_sync<'a>(
    cx: &mut JsScope<'a>,
    digest: JsLocal<'a>,
    key: JsLocal<'a>,
    salt: JsLocal<'a>,
    info: JsLocal<'a>,
    length: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    run_hkdf(cx, [digest, key, salt, info, length], None)
}

#[derive(Clone, Copy)]
enum Stretching {
    Pbkdf2(&'static EVP_MD, u32),
    Scrypt(Scrypt),
}

fn check_not_too_large<'a>(heap: &JsHeap<'a>, len: usize, name: &str) -> Result<'a, ()> {
    if i32::try_from(len).is_ok() {
        return Ok(());
    }
    Err(heap.error_with_code(ErrorCode::OUT_OF_RANGE, format_args!("{name} is too large")))
}

fn copy<'a>(
    heap: &JsHeap<'a>,
    input: StringOrJsBytes<'a>,
    name: &str,
) -> Result<'a, SensitiveBytes> {
    match input {
        StringOrJsBytes::String(text) => {
            let utf8 = utf8_of(text.to_encoded_slice())?;
            check_not_too_large(heap, utf8.len(), name)?;
            Ok(utf8)
        }
        StringOrJsBytes::Bytes(bytes) => {
            check_not_too_large(heap, bytes.get(heap).len(), name)?;
            Ok(SensitiveBytes::try_copy(bytes.get(heap))?)
        }
    }
}

impl Stretching {
    fn if_failed(self) -> &'static str {
        match self {
            Self::Pbkdf2(..) => "PBKDF2 derivation failed",
            Self::Scrypt(_) => "scrypt derivation failed",
        }
    }

    fn derive(self, password: &[u8], salt: &[u8], out: BorrowedCursor<'_, u8>) -> bool {
        let is_empty = out.capacity() == 0;
        match self {
            // OpenSSL refuses to derive nothing.
            Self::Pbkdf2(md, iterations) => !is_empty && md.pbkdf2(password, salt, iterations, out),
            Self::Scrypt(scrypt) => is_empty || scrypt.derive(password, salt, out),
        }
    }

    fn run_now<'a>(
        self,
        cx: &mut JsScope<'a>,
        password: JsBytes<'a>,
        salt: JsBytes<'a>,
        length: u32,
    ) -> Result<'a, Buffer<'a>> {
        let heap = &cx.heap;
        let (password, salt) = (password.get(heap), salt.get(heap));
        check_not_too_large(heap, password.len(), "pass")?;
        check_not_too_large(heap, salt.len(), "salt")?;
        let _clear = ClearErrorOnReturn::enter();
        heap.create_buffer_with(length as usize, |out| self.derive(password, salt, out))?
            .ok_or_else(|| Failure::new(self.if_failed()).to_js(cx))
    }

    fn schedule<'a>(
        self,
        cx: &mut JsScope<'a>,
        password: StringOrJsBytes<'a>,
        salt: StringOrJsBytes<'a>,
        length: u32,
        callback: JsLocal<'a, Callable>,
    ) -> Result<'a, ()> {
        let task = Stretch {
            function: self,
            password: copy(&cx.heap, password, "pass")?,
            salt: copy(&cx.heap, salt, "salt")?,
            length: length as usize,
        };
        task.schedule(cx, callback);
        Ok(())
    }
}

struct Stretch {
    function: Stretching,
    password: SensitiveBytes,
    salt: SensitiveBytes,
    length: usize,
}

impl Task for Stretch {
    type Outcome = Outcome;

    fn run(self, _: &dyn Fn() -> bool) -> Outcome {
        collect(self.length, self.function.if_failed(), |out| {
            self.function.derive(&self.password, &self.salt, out)
        })
    }

    fn to_js<'a>(outcome: Outcome, cx: &mut JsScope<'a>) -> Result<'a, Answer<'a>> {
        to_buffer(outcome, cx).map(Answer::from)
    }
}

pub(crate) fn pbkdf2<'a>(
    cx: &mut JsScope<'a>,
    password: StringOrJsBytes<'a>,
    salt: StringOrJsBytes<'a>,
    iterations: u32,
    length: u32,
    digest: Text<'a>,
    callback: Option<JsLocal<'a, Callable>>,
) -> Result<'a, ()> {
    let Some(callback) = callback else {
        return Err(cx.invalid_arg_type(&"callback", "of type function", JsLocal::UNDEFINED));
    };
    let function = Stretching::Pbkdf2(digest_named(&cx.heap, digest)?, iterations);
    function.schedule(cx, password, salt, length, callback)
}

/// `pbkdf2(password, salt, iterations, keylen, callback)`: as in Node, the digest is what is missing.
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
    length: u32,
    digest: Text<'a>,
) -> Result<'a, Buffer<'a>> {
    let function = Stretching::Pbkdf2(digest_named(&cx.heap, digest)?, iterations);
    function.run_now(cx, password, salt, length)
}

fn scrypt_parameters<'a>(heap: &JsHeap<'a>, options: &ScryptOptions) -> Result<'a, Stretching> {
    let either = |[(name, value), (alias, other)]: [(&str, Option<u32>); 2], default| {
        if value.is_some() && other.is_some() {
            return Err(heap.error_with_code(
                ErrorCode::INCOMPATIBLE_OPTION_PAIR,
                format_args!(
                    "Option \"{name}\" cannot be used in combination with option \"{alias}\""
                ),
            ));
        }
        Ok(value
            .or(other)
            .filter(|&it| it != 0)
            .map_or(default, u64::from))
    };
    let scrypt = Scrypt {
        n: either([("N", options.n), ("cost", options.cost)], 16384)?,
        r: either([("r", options.r), ("blockSize", options.block_size)], 8)?,
        p: either(
            [
                ("p", options.p),
                ("parallelization", options.parallelization),
            ],
            1,
        )?,
        max_memory: (options.maxmem.filter(|&it| it != 0)).map_or(32 << 20, |it| it as usize),
    };
    let _clear = ClearErrorOnReturn::enter();
    if scrypt.is_valid() {
        return Ok(Stretching::Scrypt(scrypt));
    }
    let code = ErrorCode::CRYPTO_INVALID_SCRYPT_PARAMS;
    Err(match ERR_peek_last_error() {
        0 => error(heap, code, "Invalid scrypt params"),
        reason => heap.error_with_code(
            code,
            format_args!(
                "Invalid scrypt params: {}",
                bstr::BStr::new(error_string(reason, &mut [0; 256]))
            ),
        ),
    })
}

pub(crate) fn scrypt<'a>(
    cx: &mut JsScope<'a>,
    password: StringOrJsBytes<'a>,
    salt: StringOrJsBytes<'a>,
    length: u32,
    options: &ScryptOptions,
    callback: JsLocal<'a, Callable>,
) -> Result<'a, ()> {
    let function = scrypt_parameters(&cx.heap, options)?;
    if length as usize > synthetic_allocation_limit() {
        return Err(AllocError.into());
    }
    function.schedule(cx, password, salt, length, callback)
}

pub(crate) fn scrypt_with_defaults<'a>(
    cx: &mut JsScope<'a>,
    password: StringOrJsBytes<'a>,
    salt: StringOrJsBytes<'a>,
    length: u32,
    callback: JsLocal<'a, Callable>,
) -> Result<'a, ()> {
    let options = ScryptOptions::default();
    scrypt(cx, password, salt, length, &options, callback)
}

pub(crate) fn scrypt_sync<'a>(
    cx: &mut JsScope<'a>,
    password: JsBytes<'a>,
    salt: JsBytes<'a>,
    length: u32,
    options: &ScryptOptions,
) -> Result<'a, Buffer<'a>> {
    scrypt_parameters(&cx.heap, options)?.run_now(cx, password, salt, length)
}

#[derive(Clone, Copy)]
struct Argon2Parameters {
    parallelism: u32,
    tag_length: u32,
    memory: u32,
    passes: u32,
    /// `kArgon2Types` of `crypto.ts`.
    variant: u8,
}

impl Argon2Parameters {
    fn derive(self, [message, nonce, secret, associated_data]: [&[u8]; 4]) -> Outcome {
        let failure = || Failure::new("Argon2 derivation failed");
        let limit = synthetic_allocation_limit();
        if (self.memory as usize).saturating_mul(1024) > limit || self.tag_length as usize > limit {
            return Err(failure());
        }
        let config = ::argon2::Config {
            ad: associated_data,
            hash_length: self.tag_length,
            lanes: self.parallelism,
            mem_cost: self.memory,
            secret,
            thread_mode: ::argon2::ThreadMode::Sequential,
            time_cost: self.passes,
            variant: match self.variant {
                0 => ::argon2::Variant::Argon2d,
                1 => ::argon2::Variant::Argon2i,
                _ => ::argon2::Variant::Argon2id,
            },
            version: ::argon2::Version::Version13,
        };
        // `checkArgon2()` has refused what this refuses, so it fails for want of memory.
        let hash = ::argon2::hash_raw(message, nonce, &config);
        hash.map(SensitiveBytes::from).map_err(|_| failure())
    }
}

struct Argon2(Argon2Parameters, [SensitiveBytes; 4]);

impl Task for Argon2 {
    type Outcome = Outcome;
    const NO_ERROR: bun_jsc::JSValue = bun_jsc::JSValue::UNDEFINED;

    fn run(self, _: &dyn Fn() -> bool) -> Outcome {
        self.0.derive(self.1.each_ref().map(|it| &**it))
    }

    fn to_js<'a>(outcome: Outcome, cx: &mut JsScope<'a>) -> Result<'a, Answer<'a>> {
        to_buffer(outcome, cx).map(Answer::from)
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
    let parameters = Argon2Parameters {
        parallelism,
        tag_length,
        memory,
        passes,
        variant,
    };
    let copy = |bytes: JsBytes<'a>| SensitiveBytes::try_copy(bytes.get(&cx.heap));
    let inputs = [
        copy(message)?,
        copy(nonce)?,
        copy(secret)?,
        copy(associated_data)?,
    ];
    Argon2(parameters, inputs).schedule(cx, callback);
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
    let parameters = Argon2Parameters {
        parallelism,
        tag_length,
        memory,
        passes,
        variant,
    };
    let _clear = ClearErrorOnReturn::enter();
    let inputs = [message, nonce, secret, associated_data].map(|it| it.get(&cx.heap));
    to_buffer(parameters.derive(inputs), cx)
}
