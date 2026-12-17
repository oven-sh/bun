//! https://w3c.github.io/webcrypto/#subtlecrypto-interface

use core::fmt::Display;

use bstr::BStr;
use bun_boringssl_sys::{AES_KEY_WRAP_BLOCK_SIZE, CipherDirection, SignMode};
use bun_core::{RacyBytes, SensitiveBytes};
use bun_crypto::jwk;
use bun_crypto::web::{
    self, Algorithm, CipherOperation, DeriveBitsOperation, ExportedKey, GenerateKeyOperation,
    GeneratedKey, HashAlgorithm, JsonWebKey, KeyData, KeyFormat, KeyUsage, KeyUsages,
    NormalizedAlgorithm, Operation, SignOperation,
};

use super::crypto_webidl::{
    AlgorithmIdentifier, ArgumentReader, MapWebError as _, catch_exception, check_size, copy_bytes,
    parse_jwk, with_input_bytes,
};
use super::{CryptoKey, DomContext};
use crate::bindgen::{BufferSource, Error, JsHeap, JsLocal, JsScope, Result};
use crate::generated_bindgen::subtle_crypto::{CryptoKeyPair, EncapsulatedBits, EncapsulatedKey};
use crate::{
    Completion, ErrorCode, JSObject, JSPromise, JSPromiseStrong, Job, JobContext, JsResult,
    JsThread,
};

pub struct SubtleCrypto;

type Args<'a> = &'a [JsLocal<'a>];
type MethodResult<'a> = Result<'a, JsLocal<'a>>;

/// The arguments of `importKey()` except `keyData`.
struct ImportParams {
    format: KeyFormat,
    algorithm: NormalizedAlgorithm,
    is_extractable: bool,
    usages: KeyUsages,
}

impl ImportParams {
    fn import(&self, data: KeyData<'_>) -> web::Result<web::CryptoKey> {
        web::import_key(data, &self.algorithm, self.is_extractable, self.usages)
    }

    fn import_bytes(&self, bytes: RacyBytes<'_>) -> web::Result<web::CryptoKey> {
        self.import(KeyData::Bytes(self.format, bytes))
    }
}

enum JobOutput {
    Bytes(SensitiveBytes),
    Boolean(bool),
    Key(web::CryptoKey),
    KeyPair {
        public: web::CryptoKey,
        private: web::CryptoKey,
    },
    WrappedJwk(SensitiveBytes, ImportParams),
}

impl From<GeneratedKey> for JobOutput {
    fn from(generated: GeneratedKey) -> Self {
        match generated {
            GeneratedKey::Secret(key) => Self::Key(key),
            GeneratedKey::Pair { public, private } => Self::KeyPair { public, private },
        }
    }
}

impl JobOutput {
    fn from_bytes(bytes: SensitiveBytes, import_params: Option<ImportParams>) -> web::Result<Self> {
        Ok(match import_params {
            None => Self::Bytes(bytes),
            Some(import_params) if import_params.format == KeyFormat::Jwk => {
                Self::WrappedJwk(bytes, import_params)
            }
            Some(import_params) => {
                let key = import_params.import_bytes(bytes[..].into());
                // Why the parser failed depends on the bytes, which are secret.
                Self::Key(key.map_err(|error| web::Error {
                    cause: None,
                    ..error
                })?)
            }
        })
    }

    fn digest(hash: HashAlgorithm, data: RacyBytes<'_>) -> Self {
        Self::Bytes(hash.md().digest(data).to_vec().into())
    }

    fn into_js<'a>(self, cx: &mut JsScope<'a>) -> Result<'a, JsLocal<'a>> {
        let heap = &cx.heap;
        Ok(match self {
            Self::Bytes(bytes) => {
                check_size(heap, bytes.len(), "Output")?;
                (heap.create_array_buffer_from_vec(bytes.into_vec())?).as_value()
            }
            Self::Boolean(value) => JsLocal::boolean(value),
            Self::Key(key) => key_to_js(heap, key),
            Self::KeyPair { public, private } => CryptoKeyPair {
                private_key: CryptoKey::create(heap, private),
                public_key: CryptoKey::create(heap, public),
            }
            .into_js(heap)?,
            Self::WrappedJwk(json, import_params) => {
                let jwk = parse_jwk(cx, &json)?;
                let key = import_params.import(KeyData::Jwk(&jwk));
                cx.heap.release(jwk)?;
                let key = key.map_web_err(cx)?;
                key_to_js(&cx.heap, key)
            }
        })
    }
}

