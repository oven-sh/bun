//! The handles of `Sign` and `Verify`, `crypto.sign()` and `crypto.verify()`.

#![forbid(unsafe_code)]

use core::sync::atomic::{AtomicUsize, Ordering};

use bun_boringssl_sys::{ClearErrorOnReturn, DigestCtx, EVP_MD, EVP_PKEY, OwnedEvpPkey};
use bun_core::SensitiveBytes;
use bun_crypto::sign::{
    self, MAX_CONTEXT_STRING_LENGTH, MessageSignOptions, RsaSignOptions, SignDigestError, SignMode,
};
use bun_crypto::{CryptoErrorStore, digest};
use bun_jsc::bindgen::{BufferSource, Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{ErrorCode, JSArrayBufferView, JSObject, JsCell};

use super::byte_source::{CalledFrom, StringOrBufferSource, get_array_buffer_or_view};
use super::crypto_job::{CryptoJob, JobResult};
use super::key_input::{self, KeyInputContext, PreparedAsymmetricKey};
use super::string_bytes::encode_with_encoding_value;
use super::util::{
    EXPECTED_ARRAY_BUFFER_VIEW, Text, check_size_int32, digest_by_name, find_one_of,
    get_named_or_undefined, operation_failed, take_crypto_error_or,
};

#[cold]
fn key_required<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    let message = format_args!("No key provided to sign");
    heap.error_with_code(ErrorCode::CRYPTO_SIGN_KEY_REQUIRED, message)
}

#[cold]
fn not_initialized<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    heap.error_with_code(
        ErrorCode::CRYPTO_INVALID_STATE,
        format_args!("Not initialised"),
    )
}

#[cold]
fn signature_error<'a>(cx: &mut JsScope<'a>, error: SignDigestError) -> Error<'a> {
    take_crypto_error_or(cx, &error.to_string())
}

#[derive(Clone, Copy, Default)]
enum DsaEncoding {
    #[default]
    Der,
    P1363,
}

impl DsaEncoding {
    /// `None` unless the signature has to be converted.
    fn p1363_bytes_of_rs(self, key: &EVP_PKEY) -> Option<usize> {
        match self {
            Self::Der => None,
            Self::P1363 => sign::bytes_of_rs(key),
        }
    }
}

fn get_int_option<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
    key: &'static str,
) -> Result<'a, Option<i32>> {
    let value = options.get_named(cx, key)?;
    if value.is_undefined() {
        return Ok(None);
    }
    match value.to_js().get_number() {
        Some(number) if f64::from(number as i32) == number => Ok(Some(number as i32)),
        _ => Err(cx.invalid_arg_value(&format_args!("options.{key}"), value)),
    }
}

/// Read from the `key` argument.
#[derive(Clone, Copy, Default)]
struct SigningOptions {
    rsa_options: RsaSignOptions,
    dsa_encoding: DsaEncoding,
}

impl SigningOptions {
    fn from_js<'a>(cx: &mut JsScope<'a>, key: JsLocal<'a>) -> Result<'a, Self> {
        const DSA_ENCODINGS: [(&str, DsaEncoding); 2] = [
            ("der", DsaEncoding::Der),
            ("ieee-p1363", DsaEncoding::P1363),
        ];
        let Some(key) = key.downcast::<JSObject>() else {
            return Ok(Self::default());
        };
        let rsa_options = RsaSignOptions {
            padding: get_int_option(cx, key, "padding")?,
            salt_length: get_int_option(cx, key, "saltLength")?,
        };
        let dsa_encoding = key.get_named(cx, "dsaEncoding")?;
        let dsa_encoding = match find_one_of(&cx.heap, dsa_encoding, &DSA_ENCODINGS)? {
            Some(dsa_encoding) => dsa_encoding,
            None if dsa_encoding.is_undefined() => DsaEncoding::Der,
            None => return Err(cx.invalid_arg_value(&"options.dsaEncoding", dsa_encoding)),
        };
        Ok(Self {
            rsa_options,
            dsa_encoding,
        })
    }
}

