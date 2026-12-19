//! https://w3c.github.io/webcrypto/#subtlecrypto-interface

use core::fmt::Display;

use bstr::BStr;
use bun_base64::url_safe_encode_len;
use bun_boringssl_sys::{AES_KEY_WRAP_BLOCK_SIZE, CipherDirection};
use bun_core::{RacyBytes, SensitiveBytes};
use bun_crypto::sign::SignMode;
use bun_crypto::webcrypto::{
    self, Algorithm, CipherOperation, DeriveBitsOperation, ExportedKey, GenerateKeyOperation,
    GeneratedKey, HashAlgorithm, ImportKeyOperation, JsonWebKey, KeyFormat, KeyUsage, KeyUsages,
    NormalizedAlgorithm, Operation, SignOperation,
};

use super::crypto_webidl::{
    AlgorithmIdentifier, ArgumentReader, check_allocation_limit, copy_bytes, parse_jwk,
    webcrypto_error, with_bytes_within_allocation_limit,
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

enum OperationOutput {
    Bytes(SensitiveBytes),
    Boolean(bool),
    Key(webcrypto::CryptoKey),
    KeyPair {
        public: webcrypto::CryptoKey,
        private: webcrypto::CryptoKey,
    },
    UnwrappedJwk(SensitiveBytes, ImportKeyOperation),
}

impl From<GeneratedKey> for OperationOutput {
    fn from(generated: GeneratedKey) -> Self {
        match generated {
            GeneratedKey::Secret(key) => Self::Key(key),
            GeneratedKey::Pair { public, private } => Self::KeyPair { public, private },
        }
    }
}

impl OperationOutput {
    fn bytes_or_imported_key(
        bytes: SensitiveBytes,
        import_operation: Option<ImportKeyOperation>,
    ) -> webcrypto::Result<Self> {
        Ok(match import_operation {
            None => Self::Bytes(bytes),
            Some(import_operation) if import_operation.format == KeyFormat::Jwk => {
                Self::UnwrappedJwk(bytes, import_operation)
            }
            Some(import_operation) => {
                let key = import_operation.import_bytes(bytes[..].into());
                // Why the parser failed depends on the bytes, which are secret.
                Self::Key(key.map_err(|error| webcrypto::Error {
                    cause: None,
                    ..error
                })?)
            }
        })
    }

    fn compute_digest(hash: HashAlgorithm, data: RacyBytes<'_>) -> Self {
        Self::Bytes(hash.md().digest(data).to_vec().into())
    }

    fn into_js<'a>(self, cx: &mut JsScope<'a>) -> Result<'a, JsLocal<'a>> {
        let heap = &cx.heap;
        Ok(match self {
            Self::Bytes(bytes) => {
                check_allocation_limit(heap, bytes.len(), "Output")?;
                (heap.create_array_buffer_from_vec(bytes.into_vec_without_zeroing())?).as_value()
            }
            Self::Boolean(value) => JsLocal::boolean(value),
            Self::Key(key) => CryptoKey::create(heap, key).as_value().as_value(),
            Self::KeyPair { public, private } => CryptoKeyPair {
                private_key: CryptoKey::create(heap, private),
                public_key: CryptoKey::create(heap, public),
            }
            .into_js(heap)?,
            Self::UnwrappedJwk(json, import_operation) => {
                let jwk = parse_jwk(cx, &json)?;
                let key = import_operation.import_jwk(&jwk);
                cx.heap.release(jwk)?;
                let key = key.map_err(|error| webcrypto_error(cx, error))?;
                CryptoKey::create(&cx.heap, key).as_value().as_value()
            }
        })
    }
}

enum SubtleCryptoJob {
    Digest(HashAlgorithm, SensitiveBytes),
    GenerateKey(GenerateKeyOperation),
    Cipher(CipherOperation, SensitiveBytes, Option<ImportKeyOperation>),
    Sign(SignOperation, SensitiveBytes),
    Verify {
        operation: SignOperation,
        signature: SensitiveBytes,
        data: SensitiveBytes,
    },
    DeriveBits(DeriveBitsOperation, Option<ImportKeyOperation>),
    Running,
    Done(webcrypto::Result<OperationOutput>),
}