enum SubtleJob {
    Digest(HashAlgorithm, SensitiveBytes),
    GenerateKey(GenerateKeyOperation),
    Cipher(CipherOperation, SensitiveBytes, Option<ImportParams>),
    Sign(SignOperation, SensitiveBytes),
    Verify {
        operation: SignOperation,
        signature: SensitiveBytes,
        data: SensitiveBytes,
    },
    DeriveBits(DeriveBitsOperation, Option<ImportParams>),
    Done(web::Result<JobOutput>),
}

impl SubtleJob {
    fn compute(self) -> web::Result<JobOutput> {
        match self {
            Self::Digest(hash, data) => Ok(JobOutput::digest(hash, data[..].into())),
            Self::GenerateKey(generate) => generate.run().map(JobOutput::from),
            Self::Cipher(cipher, data, import_params) => {
                JobOutput::from_bytes(cipher.run(&data)?, import_params)
            }
            Self::Sign(operation, data) => {
                operation.sign(&data).map(|it| JobOutput::Bytes(it.into()))
            }
            Self::Verify {
                operation,
                signature,
                data,
            } => operation.verify(&signature, &data).map(JobOutput::Boolean),
            Self::DeriveBits(derive, import_params) => {
                JobOutput::from_bytes(derive.run()?, import_params)
            }
            Self::Done(output) => output,
        }
    }

    fn schedule<'a>(self, cx: &mut JsScope<'a>) -> JsLocal<'a> {
        let promise = JSPromiseStrong::init(cx.global());
        let value = JsLocal::new(&cx.heap, promise.value());
        match self {
            Self::Done(_) => Job::<Self>::run_inline(&cx.js_thread(), self, promise),
            _ => Job::<Self>::schedule(&cx.js_thread(), self, promise),
        }
        value
    }
}

impl JobContext for SubtleJob {
    type OffThread = Self;
    type Js = JSPromiseStrong;

    fn run(this: &mut Self, done: Completion<Self>) -> Option<Completion<Self>> {
        let job = core::mem::replace(this, Self::Done(Err(web::Error::operation_failed())));
        *this = Self::Done(job.compute());
        Some(done)
    }

    fn then(this: Self, mut promise: JSPromiseStrong, thread: &JsThread<'_>) -> JsResult<()> {
        let Self::Done(output) = this else {
            // It was cancelled before it ran.
            return Ok(());
        };
        JsScope::of(thread.global(), |cx| {
            let promise = promise.swap();
            let object = JsLocal::new(&cx.heap, promise.to_js()).downcast::<JSObject>();
            let cx = (object.and_then(|it| cx.in_realm_of(it))).expect("a promise has a realm");
            match output.map_web_err(cx).and_then(|it| it.into_js(cx)) {
                Ok(value) => {
                    promise.fulfill(cx.global(), value.to_js());
                    Ok(())
                }
                Err(error) => {
                    let error = error.into_value(cx)?.to_js();
                    promise.reject_with_async_stack(cx.global(), Ok(error))
                }
            }
        })
    }
}

fn key_to_js<'a>(heap: &JsHeap<'a>, key: web::CryptoKey) -> JsLocal<'a> {
    CryptoKey::create(heap, key).as_value().as_value()
}

fn fulfilled_or_pending_promise<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> JsLocal<'a> {
    let context = DomContext::current(&cx.heap);
    let promise = if context.is_stopped() || context.is_js_execution_forbidden() {
        JSPromise::create(cx.global()).to_js()
    } else {
        JSPromise::resolved_promise_value(cx.global(), value.to_js())
    };
    JsLocal::new(&cx.heap, promise)
}