fn reject_one_shot_key<'a>(heap: &JsHeap<'a>, key: &EVP_PKEY) -> Result<'a, ()> {
    if sign::is_one_shot(key) {
        let message = format_args!("Unsupported crypto operation");
        return Err(heap.error_with_code(ErrorCode::CRYPTO_UNSUPPORTED_OPERATION, message));
    }
    Ok(())
}

/// The `rustTarget` of `Sign` and `Verify`, so it has the methods of both.
pub(crate) struct SignBase {
    ctx: JsCell<Option<DigestCtx>>,
    estimated_size: AtomicUsize,
}

pub(crate) struct Sign(SignBase);

impl core::ops::Deref for Sign {
    type Target = SignBase;

    fn deref(&self) -> &SignBase {
        &self.0
    }
}

pub(crate) struct Verify(SignBase);

impl core::ops::Deref for Verify {
    type Target = SignBase;

    fn deref(&self) -> &SignBase {
        &self.0
    }
}

impl SignBase {
    fn new<'a>(heap: &JsHeap<'a>, algorithm: Text<'a>) -> Result<'a, Self> {
        match algorithm.with_first_characters(heap, digest::by_name)? {
            Some(md) => Ok(Self {
                ctx: JsCell::new(Some(DigestCtx::new(md))),
                estimated_size: AtomicUsize::new(DigestCtx::ESTIMATED_SIZE),
            }),
            None => {
                let message = format_args!("Invalid digest");
                Err(heap.error_with_code(ErrorCode::CRYPTO_INVALID_DIGEST, message))
            }
        }
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.estimated_size.load(Ordering::Relaxed)
    }

    pub(crate) fn update<'a>(
        &self,
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let data =
            StringOrBufferSource::from_update_args(cx, data, encoding, CalledFrom::PublicMethod)?;
        if self.ctx.get().is_none() {
            return Err(not_initialized(&cx.heap));
        }
        let mut result = Ok(());
        data.for_each_chunk(&cx.heap, |chunk| {
            result = check_size_int32(&cx.heap, chunk.len(), "data is too long");
            if result.is_ok() {
                self.ctx.with_mut(|ctx| {
                    if let Some(ctx) = ctx {
                        ctx.update(chunk.into());
                    }
                });
            }
        })?;
        result
    }

    fn take_ctx<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, DigestCtx> {
        self.estimated_size.store(0, Ordering::Relaxed);
        self.ctx.take().ok_or_else(|| not_initialized(heap))
    }

    pub(crate) fn construct_sign<'a>(heap: &JsHeap<'a>, algorithm: Text<'a>) -> Result<'a, Sign> {
        Self::new(heap, algorithm).map(Sign)
    }

    pub(crate) fn sign<'a>(
        &self,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        if !key.to_boolean() {
            return Err(key_required(&cx.heap));
        }
        let key_context = KeyInputContext::ConsumePrivate;
        let prepared = PreparedAsymmetricKey::from_js(cx, key, key_context, "privateKey")?;
        let options = SigningOptions::from_js(cx, key)?;
        let key = prepared.into_asymmetric_key(cx)?;
        reject_one_shot_key(&cx.heap, &key)?;
        let signature = {
            let _clear = ClearErrorOnReturn::new();
            let signature = sign::sign_digest(&key, options.rsa_options, self.take_ctx(&cx.heap)?)
                .map_err(|error| signature_error(cx, error))?;
            match options.dsa_encoding.p1363_bytes_of_rs(&key) {
                Some(bytes_of_rs) => {
                    sign::der_to_p1363(&signature, bytes_of_rs).ok_or_else(|| {
                        (cx.heap).type_error(format_args!("Failed to convert signature format"))
                    })?
                }
                None => signature,
            }
        };
        encode_with_encoding_value(cx, &signature, encoding)
    }

    pub(crate) fn construct_verify<'a>(
        heap: &JsHeap<'a>,
        algorithm: Text<'a>,
    ) -> Result<'a, Verify> {
        Self::new(heap, algorithm).map(Verify)
    }

    pub(crate) fn verify<'a>(
        &self,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        signature: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, bool> {
        let prepared =
            PreparedAsymmetricKey::from_js(cx, key, KeyInputContext::ConsumePublic, "key")?;
        let options = SigningOptions::from_js(cx, key)?;
        let signature =
            get_array_buffer_or_view(cx, signature, &"signature", encoding.as_string())?
                .throw_if_detached(&cx.heap)?;
        let key = prepared.into_asymmetric_key(cx)?;
        reject_one_shot_key(&cx.heap, &key)?;

        let _clear = ClearErrorOnReturn::new();
        let is_valid = {
            let heap = &cx.heap;
            let signature = signature.to_byte_source(heap)?;
            let mut signature = signature.as_slice();
            let der;
            if let Some(bytes_of_rs) = options.dsa_encoding.p1363_bytes_of_rs(&key) {
                der = sign::p1363_to_der(signature, bytes_of_rs)
                    .ok_or_else(|| operation_failed(heap, "Malformed signature"))?;
                signature = &der;
            }
            sign::verify_digest(&key, options.rsa_options, signature, self.take_ctx(heap)?)
        };
        is_valid.map_err(|error| signature_error(cx, error))
    }
}