impl SubtleCryptoJob {
    fn compute(self) -> webcrypto::Result<OperationOutput> {
        match self {
            Self::Digest(hash, data) => Ok(OperationOutput::compute_digest(hash, data[..].into())),
            Self::GenerateKey(operation) => operation.run().map(OperationOutput::from),
            Self::Cipher(operation, data, import_operation) => {
                OperationOutput::bytes_or_imported_key(operation.run(&data)?, import_operation)
            }
            Self::Sign(operation, data) => operation
                .sign(&data)
                .map(|it| OperationOutput::Bytes(it.into())),
            Self::Verify {
                operation,
                signature,
                data,
            } => operation
                .verify(&signature, &data)
                .map(OperationOutput::Boolean),
            Self::DeriveBits(operation, import_operation) => {
                OperationOutput::bytes_or_imported_key(operation.run()?, import_operation)
            }
            Self::Running => unreachable!(),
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

impl JobContext for SubtleCryptoJob {
    type OffThread = Self;
    type Js = JSPromiseStrong;

    fn run(this: &mut Self, done: Completion<Self>) -> Option<Completion<Self>> {
        let job = core::mem::replace(this, Self::Running);
        *this = Self::Done(job.compute());
        Some(done)
    }

    fn then(this: Self, mut promise: JSPromiseStrong, cx: &JsThread<'_>) -> JsResult<()> {
        let Self::Done(output) = this else {
            unreachable!("the event loop releases a cancelled job instead of completing it");
        };
        JsScope::of(cx.global(), |cx| {
            let promise = promise.swap();
            let object = JsLocal::new(&cx.heap, promise.to_js()).downcast::<JSObject>();
            let cx = (object.and_then(|it| cx.in_realm_of(it))).expect("a promise has a realm");
            match output
                .map_err(|error| webcrypto_error(cx, error))
                .and_then(|it| it.into_js(cx))
            {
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

/// Stays pending in a context that has stopped.
fn fulfilled_promise_unless_stopped<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> JsLocal<'a> {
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
    output: webcrypto::Result<OperationOutput>,
) -> Result<'a, JsLocal<'a>> {
    let value = output
        .map_err(|error| webcrypto_error(cx, error))?
        .into_js(cx)?;
    Ok(fulfilled_promise_unless_stopped(cx, value))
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
struct NewKeyArguments<'a> {
    algorithm: AlgorithmIdentifier<'a>,
    is_extractable: bool,
    usages: KeyUsages,
}

impl<'a> NewKeyArguments<'a> {
    fn parse(cx: &mut JsScope<'a>, args: &mut ArgumentReader<'a>) -> Result<'a, Self> {
        Ok(Self {
            algorithm: args.next().to_algorithm_identifier(cx)?,
            is_extractable: args.next().to_boolean(),
            usages: args.next().to_key_usages(cx)?,
        })
    }

    fn to_import_operation(
        &self,
        cx: &mut JsScope<'a>,
        format: KeyFormat,
    ) -> Result<'a, ImportKeyOperation> {
        Ok(ImportKeyOperation {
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
    match algorithm.normalize_or_none(cx, Operation::WrapOrUnwrapKey)? {
        Some(normalized) => Ok(normalized),
        None => algorithm.normalize(cx, Operation::EncryptOrDecrypt),
    }
}

fn run_or_schedule_cipher<'a>(
    cx: &mut JsScope<'a>,
    operation: CipherOperation,
    data: SensitiveBytes,
    import_operation: Option<ImportKeyOperation>,
) -> Result<'a, JsLocal<'a>> {
    let should_run_off_thread = operation.should_run_off_thread();
    let job = SubtleCryptoJob::Cipher(operation, data, import_operation);
    if should_run_off_thread {
        return Ok(job.schedule(cx));
    }
    promise_from_output(cx, job.compute())
}

fn cipher_or_wrap<'a>(
    cx: &mut JsScope<'a>,
    direction: CipherDirection,
    algorithm: NormalizedAlgorithm,
    key: &webcrypto::CryptoKey,
    data: JsLocal<'a, BufferSource>,
    import_operation: Option<ImportKeyOperation>,
) -> Result<'a, JsLocal<'a>> {
    let len = data.with_racy_bytes(&cx.heap, |it| it.len());
    let operation = CipherOperation::new(direction, algorithm, key, len)
        .map_err(|error| webcrypto_error(cx, error))?;
    let data = copy_bytes(&cx.heap, data)?;
    run_or_schedule_cipher(cx, operation, data, import_operation)
}

fn encrypt_or_decrypt<'a>(
    cx: &mut JsScope<'a>,
    args: Args<'a>,
    direction: CipherDirection,
) -> Result<'a, JsLocal<'a>> {
    let (method, usage) = match direction {
        CipherDirection::Encrypt => ("encrypt", KeyUsage::Encrypt),
        CipherDirection::Decrypt => ("decrypt", KeyUsage::Decrypt),
    };
    let mut args = ArgumentReader::new(&cx.heap, method, args, 3)?;
    let algorithm = args.next().to_algorithm_identifier(cx)?;
    let key = args.next().to_crypto_key(&cx.heap)?;
    let data = args.next().to_buffer_source(&cx.heap)?;
    let algorithm = algorithm.normalize(cx, Operation::EncryptOrDecrypt)?;
    key.check_algorithm_and_usage(algorithm.identifier, usage)
        .map_err(|error| webcrypto_error(cx, error))?;
    cipher_or_wrap(cx, direction, algorithm, &key, data, None)
}

impl SubtleCrypto {
    pub(crate) fn encrypt<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        encrypt_or_decrypt(cx, args, CipherDirection::Encrypt)
    }

    pub(crate) fn decrypt<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        encrypt_or_decrypt(cx, args, CipherDirection::Decrypt)
    }

    pub(crate) fn sign<'a>(&self, cx: &mut JsScope<'a>, args: Args<'a>) -> Result<'a, JsLocal<'a>> {
        let mut args = ArgumentReader::new(&cx.heap, "sign", args, 3)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let key = args.next().to_crypto_key(&cx.heap)?;
        let data = args.next().to_buffer_source(&cx.heap)?;
        let algorithm = algorithm.normalize(cx, Operation::SignOrVerify)?;
        let operation = SignOperation::new(SignMode::Sign, algorithm, &key)
            .map_err(|error| webcrypto_error(cx, error))?;
        Ok(SubtleCryptoJob::Sign(operation, copy_bytes(&cx.heap, data)?).schedule(cx))
    }

    pub(crate) fn verify<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let mut args = ArgumentReader::new(&cx.heap, "verify", args, 4)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let key = args.next().to_crypto_key(&cx.heap)?;
        let signature = args.next().to_buffer_source(&cx.heap)?;
        let data = args.next().to_buffer_source(&cx.heap)?;
        let algorithm = algorithm.normalize(cx, Operation::SignOrVerify)?;
        let job = SubtleCryptoJob::Verify {
            operation: SignOperation::new(SignMode::Verify, algorithm, &key)
                .map_err(|error| webcrypto_error(cx, error))?,
            signature: copy_bytes(&cx.heap, signature)?,
            data: copy_bytes(&cx.heap, data)?,
        };
        Ok(job.schedule(cx))
    }

    pub(crate) fn digest<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        /// As in WebKit's `CryptoAlgorithmSHA*`.
        const MIN_DIGEST_BYTES_OFF_THREAD: usize = 64;
        let mut args = ArgumentReader::new(&cx.heap, "digest", args, 2)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let data = args.next().to_buffer_source(&cx.heap)?;
        let hash = algorithm.normalize_hash(cx)?;
        let digest = data.with_racy_bytes(&cx.heap, |data| {
            webcrypto::check_data_length(data.len())?;
            Ok((data.len() < MIN_DIGEST_BYTES_OFF_THREAD)
                .then(|| OperationOutput::compute_digest(hash, data)))
        });
        let job = match digest.map_err(|error| webcrypto_error(cx, error))? {
            // It settles in a task of its own, however short the input is.
            Some(digest) => SubtleCryptoJob::Done(Ok(digest)),
            None => SubtleCryptoJob::Digest(hash, copy_bytes(&cx.heap, data)?),
        };
        Ok(job.schedule(cx))
    }