fn promise_from_output<'a>(
    cx: &mut JsScope<'a>,
    output: web::Result<JobOutput>,
) -> MethodResult<'a> {
    let value = output.map_web_err(cx)?.into_js(cx)?;
    Ok(fulfilled_or_pending_promise(cx, value))
}

/// Never inspects the value, so key material cannot leak into the message.
#[cold]
fn invalid_key_data<'a>(heap: &JsHeap<'a>, expected: &str, received: &dyn Display) -> Error<'a> {
    heap.error_with_code(
        ErrorCode::INVALID_ARG_TYPE,
        format_args!(
            "The \"keyData\" argument must be an instance of {expected}. Received {received}"
        ),
    )
}

enum KeyDataArgument<'a, 'k> {
    Bytes(JsLocal<'a, BufferSource>),
    Jwk(&'k JsonWebKey),
}

/// The last three arguments of a method that makes a key.
struct NewKeyArgs<'a> {
    algorithm: AlgorithmIdentifier<'a>,
    is_extractable: bool,
    usages: KeyUsages,
}

impl<'a> NewKeyArgs<'a> {
    fn parse(cx: &mut JsScope<'a>, args: &mut ArgumentReader<'a>) -> Result<'a, Self> {
        Ok(Self {
            algorithm: args.next().to_algorithm_identifier(cx)?,
            is_extractable: args.next().to_boolean(),
            usages: args.next().to_key_usages(cx)?,
        })
    }

    fn to_import_params(
        &self,
        cx: &mut JsScope<'a>,
        format: KeyFormat,
    ) -> Result<'a, ImportParams> {
        Ok(ImportParams {
            format,
            algorithm: self.algorithm.normalize(cx, Operation::ImportKey)?,
            is_extractable: self.is_extractable,
            usages: self.usages,
        })
    }
}

fn normalize_wrap_algorithm<'a>(
    cx: &mut JsScope<'a>,
    algorithm: AlgorithmIdentifier<'a>,
) -> Result<'a, NormalizedAlgorithm> {
    match algorithm.normalize_or_none(cx, Operation::WrapKey)? {
        Some(normalized) => Ok(normalized),
        None => algorithm.normalize(cx, Operation::Encrypt),
    }
}

fn run_cipher<'a>(
    cx: &mut JsScope<'a>,
    cipher: CipherOperation,
    data: SensitiveBytes,
    import_params: Option<ImportParams>,
) -> MethodResult<'a> {
    let should_run_off_thread = cipher.should_run_off_thread();
    let job = SubtleJob::Cipher(cipher, data, import_params);
    if should_run_off_thread {
        return Ok(job.schedule(cx));
    }
    promise_from_output(cx, job.compute())
}

fn run_cipher_on_buffer<'a>(
    cx: &mut JsScope<'a>,
    direction: CipherDirection,
    algorithm: NormalizedAlgorithm,
    key: &web::CryptoKey,
    data: JsLocal<'a, BufferSource>,
    import_params: Option<ImportParams>,
) -> MethodResult<'a> {
    let len = data.with_racy_bytes(&cx.heap, |it| it.len());
    let cipher = CipherOperation::new(direction, algorithm, key, len).map_web_err(cx)?;
    let data = copy_bytes(&cx.heap, data)?;
    run_cipher(cx, cipher, data, import_params)
}

fn encrypt_or_decrypt<'a>(
    cx: &mut JsScope<'a>,
    args: Args<'a>,
    direction: CipherDirection,
) -> MethodResult<'a> {
    let (method, usage) = match direction {
        CipherDirection::Encrypt => ("encrypt", KeyUsage::Encrypt),
        CipherDirection::Decrypt => ("decrypt", KeyUsage::Decrypt),
    };
    let mut args = ArgumentReader::new(&cx.heap, method, args, 3)?;
    let algorithm = args.next().to_algorithm_identifier(cx)?;
    let key = args.next().to_crypto_key(&cx.heap)?;
    let data = args.next().to_buffer_source(&cx.heap)?;
    let algorithm = algorithm.normalize(cx, Operation::Encrypt)?;
    key.check_algorithm_and_usage(algorithm.algorithm, usage)
        .map_web_err(cx)?;
    run_cipher_on_buffer(cx, direction, algorithm, &key, data, None)
}

