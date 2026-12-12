//! The handles of `Sign` and `Verify`, `crypto.sign()` and `crypto.verify()`.

#![forbid(unsafe_code)]

use bun_boringssl_sys::{ClearErrorOnReturn, DigestContext, EVP_MD, PKey};
use bun_core::SensitiveBytes;
use bun_crypto::error::Errors;
use bun_crypto::sign::{self, FailedStep, MessageOptions, RsaOptions};
use bun_jsc::bindgen::{BufferSource, Error, JsHeap, JsLocal, JsScope, Result, to_js};
use bun_jsc::{ErrorCode, JSArrayBufferView, JSObject};

use super::arguments::{
    Bytes, Context, Input, check_length, check_size, digest_named, encode, error, int_option,
    keyword, library_error, member, operation_failed, optional_callback, output_encoding,
};
use super::key_input::{Asymmetric, Purpose};
use super::task::{Answer, Task};

#[cold]
fn key_required<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    error(
        heap,
        ErrorCode::CRYPTO_SIGN_KEY_REQUIRED,
        "No key provided to sign",
    )
}

#[cold]
fn failure<'a>(cx: &mut JsScope<'a>, step: FailedStep) -> Error<'a> {
    let fallback = match step {
        FailedStep::InitializeSigning => "Failed to initialize signing context",
        FailedStep::InitializeVerification => "Failed to initialize verification context",
        FailedStep::SetDigest => "Failed to set signature message digest",
        FailedStep::SetPadding => "Failed to set RSA padding",
        FailedStep::Sign => "Failed to create signature",
    };
    library_error(cx, fallback)
}

/// What is next to the key.
#[derive(Clone, Copy, Default)]
struct Options {
    rsa: RsaOptions,
    is_p1363: bool,
}

impl Options {
    fn read<'a>(cx: &mut JsScope<'a>, key: JsLocal<'a>) -> Result<'a, Self> {
        let Some(key) = key.downcast::<JSObject>() else {
            return Ok(Self::default());
        };
        let rsa = RsaOptions {
            padding: int_option(cx, key, "padding")?,
            salt_length: int_option(cx, key, "saltLength")?,
        };
        let encoding = key.get_named(cx, "dsaEncoding")?;
        match keyword(&cx.heap, encoding, &[("der", false), ("ieee-p1363", true)])? {
            None if !encoding.is_undefined() => {
                Err(cx.invalid_arg_value(&"options.dsaEncoding", encoding))
            }
            is_p1363 => Ok(Self {
                rsa,
                is_p1363: is_p1363 == Some(true),
            }),
        }
    }

    fn p1363_half(self, key: &PKey) -> Option<usize> {
        sign::p1363_half(key).filter(|_| self.is_p1363)
    }
}

struct Digest(Context<DigestContext>);

impl Digest {
    fn new<'a>(cx: &mut JsScope<'a>, algorithm: JsLocal<'a>) -> Result<'a, Self> {
        let algorithm = cx.validate_string(algorithm, &"algorithm")?;
        match algorithm.look_up(&cx.heap, bun_crypto::digest::by_name)? {
            Some(md) => Ok(Self(Context::new(DigestContext::new(md)))),
            None => Err(error(
                &cx.heap,
                ErrorCode::CRYPTO_INVALID_DIGEST,
                "Invalid digest",
            )),
        }
    }

    fn estimated_size(&self) -> usize {
        usize::from(self.0.is_held()) * DigestContext::SIZE
    }

    #[cold]
    fn is_used_up<'a>(heap: &JsHeap<'a>) -> Error<'a> {
        error(heap, ErrorCode::CRYPTO_INVALID_STATE, "Not initialised")
    }

    fn update<'a>(
        &self,
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let data = Input::chunk(cx, data, encoding, false)?;
        if !self.0.is_held() {
            return Err(Self::is_used_up(&cx.heap));
        }
        let mut result = Ok(());
        data.feed(&cx.heap, |piece| {
            result = check_length(&cx.heap, piece.len(), "data").map(|()| {
                self.0.with(&cx.heap, |context| context.update(piece));
            });
        })?;
        result
    }

    fn take<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, DigestContext> {
        self.0.take().ok_or_else(|| Self::is_used_up(heap))
    }
}