    pub(crate) fn generate_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let mut args = ArgumentReader::new(&cx.heap, "generateKey", args, 3)?;
        let key_args = NewKeyArguments::parse(cx, &mut args)?;
        let algorithm = key_args.algorithm.normalize(cx, Operation::GenerateKey)?;
        let operation =
            GenerateKeyOperation::new(&algorithm, key_args.is_extractable, key_args.usages)
                .map_err(|error| webcrypto_error(cx, error))?;
        if operation.should_run_off_thread() {
            return Ok(SubtleCryptoJob::GenerateKey(operation).schedule(cx));
        }
        promise_from_output(cx, operation.run().map(OperationOutput::from))
    }

    pub(crate) fn derive_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let mut args = ArgumentReader::new(&cx.heap, "deriveKey", args, 5)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let base_key = args.next().to_crypto_key(&cx.heap)?;
        let key_args = NewKeyArguments::parse(cx, &mut args)?;
        let algorithm = algorithm.normalize(cx, Operation::DeriveBits)?;
        let import_operation = key_args.to_import_operation(cx, KeyFormat::RawSecret)?;
        let length_algorithm = key_args.algorithm.normalize(cx, Operation::GetKeyLength)?;
        let operation = base_key
            .check_as_base_key(algorithm.identifier, KeyUsage::DeriveKey)
            .and_then(|()| {
                DeriveBitsOperation::new(algorithm, &base_key, length_algorithm.get_key_length()?)
            });
        Ok(SubtleCryptoJob::DeriveBits(
            operation.map_err(|error| webcrypto_error(cx, error))?,
            Some(import_operation),
        )
        .schedule(cx))
    }

    pub(crate) fn derive_bits<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let mut args = ArgumentReader::new(&cx.heap, "deriveBits", args, 2)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let base_key = args.next().to_crypto_key(&cx.heap)?;
        let length = Some(args.next()).filter(|it| !it.value.is_undefined_or_null());
        let length = length.map(|it| it.to_unsigned_long(cx)).transpose()?;
        let algorithm = algorithm.normalize(cx, Operation::DeriveBits)?;
        let operation = base_key
            .check_as_base_key(algorithm.identifier, KeyUsage::DeriveBits)
            .and_then(|()| DeriveBitsOperation::new(algorithm, &base_key, length));
        Ok(SubtleCryptoJob::DeriveBits(
            operation.map_err(|error| webcrypto_error(cx, error))?,
            None,
        )
        .schedule(cx))
    }

    pub(crate) fn import_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let mut args = ArgumentReader::new(&cx.heap, "importKey", args, 5)?;
        let format = args.next().to_key_format(cx)?;
        let key_data = args.next();
        let mut jwk = None;
        let key_data = if key_data.is_buffer_source() {
            KeyDataArgument::Bytes(key_data.to_buffer_source(&cx.heap)?)
        } else {
            KeyDataArgument::Jwk(jwk.insert(key_data.to_json_web_key(cx)?))
        };
        let import_operation =
            NewKeyArguments::parse(cx, &mut args)?.to_import_operation(cx, format)?;
        let key = match (format, key_data) {
            (KeyFormat::Jwk, KeyDataArgument::Jwk(jwk)) => import_operation.import_jwk(jwk),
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
                with_bytes_within_allocation_limit(&cx.heap, buffer, |bytes| {
                    import_operation.import_bytes(bytes)
                })?
            }
            (_, KeyDataArgument::Jwk(_)) => {
                let received = "[Object: null prototype]";
                return Err(invalid_key_data(&cx.heap, "BufferSource", &received));
            }
        };
        cx.heap.release(jwk)?;
        promise_from_output(cx, key.map(OperationOutput::Key))
    }

    pub(crate) fn export_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let mut args = ArgumentReader::new(&cx.heap, "exportKey", args, 2)?;
        let format = args.next().to_key_format(cx)?;
        let key = args.next().to_crypto_key(&cx.heap)?;
        let exported = match webcrypto::export_key(format, &key)
            .map_err(|error| webcrypto_error(cx, error))?
        {
            ExportedKey::Bytes(bytes) => OperationOutput::Bytes(bytes).into_js(cx)?,
            ExportedKey::Jwk(members) => {
                for bytes in members.iter().filter_map(|(_, value)| value.as_bytes()) {
                    check_allocation_limit(&cx.heap, url_safe_encode_len(bytes), "Output")?;
                }
                cx.heap.create_jwk(&members)?
            }
        };
        Ok(fulfilled_promise_unless_stopped(cx, exported))
    }

    pub(crate) fn wrap_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let mut args = ArgumentReader::new(&cx.heap, "wrapKey", args, 4)?;
        let format = args.next().to_key_format(cx)?;
        let key = args.next().to_crypto_key(&cx.heap)?;
        let wrapping_key = args.next().to_crypto_key(&cx.heap)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let algorithm = normalize_wrap_algorithm(cx, algorithm)?;
        (wrapping_key.check_algorithm_and_usage(algorithm.identifier, KeyUsage::WrapKey))
            .map_err(|error| webcrypto_error(cx, error))?;
        let data = match webcrypto::export_key(format, &key)
            .map_err(|error| webcrypto_error(cx, error))?
        {
            ExportedKey::Bytes(bytes) => bytes,
            ExportedKey::Jwk(members) => {
                // The note in step 13 of https://w3c.github.io/webcrypto/#SubtleCrypto-method-wrapKey
                let block_size = match algorithm.identifier {
                    Algorithm::AesKw => AES_KEY_WRAP_BLOCK_SIZE,
                    _ => 1,
                };
                webcrypto::jwk_to_padded_json(&members, block_size)
                    .map_err(|error| webcrypto_error(cx, error))?
            }
        };
        let operation = CipherOperation::new(
            CipherDirection::Encrypt,
            algorithm,
            &wrapping_key,
            data.len(),
        );
        let operation = operation.map_err(|error| webcrypto_error(cx, error))?;
        run_or_schedule_cipher(cx, operation, data, None)
    }

    pub(crate) fn unwrap_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let mut args = ArgumentReader::new(&cx.heap, "unwrapKey", args, 7)?;
        let format = args.next().to_key_format(cx)?;
        let wrapped_key = args.next().to_buffer_source(&cx.heap)?;
        let unwrapping_key = args.next().to_crypto_key(&cx.heap)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let key_args = NewKeyArguments::parse(cx, &mut args)?;
        let algorithm = normalize_wrap_algorithm(cx, algorithm)?;
        let import_operation = key_args.to_import_operation(cx, format)?;
        (unwrapping_key.check_algorithm_and_usage(algorithm.identifier, KeyUsage::UnwrapKey))
            .map_err(|error| webcrypto_error(cx, error))?;
        cipher_or_wrap(
            cx,
            CipherDirection::Decrypt,
            algorithm,
            &unwrapping_key,
            wrapped_key,
            Some(import_operation),
        )
    }

    pub(crate) fn get_public_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let mut args = ArgumentReader::new(&cx.heap, "getPublicKey", args, 2)?;
        let key = args.next().to_crypto_key(&cx.heap)?;
        let usages = args.next().to_key_usages(cx)?;
        let public = key.get_public_key(usages);
        promise_from_output(cx, public.map(OperationOutput::Key))
    }

    pub(crate) fn encapsulate_bits<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let mut args = ArgumentReader::new(&cx.heap, "encapsulateBits", args, 2)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let encapsulation_key = args.next().to_crypto_key(&cx.heap)?;
        let algorithm = algorithm
            .normalize(cx, Operation::EncapsulateOrDecapsulate)?
            .identifier;
        let (ciphertext, shared_key) =
            webcrypto::encapsulate(algorithm, &encapsulation_key, KeyUsage::EncapsulateBits)
                .map_err(|error| webcrypto_error(cx, error))?;
        let bits = EncapsulatedBits {
            shared_key: (cx.heap)
                .create_array_buffer_from_vec(shared_key.into_vec_without_zeroing())?,
            ciphertext: cx.heap.create_array_buffer_from_vec(ciphertext)?,
        }
        .into_js(&cx.heap)?;
        Ok(fulfilled_promise_unless_stopped(cx, bits))
    }

    pub(crate) fn encapsulate_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let mut args = ArgumentReader::new(&cx.heap, "encapsulateKey", args, 5)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let encapsulation_key = args.next().to_crypto_key(&cx.heap)?;
        let key_args = NewKeyArguments::parse(cx, &mut args)?;
        let algorithm = algorithm
            .normalize(cx, Operation::EncapsulateOrDecapsulate)?
            .identifier;
        let import_operation = key_args.to_import_operation(cx, KeyFormat::RawSecret)?;
        let (ciphertext, shared_key) =
            webcrypto::encapsulate(algorithm, &encapsulation_key, KeyUsage::EncapsulateKey)
                .map_err(|error| webcrypto_error(cx, error))?;
        let shared_key = import_operation
            .import_bytes(shared_key[..].into())
            .map_err(|error| webcrypto_error(cx, error))?;
        let encapsulated = EncapsulatedKey {
            ciphertext: cx.heap.create_array_buffer_from_vec(ciphertext)?,
            shared_key: CryptoKey::create(&cx.heap, shared_key),
        }
        .into_js(&cx.heap)?;
        Ok(fulfilled_promise_unless_stopped(cx, encapsulated))
    }

    pub(crate) fn decapsulate_bits<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let mut args = ArgumentReader::new(&cx.heap, "decapsulateBits", args, 3)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let decapsulation_key = args.next().to_crypto_key(&cx.heap)?;
        let ciphertext = args.next().to_buffer_source(&cx.heap)?;
        let algorithm = algorithm
            .normalize(cx, Operation::EncapsulateOrDecapsulate)?
            .identifier;
        let shared_key = with_bytes_within_allocation_limit(&cx.heap, ciphertext, |ciphertext| {
            let usage = KeyUsage::DecapsulateBits;
            webcrypto::decapsulate(algorithm, &decapsulation_key, usage, ciphertext)
        })?;
        promise_from_output(cx, shared_key.map(OperationOutput::Bytes))
    }

    pub(crate) fn decapsulate_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        args: Args<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let mut args = ArgumentReader::new(&cx.heap, "decapsulateKey", args, 6)?;
        let algorithm = args.next().to_algorithm_identifier(cx)?;
        let decapsulation_key = args.next().to_crypto_key(&cx.heap)?;
        let ciphertext = args.next().to_buffer_source(&cx.heap)?;
        let key_args = NewKeyArguments::parse(cx, &mut args)?;
        let algorithm = algorithm
            .normalize(cx, Operation::EncapsulateOrDecapsulate)?
            .identifier;
        let import_operation = key_args.to_import_operation(cx, KeyFormat::RawSecret)?;
        let shared_key = with_bytes_within_allocation_limit(&cx.heap, ciphertext, |ciphertext| {
            let usage = KeyUsage::DecapsulateKey;
            webcrypto::decapsulate(algorithm, &decapsulation_key, usage, ciphertext)
        })?;
        promise_from_output(
            cx,
            shared_key
                .and_then(|it| OperationOutput::bytes_or_imported_key(it, Some(import_operation))),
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
        let Some(operation) =
            operation.with_first_characters(&cx.heap, SupportsOperation::from_name)?
        else {
            return Ok(false);
        };
        let is_supported = |cx: &mut JsScope<'a>, algorithm, operation| -> Result<'a, bool> {
            Ok(normalize_if_valid(cx, algorithm, operation)?.is_some())
        };
        match (operation, additional_algorithm) {
            (SupportsOperation::Digest, _) => Ok(algorithm.normalize_hash_or_none(cx)?.is_some()),
            (SupportsOperation::GetPublicKey, _) => {
                let algorithm = algorithm.normalize_or_none(cx, Operation::ExportKey)?;
                Ok(algorithm.is_some_and(|it| it.identifier.is_asymmetric()))
            }
            (SupportsOperation::DeriveBits, _) => supports_derive_bits(cx, algorithm, length),
            (SupportsOperation::DeriveKey, None) => Ok(false),
            (SupportsOperation::DeriveKey, Some(derived_key_algorithm)) => {
                if !is_supported(cx, derived_key_algorithm, Operation::ImportKey)? {
                    return Ok(false);
                }
                let derived_key_algorithm =
                    derived_key_algorithm.normalize_or_none(cx, Operation::GetKeyLength)?;
                let Some(Ok(length)) = derived_key_algorithm.map(|it| it.get_key_length()) else {
                    return Ok(false);
                };
                supports_derive_bits(cx, algorithm, length)
            }
            (SupportsOperation::WrapOrUnwrapKey(key_operation), wrapped_key_algorithm) => {
                if let Some(wrapped_key_algorithm) = wrapped_key_algorithm
                    && !is_supported(cx, wrapped_key_algorithm, key_operation)?
                {
                    return Ok(false);
                }
                Ok(is_supported(cx, algorithm, Operation::WrapOrUnwrapKey)?
                    || is_supported(cx, algorithm, Operation::EncryptOrDecrypt)?)
            }
            (SupportsOperation::EncapsulateOrDecapsulateKey, shared_key_algorithm) => {
                if let Some(shared_key_algorithm) = shared_key_algorithm
                    && !(algorithm
                        .normalize_or_none(cx, Operation::EncapsulateOrDecapsulate)?
                        .is_some()
                        && normalize_if_valid(cx, shared_key_algorithm, Operation::ImportKey)?
                            .is_some_and(|it| it.can_import_raw_secret()))
                {
                    return Ok(false);
                }
                is_supported(cx, algorithm, Operation::EncapsulateOrDecapsulate)
            }
            (SupportsOperation::Other(operation), _) => is_supported(cx, algorithm, operation),
        }
    }
}