impl SubtleCrypto {
    pub(crate) fn encrypt<'a>(&self, cx: &mut JsScope<'a>, args: Args<'a>) -> MethodResult<'a> {
        encrypt_or_decrypt(cx, args, CipherDirection::Encrypt)
    }

    pub(crate) fn decrypt<'a>(&self, cx: &mut JsScope<'a>, args: Args<'a>) -> MethodResult<'a> {
        encrypt_or_decrypt(cx, args, CipherDirection::Decrypt)
    }

    pub(crate) fn sign<'a>(&self, cx: &mut JsScope<'a>, args: Args<'a>) -> MethodResult<'a> {
        let mut args = ArgumentReader::new(&cx.heap, "sign", args, 3)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let key = args.next().to_crypto_key(&cx.heap)?;
        let data = args.next().to_buffer_source(&cx.heap)?;
        let algorithm = algorithm.normalize(cx, Operation::Sign)?;
        let operation = SignOperation::new(SignMode::Sign, algorithm, &key).map_web_err(cx)?;
        Ok(SubtleJob::Sign(operation, copy_bytes(&cx.heap, data)?).schedule(cx))
    }

    pub(crate) fn verify<'a>(&self, cx: &mut JsScope<'a>, args: Args<'a>) -> MethodResult<'a> {
        let mut args = ArgumentReader::new(&cx.heap, "verify", args, 4)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let key = args.next().to_crypto_key(&cx.heap)?;
        let signature = args.next().to_buffer_source(&cx.heap)?;
        let data = args.next().to_buffer_source(&cx.heap)?;
        let algorithm = algorithm.normalize(cx, Operation::Sign)?;
        let job = SubtleJob::Verify {
            operation: SignOperation::new(SignMode::Verify, algorithm, &key).map_web_err(cx)?,
            signature: copy_bytes(&cx.heap, signature)?,
            data: copy_bytes(&cx.heap, data)?,
        };
        Ok(job.schedule(cx))
    }

    pub(crate) fn digest<'a>(&self, cx: &mut JsScope<'a>, args: Args<'a>) -> MethodResult<'a> {
        const OFF_THREAD_THRESHOLD: usize = 64;
        let mut args = ArgumentReader::new(&cx.heap, "digest", args, 2)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let data = args.next().to_buffer_source(&cx.heap)?;
        let hash = algorithm.normalize_hash(cx)?;
        let digest = data.with_racy_bytes(&cx.heap, |data| {
            web::check_data_length(data.len())?;
            Ok((data.len() < OFF_THREAD_THRESHOLD).then(|| JobOutput::digest(hash, data)))
        });
        let job = match digest.map_web_err(cx)? {
            // It settles in a task of its own, however short the input is.
            Some(digest) => SubtleJob::Done(Ok(digest)),
            None => SubtleJob::Digest(hash, copy_bytes(&cx.heap, data)?),
        };
        Ok(job.schedule(cx))
    }