struct SignConfiguration {
    mode: SignMode,
    key: OwnedEvpPkey,
    md: Option<&'static EVP_MD>,
    options: SigningOptions,
}

enum SignOutput {
    Signature(Vec<u8>),
    VerifyResult(bool),
}

enum SignJobError {
    ContextUnsupported,
    Failed(SignMode, CryptoErrorStore),
}

impl SignConfiguration {
    fn sign_or_verify(
        &self,
        data: &[u8],
        context_string: &[u8],
        signature: &[u8],
    ) -> core::result::Result<SignOutput, SignJobError> {
        if !context_string.is_empty() && !sign::supports_context_string(&self.key) {
            return Err(SignJobError::ContextUnsupported);
        }
        let message_options = MessageSignOptions {
            md: self.md,
            rsa_options: self.options.rsa_options,
            context: context_string,
        };
        let output = match (
            self.mode,
            self.options.dsa_encoding.p1363_bytes_of_rs(&self.key),
        ) {
            (SignMode::Sign, bytes_of_rs) => sign::sign_message(&self.key, message_options, data)
                .and_then(|signature| match bytes_of_rs {
                    Some(bytes_of_rs) => sign::der_to_p1363(&signature, bytes_of_rs),
                    None => Some(signature),
                })
                .map(SignOutput::Signature),
            (SignMode::Verify, None) => {
                sign::verify_message(&self.key, message_options, signature, data)
                    .map(SignOutput::VerifyResult)
            }
            (SignMode::Verify, Some(bytes_of_rs)) => {
                // A malformed signature is `false` here, while `Verify` throws.
                let der = sign::p1363_to_der(signature, bytes_of_rs);
                let der = der.as_deref().unwrap_or_default();
                sign::verify_message(&self.key, message_options, der, data)
                    .map(SignOutput::VerifyResult)
            }
        };
        output.ok_or_else(|| SignJobError::Failed(self.mode, CryptoErrorStore::capture()))
    }
}

struct SignJob {
    params: SignConfiguration,
    data: SensitiveBytes,
    context_string: SensitiveBytes,
    signature: SensitiveBytes,
}

impl CryptoJob for SignJob {
    type Output = core::result::Result<SignOutput, SignJobError>;

    fn run(self, _: &dyn Fn() -> bool) -> Self::Output {
        (self.params).sign_or_verify(&self.data, &self.context_string, &self.signature)
    }

    fn encode_output<'a>(cx: &mut JsScope<'a>, output: Self::Output) -> Result<'a, JobResult<'a>> {
        let heap = &cx.heap;
        match output {
            Ok(SignOutput::Signature(signature)) => Ok(heap.create_buffer(&signature)?.into()),
            Ok(SignOutput::VerifyResult(is_valid)) => Ok(JsLocal::boolean(is_valid).into()),
            Err(SignJobError::ContextUnsupported) => {
                Err(operation_failed(heap, "Context parameter is unsupported"))
            }
            Err(SignJobError::Failed(SignMode::Sign, errors)) => {
                Err(cx.crypto_error(&errors, "sign operation failed"))
            }
            Err(SignJobError::Failed(SignMode::Verify, errors)) => {
                Err(cx.crypto_error(&errors, "verify operation failed"))
            }
        }
    }
}

