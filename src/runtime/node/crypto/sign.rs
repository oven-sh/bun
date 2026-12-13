//! The handles of `Sign` and `Verify`, `crypto.sign()` and `crypto.verify()`.

#![forbid(unsafe_code)]

use bun_boringssl_sys::{ClearErrorOnReturn, DigestCtx, EVP_MD, OwnedEvpPkey};
use bun_core::SensitiveBytes;
use bun_crypto::sign::{self, MAX_CONTEXT_LENGTH, MessageOptions, RsaSignOptions, SignMode};
use bun_crypto::{ErrorQueue, SignatureError, digest};
use bun_jsc::bindgen::{BufferSource, Error, JsHeap, JsLocal, JsScope, Result, to_js};
use bun_jsc::{ErrorCode, JSArrayBufferView, JSObject};

use super::arguments::{
    EXPECTED_VIEW, check_not_too_big, check_not_too_long, digest_by_name, encode_as,
    error_with_code, get_int_option, get_option, lookup_keyword, operation_failed,
    take_crypto_error_or, validate_optional_callback,
};
use super::byte_source::{ByteSource, Caller};
use super::cell::TakeCell;
use super::crypto_job::{CallbackArgs, CryptoJob};
use super::key_input::{self, KeyInputContext, PreparedAsymmetricKey};

#[cold]
fn key_required<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    let message = "No key provided to sign";
    error_with_code(heap, ErrorCode::CRYPTO_SIGN_KEY_REQUIRED, message)
}

#[cold]
fn not_initialized<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    error_with_code(heap, ErrorCode::CRYPTO_INVALID_STATE, "Not initialised")
}

#[cold]
fn signature_error<'a>(cx: &mut JsScope<'a>, error: SignatureError) -> Error<'a> {
    take_crypto_error_or(cx, &error.to_string())
}

#[derive(Clone, Copy, Default)]
enum DsaEncoding {
    #[default]
    Der,
    P1363,
}

/// Read from the `key` argument.
#[derive(Clone, Copy, Default)]
struct SignOptions {
    rsa: RsaSignOptions,
    dsa_encoding: DsaEncoding,
}

impl SignOptions {
    fn from_js<'a>(cx: &mut JsScope<'a>, key: JsLocal<'a>) -> Result<'a, Self> {
        const DSA_ENCODINGS: [(&str, DsaEncoding); 2] = [
            ("der", DsaEncoding::Der),
            ("ieee-p1363", DsaEncoding::P1363),
        ];
        let Some(key) = key.downcast::<JSObject>() else {
            return Ok(Self::default());
        };
        let rsa = RsaSignOptions {
            padding: get_int_option(cx, key, "padding")?,
            salt_length: get_int_option(cx, key, "saltLength")?,
        };
        let dsa_encoding = key.get_named(cx, "dsaEncoding")?;
        let dsa_encoding = match lookup_keyword(&cx.heap, dsa_encoding, &DSA_ENCODINGS)? {
            Some(dsa_encoding) => dsa_encoding,
            None if dsa_encoding.is_undefined() => DsaEncoding::Der,
            None => return Err(cx.invalid_arg_value(&"options.dsaEncoding", dsa_encoding)),
        };
        Ok(Self { rsa, dsa_encoding })
    }

    /// `None` unless the signature has to be converted.
    fn bytes_of_rs(self, key: &OwnedEvpPkey) -> Option<usize> {
        match self.dsa_encoding {
            DsaEncoding::Der => None,
            DsaEncoding::P1363 => sign::bytes_of_rs(key),
        }
    }
}

/// https://github.com/nodejs/node/blob/v26.12.1/src/crypto/crypto_sig.cc#L530-L607
fn load_streaming_key<'a>(
    cx: &mut JsScope<'a>,
    key: PreparedAsymmetricKey<'a>,
) -> Result<'a, OwnedEvpPkey> {
    let key = key.load(cx)?;
    if sign::is_one_shot(&key) {
        let code = ErrorCode::CRYPTO_UNSUPPORTED_OPERATION;
        return Err(error_with_code(
            &cx.heap,
            code,
            "Unsupported crypto operation",
        ));
    }
    Ok(key)
}

/// What `Sign` and `Verify` have in common.
pub(crate) struct SignBase(TakeCell<DigestCtx>);

impl SignBase {
    fn new<'a>(cx: &mut JsScope<'a>, algorithm: JsLocal<'a>) -> Result<'a, Self> {
        let algorithm = cx.validate_string(algorithm, &"algorithm")?;
        match algorithm.lookup(&cx.heap, digest::by_name)? {
            Some(md) => Ok(Self(TakeCell::new(DigestCtx::new(md)))),
            None => {
                let code = ErrorCode::CRYPTO_INVALID_DIGEST;
                Err(error_with_code(&cx.heap, code, "Invalid digest"))
            }
        }
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.0.estimated_size(DigestCtx::HEAP_SIZE)
    }