    pub(crate) fn generate_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> MethodResult<'a> {
        let mut args = ArgumentReader::new(&cx.heap, "generateKey", args, 3)?;
        let key_args = NewKeyArgs::parse(cx, &mut args)?;
        let algorithm = key_args.algorithm.normalize(cx, Operation::GenerateKey)?;
        let generate =
            GenerateKeyOperation::new(&algorithm, key_args.is_extractable, key_args.usages)
                .map_web_err(cx)?;
        if generate.should_run_off_thread() {
            return Ok(SubtleJob::GenerateKey(generate).schedule(cx));
        }
        promise_from_output(cx, generate.run().map(JobOutput::from))
    }

    pub(crate) fn derive_key<'a>(&self, cx: &mut JsScope<'a>, args: Args<'a>) -> MethodResult<'a> {
        let mut args = ArgumentReader::new(&cx.heap, "deriveKey", args, 5)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let base_key = args.next().to_crypto_key(&cx.heap)?;
        let key_args = NewKeyArgs::parse(cx, &mut args)?;
        let algorithm = algorithm.normalize(cx, Operation::DeriveBits)?;
        let import_params = key_args.to_import_params(cx, KeyFormat::RawSecret)?;
        let length_algorithm = key_args.algorithm.normalize(cx, Operation::GetKeyLength)?;
        let derive = DeriveBitsOperation::check_base_key(
            &base_key,
            algorithm.algorithm,
            KeyUsage::DeriveKey,
        )
        .and_then(|()| {
            DeriveBitsOperation::new(algorithm, &base_key, length_algorithm.key_length()?)
        });
        Ok(SubtleJob::DeriveBits(derive.map_web_err(cx)?, Some(import_params)).schedule(cx))
    }

    pub(crate) fn derive_bits<'a>(&self, cx: &mut JsScope<'a>, args: Args<'a>) -> MethodResult<'a> {
        let mut args = ArgumentReader::new(&cx.heap, "deriveBits", args, 2)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let base_key = args.next().to_crypto_key(&cx.heap)?;
        let length = Some(args.next()).filter(|it| !it.value.is_undefined_or_null());
        let length = length.map(|it| it.to_unsigned_long(cx)).transpose()?;
        let algorithm = algorithm.normalize(cx, Operation::DeriveBits)?;
        let derive = DeriveBitsOperation::check_base_key(
            &base_key,
            algorithm.algorithm,
            KeyUsage::DeriveBits,
        )
        .and_then(|()| DeriveBitsOperation::new(algorithm, &base_key, length));
        Ok(SubtleJob::DeriveBits(derive.map_web_err(cx)?, None).schedule(cx))
    }

    pub(crate) fn import_key<'a>(&self, cx: &mut JsScope<'a>, args: Args<'a>) -> MethodResult<'a> {
        let mut args = ArgumentReader::new(&cx.heap, "importKey", args, 5)?;
        let format = args.next().to_key_format(cx)?;
        let key_data = args.next();
        let mut jwk = None;
        let key_data = if key_data.is_buffer_source() {
            KeyDataArgument::Bytes(key_data.to_buffer_source(&cx.heap)?)
        } else {
            KeyDataArgument::Jwk(jwk.insert(key_data.to_json_web_key(cx)?))
        };
        let import_params = NewKeyArgs::parse(cx, &mut args)?.to_import_params(cx, format)?;
        let key = match (format, key_data) {
            (KeyFormat::Jwk, KeyDataArgument::Jwk(jwk)) => import_params.import(KeyData::Jwk(jwk)),
            (KeyFormat::Jwk, KeyDataArgument::Bytes(buffer)) => {
                let class = BStr::new(if buffer.to_js().is_buffer(cx.global()) {
                    &b"Buffer"[..]
                } else {
                    buffer.to_js().get_class_info_name().unwrap_or_default()
                });
                let received = format_args!("an instance of {class}");
                return Err(invalid_key_data(&cx.heap, "JsonWebKey", &received));
            }
            (_, KeyDataArgument::Bytes(buffer)) => {
                with_input_bytes(&cx.heap, buffer, |bytes| import_params.import_bytes(bytes))?
            }
            (_, KeyDataArgument::Jwk(_)) => {
                let received = "[Object: null prototype]";
                return Err(invalid_key_data(&cx.heap, "BufferSource", &received));
            }
        };
        cx.heap.release(jwk)?;
        promise_from_output(cx, key.map(JobOutput::Key))
    }

    pub(crate) fn export_key<'a>(&self, cx: &mut JsScope<'a>, args: Args<'a>) -> MethodResult<'a> {
        let mut args = ArgumentReader::new(&cx.heap, "exportKey", args, 2)?;
        let format = args.next().to_key_format(cx)?;
        let key = args.next().to_crypto_key(&cx.heap)?;
        let exported = match web::export_key(format, &key).map_web_err(cx)? {
            ExportedKey::Bytes(bytes) => JobOutput::Bytes(bytes).into_js(cx)?,
            ExportedKey::Jwk(jwk) => {
                for bytes in jwk.iter().filter_map(|it| it.1.as_bytes()) {
                    check_size(&cx.heap, jwk::base64url_len(bytes), "Output")?;
                }
                cx.heap.create_jwk(&jwk)?
            }
        };
        Ok(fulfilled_or_pending_promise(cx, exported))
    }

    pub(crate) fn wrap_key<'a>(&self, cx: &mut JsScope<'a>, args: Args<'a>) -> MethodResult<'a> {
        let mut args = ArgumentReader::new(&cx.heap, "wrapKey", args, 4)?;
        let format = args.next().to_key_format(cx)?;
        let key = args.next().to_crypto_key(&cx.heap)?;
        let wrapping_key = args.next().to_crypto_key(&cx.heap)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let algorithm = normalize_wrap_algorithm(cx, algorithm)?;
        (wrapping_key.check_algorithm_and_usage(algorithm.algorithm, KeyUsage::WrapKey))
            .map_web_err(cx)?;
        let data = match web::export_key(format, &key).map_web_err(cx)? {
            ExportedKey::Bytes(bytes) => bytes,
            ExportedKey::Jwk(jwk) => {
                // The note in step 13 of https://w3c.github.io/webcrypto/#SubtleCrypto-method-wrapKey
                let block_size = match algorithm.algorithm {
                    Algorithm::AesKw => AES_KEY_WRAP_BLOCK_SIZE,
                    _ => 1,
                };
                web::jwk_to_json(&jwk, block_size).map_web_err(cx)?
            }
        };
        let cipher = CipherOperation::new(
            CipherDirection::Encrypt,
            algorithm,
            &wrapping_key,
            data.len(),
        );
        let cipher = cipher.map_web_err(cx)?;
        run_cipher(cx, cipher, data, None)
    }

    pub(crate) fn unwrap_key<'a>(&self, cx: &mut JsScope<'a>, args: Args<'a>) -> MethodResult<'a> {
        let mut args = ArgumentReader::new(&cx.heap, "unwrapKey", args, 7)?;
        let format = args.next().to_key_format(cx)?;
        let wrapped_key = args.next().to_buffer_source(&cx.heap)?;
        let unwrapping_key = args.next().to_crypto_key(&cx.heap)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let key_args = NewKeyArgs::parse(cx, &mut args)?;
        let algorithm = normalize_wrap_algorithm(cx, algorithm)?;
        let import_params = key_args.to_import_params(cx, format)?;
        (unwrapping_key.check_algorithm_and_usage(algorithm.algorithm, KeyUsage::UnwrapKey))
            .map_web_err(cx)?;
        run_cipher_on_buffer(
            cx,
            CipherDirection::Decrypt,
            algorithm,
            &unwrapping_key,
            wrapped_key,
            Some(import_params),
        )
    }

    pub(crate) fn get_public_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> MethodResult<'a> {
        let mut args = ArgumentReader::new(&cx.heap, "getPublicKey", args, 2)?;
        let key = args.next().to_crypto_key(&cx.heap)?;
        let usages = args.next().to_key_usages(cx)?;
        let public = web::get_public_key(&key, usages);
        promise_from_output(cx, public.map(JobOutput::Key))
    }

    pub(crate) fn encapsulate_bits<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> MethodResult<'a> {
        let mut args = ArgumentReader::new(&cx.heap, "encapsulateBits", args, 2)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let encapsulation_key = args.next().to_crypto_key(&cx.heap)?;
        let algorithm = algorithm.normalize(cx, Operation::Encapsulate)?.algorithm;
        let (ciphertext, shared_key) =
            web::encapsulate(algorithm, &encapsulation_key, KeyUsage::EncapsulateBits)
                .map_web_err(cx)?;
        let bits = EncapsulatedBits {
            shared_key: (cx.heap).create_array_buffer_from_vec(shared_key.into_vec())?,
            ciphertext: cx.heap.create_array_buffer_from_vec(ciphertext)?,
        }
        .into_js(&cx.heap)?;
        Ok(fulfilled_or_pending_promise(cx, bits))
    }

    pub(crate) fn encapsulate_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> MethodResult<'a> {
        let mut args = ArgumentReader::new(&cx.heap, "encapsulateKey", args, 5)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let encapsulation_key = args.next().to_crypto_key(&cx.heap)?;
        let key_args = NewKeyArgs::parse(cx, &mut args)?;
        let algorithm = algorithm.normalize(cx, Operation::Encapsulate)?.algorithm;
        let import_params = key_args.to_import_params(cx, KeyFormat::RawSecret)?;
        let (ciphertext, shared_key) =
            web::encapsulate(algorithm, &encapsulation_key, KeyUsage::EncapsulateKey)
                .map_web_err(cx)?;
        let shared_key = import_params
            .import_bytes(shared_key[..].into())
            .map_web_err(cx)?;
        let encapsulated = EncapsulatedKey {
            ciphertext: cx.heap.create_array_buffer_from_vec(ciphertext)?,
            shared_key: CryptoKey::create(&cx.heap, shared_key),
        }
        .into_js(&cx.heap)?;
        Ok(fulfilled_or_pending_promise(cx, encapsulated))
    }

    pub(crate) fn decapsulate_bits<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> MethodResult<'a> {
        let mut args = ArgumentReader::new(&cx.heap, "decapsulateBits", args, 3)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let decapsulation_key = args.next().to_crypto_key(&cx.heap)?;
        let ciphertext = args.next().to_buffer_source(&cx.heap)?;
        let algorithm = algorithm.normalize(cx, Operation::Encapsulate)?.algorithm;
        let shared_key = with_input_bytes(&cx.heap, ciphertext, |ciphertext| {
            let usage = KeyUsage::DecapsulateBits;
            web::decapsulate(algorithm, &decapsulation_key, usage, ciphertext)
        })?;
        promise_from_output(
            cx,
            shared_key.and_then(|it| JobOutput::from_bytes(it, None)),
        )
    }

    pub(crate) fn decapsulate_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> MethodResult<'a> {
        let mut args = ArgumentReader::new(&cx.heap, "decapsulateKey", args, 6)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let decapsulation_key = args.next().to_crypto_key(&cx.heap)?;
        let ciphertext = args.next().to_buffer_source(&cx.heap)?;
        let key_args = NewKeyArgs::parse(cx, &mut args)?;
        let algorithm = algorithm.normalize(cx, Operation::Encapsulate)?.algorithm;
        let import_params = key_args.to_import_params(cx, KeyFormat::RawSecret)?;
        let shared_key = with_input_bytes(&cx.heap, ciphertext, |ciphertext| {
            let usage = KeyUsage::DecapsulateKey;
            web::decapsulate(algorithm, &decapsulation_key, usage, ciphertext)
        })?;
        promise_from_output(
            cx,
            shared_key.and_then(|it| JobOutput::from_bytes(it, Some(import_params))),
        )
    }

    /// https://wicg.github.io/webcrypto-modern-algos/#SubtleCrypto-method-supports
    pub(crate) fn supports<'a>(cx: &mut JsScope<'a>, args: Args<'a>) -> Result<'a, bool> {
        let mut args = ArgumentReader::new(&cx.heap, "supports", args, 2)?;
        let operation = args.next().to_dom_string(cx)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let (length, additional_algorithm) = match args.next() {
            last if last.value.is_undefined_or_null() => (None, None),
            last if last.value.to_js().is_number() => (Some(last.to_unsigned_long(cx)?), None),
            last => (None, Some(last.to_algorithm_identifier(cx)?)),
        };
        let Some(method) = operation.lookup(&cx.heap, Method::from_name)? else {
            return Ok(false);
        };
        let is_supported = |cx: &mut JsScope<'a>, algorithm, operation| -> Result<'a, bool> {
            Ok(normalize_and_validate(cx, algorithm, operation)?.is_some())
        };
        match (method, additional_algorithm) {
            (Method::Digest, _) => {
                let hash = algorithm.try_normalize_hash(cx);
                Ok(catch_exception(cx, hash)?.is_some_and(|it| it.is_ok()))
            }
            (Method::GetPublicKey, _) => {
                let algorithm = algorithm.normalize_or_none(cx, Operation::ExportKey)?;
                Ok(algorithm.is_some_and(|it| it.algorithm.is_asymmetric()))
            }
            (Method::DeriveBits, _) => supports_derive_bits(cx, algorithm, length),
            (Method::DeriveKey, None) => Ok(false),
            (Method::DeriveKey, Some(derived)) => {
                if !is_supported(cx, derived, Operation::ImportKey)? {
                    return Ok(false);
                }
                let derived = derived.normalize_or_none(cx, Operation::GetKeyLength)?;
                let Some(Ok(length)) = derived.map(|it| it.key_length()) else {
                    return Ok(false);
                };
                supports_derive_bits(cx, algorithm, length)
            }
            (Method::WrapOrUnwrapKey(key_operation), wrapped) => {
                if let Some(wrapped) = wrapped
                    && !is_supported(cx, wrapped, key_operation)?
                {
                    return Ok(false);
                }
                Ok(is_supported(cx, algorithm, Operation::WrapKey)?
                    || is_supported(cx, algorithm, Operation::Encrypt)?)
            }
            (Method::EncapsulateOrDecapsulateKey, shared) => {
                if let Some(shared) = shared
                    && !(algorithm
                        .normalize_or_none(cx, Operation::Encapsulate)?
                        .is_some()
                        && normalize_and_validate(cx, shared, Operation::ImportKey)?
                            .is_some_and(|it| it.can_import_raw_secret()))
                {
                    return Ok(false);
                }
                is_supported(cx, algorithm, Operation::Encapsulate)
            }
            (Method::Other(operation), _) => is_supported(cx, algorithm, operation),
        }
    }
}