enum SupportsOperation {
    Digest,
    GetPublicKey,
    DeriveBits,
    DeriveKey,
    /// The operation on the inner key: export for wrap, import for unwrap.
    WrapOrUnwrapKey(Operation),
    EncapsulateOrDecapsulateKey,
    Other(Operation),
}

impl SupportsOperation {
    fn from_name(name: &[u8]) -> Option<Self> {
        Some(match name {
            b"digest" => Self::Digest,
            b"getPublicKey" => Self::GetPublicKey,
            b"deriveBits" => Self::DeriveBits,
            b"deriveKey" => Self::DeriveKey,
            b"wrapKey" => Self::WrapOrUnwrapKey(Operation::ExportKey),
            b"unwrapKey" => Self::WrapOrUnwrapKey(Operation::ImportKey),
            b"encapsulateKey" | b"decapsulateKey" => Self::EncapsulateOrDecapsulateKey,
            b"encapsulateBits" | b"decapsulateBits" => {
                Self::Other(Operation::EncapsulateOrDecapsulate)
            }
            b"encrypt" | b"decrypt" => Self::Other(Operation::EncryptOrDecrypt),
            b"sign" | b"verify" => Self::Other(Operation::SignOrVerify),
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
    let algorithm = normalize_if_valid(cx, algorithm, Operation::DeriveBits)?;
    Ok(algorithm.is_some_and(|it| webcrypto::can_derive_bits(&it.params, length)))
}

fn normalize_if_valid<'a>(
    cx: &mut JsScope<'a>,
    algorithm: AlgorithmIdentifier<'a>,
    operation: Operation,
) -> Result<'a, Option<NormalizedAlgorithm>> {
    Ok(algorithm
        .normalize_or_none(cx, operation)?
        .filter(|it| it.validate().is_ok()))
}