    pub(crate) fn update<'a>(
        &self,
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let data = ByteSource::from_update_args(cx, data, encoding, Caller::Method)?;
        if !self.0.is_some() {
            return Err(not_initialized(&cx.heap));
        }
        let mut result = Ok(());
        data.for_each_chunk(&cx.heap, |chunk| {
            result = check_not_too_long(&cx.heap, chunk.len(), "data").map(|()| {
                self.0.with_mut(&cx.heap, |context| context.update(chunk));
            });
        })?;
        result
    }

    fn take_context<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, DigestCtx> {
        self.0.take().ok_or_else(|| not_initialized(heap))
    }
}

pub(crate) struct Sign(SignBase);

impl core::ops::Deref for Sign {
    type Target = SignBase;

    fn deref(&self) -> &SignBase {
        &self.0
    }
}

impl SignBase {
    pub(crate) fn construct_sign<'a>(
        cx: &mut JsScope<'a>,
        algorithm: JsLocal<'a>,
    ) -> Result<'a, Sign> {
        Self::new(cx, algorithm).map(Sign)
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
        let context = KeyInputContext::ConsumePrivate;
        let prepared = PreparedAsymmetricKey::new(cx, key, context, "privateKey")?;
        let options = SignOptions::from_js(cx, key)?;
        let key = load_streaming_key(cx, prepared)?;
        let signature = {
            let _clear = ClearErrorOnReturn::enter();
            let signature = sign::sign_digest(&key, options.rsa, self.take_context(&cx.heap)?)
                .map_err(|error| signature_error(cx, error))?;
            match options.bytes_of_rs(&key) {
                Some(len) => sign::der_to_p1363(&signature, len).ok_or_else(|| {
                    (cx.heap).type_error(format_args!("Failed to convert signature format"))
                })?,
                None => signature,
            }
        };
        encode_as(cx, &signature, encoding)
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
    pub(crate) fn construct_verify<'a>(
        cx: &mut JsScope<'a>,
        algorithm: JsLocal<'a>,
    ) -> Result<'a, Verify> {
        Self::new(cx, algorithm).map(Verify)
    }

    pub(crate) fn verify<'a>(
        &self,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        signature: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, bool> {
        let prepared = PreparedAsymmetricKey::new(cx, key, KeyInputContext::ConsumePublic, "key")?;
        let options = SignOptions::from_js(cx, key)?;
        let signature = ByteSource::from_js_attached(cx, signature, &"signature", encoding)?;
        let key = load_streaming_key(cx, prepared)?;

        let _clear = ClearErrorOnReturn::enter();
        let is_valid = {
            let heap = &cx.heap;
            let mut signature = signature.read(heap)?;
            let mut signature = signature.make_stable_prefix(key.size())?;
            let der;
            if let Some(len) = options.bytes_of_rs(&key) {
                der = sign::p1363_to_der(signature, len)
                    .ok_or_else(|| operation_failed(heap, "Malformed signature"))?;
                signature = &der;
            }
            sign::verify_digest(&key, options.rsa, signature, self.take_context(heap)?)
        };
        is_valid.map_err(|error| signature_error(cx, error))
    }
}

struct SignConfiguration {
    mode: SignMode,
    key: OwnedEvpPkey,
    md: Option<&'static EVP_MD>,
    options: SignOptions,
}

enum Outcome {
    Signature(Vec<u8>),
    Verified(bool),
    ContextUnsupported,
    Failed(SignMode, ErrorQueue),
}

impl SignConfiguration {
    fn run(&self, data: &[u8], context: &[u8], signature: &[u8]) -> Outcome {
        if !context.is_empty() && !sign::supports_context(&self.key) {
            return Outcome::ContextUnsupported;
        }
        let options = MessageOptions {
            md: self.md,
            rsa: self.options.rsa,
            context,
        };
        let outcome = match (self.mode, self.options.bytes_of_rs(&self.key)) {
            (SignMode::Sign, bytes_of_rs) => sign::sign_message(&self.key, options, data)
                .and_then(|der| match bytes_of_rs {
                    Some(bytes_of_rs) => sign::der_to_p1363(&der, bytes_of_rs),
                    None => Some(der),
                })
                .map(Outcome::Signature),
            (SignMode::Verify, None) => {
                sign::verify_message(&self.key, options, signature, data).map(Outcome::Verified)
            }
            (SignMode::Verify, Some(bytes_of_rs)) => {
                // A malformed signature is not valid here, while `Verify` throws.
                let der = sign::p1363_to_der(signature, bytes_of_rs);
                let der = der.as_deref().unwrap_or_default();
                sign::verify_message(&self.key, options, der, data).map(Outcome::Verified)
            }
        };
        outcome.unwrap_or_else(|| Outcome::Failed(self.mode, ErrorQueue::take()))
    }
}