/// The `operation` argument of `supports()`.
enum Method {
    Digest,
    GetPublicKey,
    DeriveBits,
    DeriveKey,
    /// The operation on the inner key: export for wrap, import for unwrap.
    WrapOrUnwrapKey(Operation),
    EncapsulateOrDecapsulateKey,
    Other(Operation),
}

impl Method {
    fn from_name(name: &[u8]) -> Option<Self> {
        Some(match name {
            b"digest" => Self::Digest,
            b"getPublicKey" => Self::GetPublicKey,
            b"deriveBits" => Self::DeriveBits,
            b"deriveKey" => Self::DeriveKey,
            b"wrapKey" => Self::WrapOrUnwrapKey(Operation::ExportKey),
            b"unwrapKey" => Self::WrapOrUnwrapKey(Operation::ImportKey),
            b"encapsulateKey" | b"decapsulateKey" => Self::EncapsulateOrDecapsulateKey,
            b"encapsulateBits" | b"decapsulateBits" => Self::Other(Operation::Encapsulate),
            b"encrypt" | b"decrypt" => Self::Other(Operation::Encrypt),
            b"sign" | b"verify" => Self::Other(Operation::Sign),
            b"generateKey" => Self::Other(Operation::GenerateKey),
            b"importKey" => Self::Other(Operation::ImportKey),
            b"exportKey" => Self::Other(Operation::ExportKey),
            _ => return None,
        })
    }
}

fn supports_derive_bits<'a>(
    cx: &mut JsScope<'a>,
    algorithm: AlgorithmIdentifier<'a>,
    length: Option<u32>,
) -> Result<'a, bool> {
    let algorithm = normalize_and_validate(cx, algorithm, Operation::DeriveBits)?;
    Ok(algorithm.is_some_and(|it| web::can_derive(&it.params, length)))
}

fn normalize_and_validate<'a>(
    cx: &mut JsScope<'a>,
    algorithm: AlgorithmIdentifier<'a>,
    operation: Operation,
) -> Result<'a, Option<NormalizedAlgorithm>> {
    Ok(algorithm
        .normalize_or_none(cx, operation)?
        .filter(|it| it.validate().is_ok()))
}