fn key_for_digests<'a>(cx: &mut JsScope<'a>, key: Asymmetric<'a>) -> Result<'a, PKey> {
    let (key, heap) = (key.load(cx)?, &cx.heap);
    if sign::is_one_shot(&key) {
        let message = "Unsupported crypto operation";
        return Err(error(
            heap,
            ErrorCode::CRYPTO_UNSUPPORTED_OPERATION,
            message,
        ));
    }
    Ok(key)
}

pub(crate) struct Sign(Digest);

impl Sign {
    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        algorithm: JsLocal<'a>,
    ) -> Result<'a, Self> {
        Digest::new(cx, algorithm).map(Self)
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.0.estimated_size()
    }

    pub(crate) fn update<'a>(
        &self,
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, ()> {
        self.0.update(cx, data, encoding)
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
        let prepared = Asymmetric::new(cx, key, Purpose::ConsumePrivate, "privateKey")?;
        let options = Options::read(cx, key)?;
        let key = key_for_digests(cx, prepared)?;
        let clear = ClearErrorOnReturn::enter();
        let mut signature = sign::sign_digest(&key, options.rsa, self.0.take(&cx.heap)?)
            .map_err(|step| failure(cx, step))?;
        if let Some(half) = options.p1363_half(&key) {
            signature = sign::der_to_p1363(&signature, half).ok_or_else(|| {
                (cx.heap).type_error(format_args!("Failed to convert signature format"))
            })?;
        }
        drop(clear);
        let encoding = output_encoding(cx, encoding)?;
        encode(&cx.heap, &signature, encoding)
    }
}

pub(crate) struct Verify(Digest);

impl Verify {
    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        algorithm: JsLocal<'a>,
    ) -> Result<'a, Self> {
        Digest::new(cx, algorithm).map(Self)
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.0.estimated_size()
    }

    pub(crate) fn update<'a>(
        &self,
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, ()> {
        self.0.update(cx, data, encoding)
    }

    pub(crate) fn verify<'a>(
        &self,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        signature: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, bool> {
        let prepared = Asymmetric::new(cx, key, Purpose::ConsumePublic, "key")?;
        let options = Options::read(cx, key)?;
        let signature = Input::attached(cx, signature, &"signature", encoding)?;
        let key = key_for_digests(cx, prepared)?;

        let _clear = ClearErrorOnReturn::enter();
        let is_valid = {
            let heap = &cx.heap;
            let mut signature = signature.read(heap)?;
            let mut signature = signature.stable_within(key.size())?;
            let der = (options.p1363_half(&key)).map(|half| sign::p1363_to_der(signature, half));
            match &der {
                Some(Some(der)) => signature = der,
                Some(None) => return Err(operation_failed(heap, "Malformed signature")),
                None => {}
            }
            sign::verify_digest(&key, options.rsa, signature, self.0.take(heap)?)
        };
        is_valid.map_err(|step| failure(cx, step))
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Sign,
    Verify,
}

struct Operation {
    mode: Mode,
    key: PKey,
    md: Option<&'static EVP_MD>,
    options: Options,
}

enum Outcome {
    Signature(Vec<u8>),
    IsValid(bool),
    ContextIsUnsupported,
    Failed(Mode, Errors),
}

impl Operation {
    fn run(&self, data: &[u8], context: &[u8], signature: &[u8]) -> Outcome {
        if !context.is_empty() && !sign::takes_context(&self.key) {
            return Outcome::ContextIsUnsupported;
        }
        let options = MessageOptions {
            md: self.md,
            rsa: self.options.rsa,
            context,
        };
        let outcome = match (self.mode, self.options.p1363_half(&self.key)) {
            (Mode::Sign, half) => sign::sign_message(&self.key, options, data)
                .and_then(|der| match half {
                    Some(half) => sign::der_to_p1363(&der, half),
                    None => Some(der),
                })
                .map(Outcome::Signature),
            (Mode::Verify, None) => {
                sign::verify_message(&self.key, options, signature, data).map(Outcome::IsValid)
            }
            (Mode::Verify, Some(half)) => {
                let der = sign::p1363_to_der(signature, half);
                let der = der.as_deref().unwrap_or_default();
                sign::verify_message(&self.key, options, der, data).map(Outcome::IsValid)
            }
        };
        outcome.unwrap_or_else(|| Outcome::Failed(self.mode, Errors::take()))
    }
}