struct SignJob {
    configuration: SignConfiguration,
    data: SensitiveBytes,
    context: SensitiveBytes,
    signature: SensitiveBytes,
}

impl CryptoJob for SignJob {
    type Outcome = Outcome;

    fn run(self, _: &dyn Fn() -> bool) -> Outcome {
        (self.configuration).run(&self.data, &self.context, &self.signature)
    }

    fn outcome_into_js<'a>(outcome: Outcome, cx: &mut JsScope<'a>) -> Result<'a, CallbackArgs<'a>> {
        let heap = &cx.heap;
        match outcome {
            Outcome::Signature(signature) => Ok(heap.create_buffer(&signature)?.into()),
            Outcome::Verified(is_valid) => Ok(to_js::bool(heap, is_valid)?.into()),
            Outcome::ContextUnsupported => {
                Err(operation_failed(heap, "Context parameter is unsupported"))
            }
            Outcome::Failed(SignMode::Sign, queue) => {
                Err(cx.crypto_error(&queue, "sign operation failed"))
            }
            Outcome::Failed(SignMode::Verify, queue) => {
                Err(cx.crypto_error(&queue, "verify operation failed"))
            }
        }
    }
}

fn one_shot<'a>(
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
    let callback = validate_optional_callback(cx, callback)?;
    let data = ByteSource::from_js_required(cx, data, &"data", JsLocal::UNDEFINED)?;
    if matches!(mode, SignMode::Sign) && !key.to_boolean() {
        return Err(key_required(&cx.heap));
    }
    let mut options = SignOptions::from_js(cx, key)?;
    // https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/src/crypto/crypto_sig.cc#L679
    options.rsa.padding = options.rsa.padding.filter(|&it| it >= 0);
    let context = get_option(cx, key.downcast(), "context")?;
    let context = match context.downcast::<JSArrayBufferView>() {
        None if !context.is_undefined() => {
            return Err(cx.invalid_arg_type(&"options.context", EXPECTED_VIEW, context));
        }
        view => view.map(|it| ByteSource::from(it.upcast::<BufferSource>())),
    };
    let (signature, key_context) = match mode {
        SignMode::Sign => (SensitiveBytes::default(), KeyInputContext::ConsumePrivate),
        SignMode::Verify => {
            let signature =
                ByteSource::from_js_required(cx, signature, &"signature", JsLocal::UNDEFINED)?;
            // A copy, because `ECDSA_verify` reads it twice.
            let signature = signature.copy_checked(&cx.heap, "signature")?;
            (signature, KeyInputContext::ConsumePublic)
        }
    };
    let key = key_input::load(cx, key, key_context, "key")?;

    let heap = &cx.heap;
    let mut data = data.read(heap)?;
    let mut context = ByteSource::read_or_empty(context, heap)?;
    check_not_too_big(heap, data.len(), "data")?;
    let md = match algorithm {
        Some(algorithm) => Some(digest_by_name(heap, algorithm)?),
        None => sign::default_digest(&key),
    };
    if context.len() > MAX_CONTEXT_LENGTH {
        let message = format_args!("context string must be at most {MAX_CONTEXT_LENGTH} bytes");
        return Err(heap.error_with_code(ErrorCode::OUT_OF_RANGE, message));
    }
    let configuration = SignConfiguration {
        mode,
        key,
        md,
        options,
    };
    if let Some(callback) = callback {
        let job = SignJob {
            configuration,
            data: data.into_owned()?,
            context: context.into_owned()?,
            signature,
        };
        job.schedule(cx, callback);
        return Ok(JsLocal::UNDEFINED);
    }
    let _clear = ClearErrorOnReturn::enter();
    let outcome = configuration.run(data.make_stable()?, context.make_stable()?, &signature);
    drop((data, context));
    Ok(SignJob::outcome_into_js(outcome, cx)?.value)
}

pub(crate) fn sign<'a>(
    cx: &mut JsScope<'a>,
    algorithm: JsLocal<'a>,
    data: JsLocal<'a>,
    key: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    let signature = JsLocal::UNDEFINED;
    one_shot(
        cx,
        SignMode::Sign,
        algorithm,
        data,
        key,
        signature,
        callback,
    )
}

pub(crate) fn verify<'a>(
    cx: &mut JsScope<'a>,
    algorithm: JsLocal<'a>,
    data: JsLocal<'a>,
    key: JsLocal<'a>,
    signature: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    one_shot(
        cx,
        SignMode::Verify,
        algorithm,
        data,
        key,
        signature,
        callback,
    )
}