fn sign_or_verify_one_shot<'a>(
    cx: &mut JsScope<'a>,
    mode: SignMode,
    algorithm: JsLocal<'a>,
    data: JsLocal<'a>,
    key: JsLocal<'a>,
    signature: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    let algorithm = if algorithm.is_undefined_or_null() {
        None
    } else {
        Some(cx.validate_string(algorithm, &"algorithm")?)
    };
    let callback = cx.validate_optional_function(callback, &"callback")?;
    let data = get_array_buffer_or_view(cx, data, &"data", None)?;
    if matches!(mode, SignMode::Sign) && !key.to_boolean() {
        return Err(key_required(&cx.heap));
    }
    let mut options = SigningOptions::from_js(cx, key)?;
    // A negative padding is the default: https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/src/crypto/crypto_sig.cc#L679
    options.rsa_options.padding = options.rsa_options.padding.filter(|&it| it >= 0);
    let context_string = get_named_or_undefined(cx, key.downcast(), "context")?;
    let context_string = match context_string.downcast::<JSArrayBufferView>() {
        None if !context_string.is_undefined() => {
            return Err(cx.invalid_arg_type(
                &"options.context",
                EXPECTED_ARRAY_BUFFER_VIEW,
                context_string,
            ));
        }
        view => view.map(|it| StringOrBufferSource::from(it.upcast::<BufferSource>())),
    };
    let (signature, key_context) = match mode {
        SignMode::Sign => (SensitiveBytes::default(), KeyInputContext::ConsumePrivate),
        SignMode::Verify => {
            let signature = get_array_buffer_or_view(cx, signature, &"signature", None)?;
            let signature =
                signature.check_size_int32_and_copy(&cx.heap, "signature is too big")?;
            (signature, KeyInputContext::ConsumePublic)
        }
    };
    let key = key_input::parse_asymmetric_key(cx, key, key_context, "key")?;

    let heap = &cx.heap;
    let mut data = data.to_byte_source(heap)?;
    let mut context_string = StringOrBufferSource::to_byte_source_or_empty(context_string, heap)?;
    check_size_int32(heap, data.len(), "data is too big")?;
    let md = match algorithm {
        Some(algorithm) => Some(digest_by_name(heap, algorithm)?),
        None => sign::default_digest(&key),
    };
    if context_string.len() > MAX_CONTEXT_STRING_LENGTH {
        let message =
            format_args!("context string must be at most {MAX_CONTEXT_STRING_LENGTH} bytes");
        return Err(heap.error_with_code(ErrorCode::OUT_OF_RANGE, message));
    }
    let params = SignConfiguration {
        mode,
        key,
        md,
        options,
    };
    if let Some(callback) = callback {
        let job = SignJob {
            params,
            data: data.into_owned()?,
            context_string: context_string.into_owned()?,
            signature,
        };
        job.schedule(cx, callback);
        return Ok(JsLocal::UNDEFINED);
    }
    let _clear = ClearErrorOnReturn::new();
    let output = params.sign_or_verify(
        data.copy_if_buffer()?,
        context_string.copy_if_buffer()?,
        &signature,
    );
    drop((data, context_string));
    Ok(SignJob::encode_output(cx, output)?.value)
}

pub(crate) fn sign_one_shot<'a>(
    cx: &mut JsScope<'a>,
    algorithm: JsLocal<'a>,
    data: JsLocal<'a>,
    key: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    let signature = JsLocal::UNDEFINED;
    sign_or_verify_one_shot(
        cx,
        SignMode::Sign,
        algorithm,
        data,
        key,
        signature,
        callback,
    )
}

pub(crate) fn verify_one_shot<'a>(
    cx: &mut JsScope<'a>,
    algorithm: JsLocal<'a>,
    data: JsLocal<'a>,
    key: JsLocal<'a>,
    signature: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    sign_or_verify_one_shot(
        cx,
        SignMode::Verify,
        algorithm,
        data,
        key,
        signature,
        callback,
    )
}