struct Deferred(Operation, [SensitiveBytes; 3]);

impl Task for Deferred {
    type Outcome = Outcome;

    fn run(self, _: &dyn Fn() -> bool) -> Outcome {
        let [data, context, signature] = &self.1;
        self.0.run(data, context, signature)
    }

    fn to_js<'a>(outcome: Outcome, cx: &mut JsScope<'a>) -> Result<'a, Answer<'a>> {
        let heap = &cx.heap;
        match outcome {
            Outcome::Signature(signature) => Ok(heap.create_buffer(&signature)?.into()),
            Outcome::IsValid(is_valid) => Ok(to_js::bool(heap, is_valid)?.into()),
            Outcome::ContextIsUnsupported => {
                Err(operation_failed(heap, "Context parameter is unsupported"))
            }
            Outcome::Failed(Mode::Sign, errors) => {
                Err(cx.crypto_error(&errors, "sign operation failed"))
            }
            Outcome::Failed(Mode::Verify, errors) => {
                Err(cx.crypto_error(&errors, "verify operation failed"))
            }
        }
    }
}

fn one_shot<'a>(
    cx: &mut JsScope<'a>,
    mode: Mode,
    [algorithm, data, key, signature, callback]: [JsLocal<'a>; 5],
) -> Result<'a, JsLocal<'a>> {
    const LONGEST_CONTEXT: usize = 255;
    let algorithm = match algorithm.is_undefined_or_null() {
        true => None,
        false => Some(cx.validate_string(algorithm, &"algorithm")?),
    };
    let callback = optional_callback(cx, callback)?;
    let data = Input::new(cx, data, &"data", JsLocal::UNDEFINED)?;
    if mode == Mode::Sign && !key.to_boolean() {
        return Err(key_required(&cx.heap));
    }
    let mut options = Options::read(cx, key)?;
    options.rsa.padding = options.rsa.padding.filter(|&it| it >= 0);
    let context = member(cx, key.downcast(), "context")?;
    let context = match context.downcast::<JSArrayBufferView>() {
        None if !context.is_undefined() => {
            let expected = "an instance of Buffer, TypedArray, or DataView";
            return Err(cx.invalid_arg_type(&"options.context", expected, context));
        }
        view => view.map(|it| Input::from(it.upcast::<BufferSource>())),
    };
    let (signature, purpose) = match mode {
        Mode::Sign => (SensitiveBytes::default(), Purpose::ConsumePrivate),
        Mode::Verify => {
            let signature = Input::new(cx, signature, &"signature", JsLocal::UNDEFINED)?;
            (
                signature.copy(&cx.heap, "signature")?,
                Purpose::ConsumePublic,
            )
        }
    };
    let key = super::key_input::load(cx, key, purpose, "key")?;

    let heap = &cx.heap;
    let mut data = data.read(heap)?;
    let mut context = context.map_or(Ok(Bytes::Borrowed(&[])), |it| it.read(heap))?;
    check_size(heap, data.len(), "data")?;
    let md = match algorithm {
        Some(algorithm) => Some(digest_named(heap, algorithm)?),
        None => sign::default_digest(&key),
    };
    if context.len() > LONGEST_CONTEXT {
        let message = "context string must be at most 255 bytes";
        return Err(error(heap, ErrorCode::OUT_OF_RANGE, message));
    }
    let operation = Operation {
        mode,
        key,
        md,
        options,
    };
    if let Some(callback) = callback {
        let copies = [data.into_owned()?, context.into_owned()?, signature];
        Deferred(operation, copies).schedule(cx, callback);
        return Ok(JsLocal::UNDEFINED);
    }
    let _clear = ClearErrorOnReturn::enter();
    let outcome = operation.run(data.stable()?, context.stable()?, &signature);
    drop((data, context));
    Ok(Deferred::to_js(outcome, cx)?.0)
}

pub(crate) fn sign<'a>(
    cx: &mut JsScope<'a>,
    algorithm: JsLocal<'a>,
    data: JsLocal<'a>,
    key: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    let arguments = [algorithm, data, key, JsLocal::UNDEFINED, callback];
    one_shot(cx, Mode::Sign, arguments)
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
        Mode::Verify,
        [algorithm, data, key, signature, callback],
    )
}
