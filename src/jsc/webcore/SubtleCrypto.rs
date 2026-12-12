//! https://w3c.github.io/webcrypto/#subtlecrypto-interface

use core::fmt::Display;

use bstr::BStr;
use bun_boringssl_sys::Direction;
use bun_core::{RacyBytes, SensitiveBytes};
use bun_crypto::jwk;
use bun_crypto::key::Key;
use bun_crypto::web::{
    self, Algorithm, Cipher, Derive, Exported, Format, Generate, Generated, Hash, KeyData,
    Normalized, Operation, Signature, Usages,
};

use super::crypto_idl::{
    AlgorithmIdentifier, Arguments, Buffer, LONGER_THAN_ANY_NAME, OrThrow as _, Value, caught,
    check_size, copy, parse_jwk,
};
use super::crypto_key::create_usages;
use super::{CryptoKey, DomContext};
use crate::bindgen::{Error, JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result};
use crate::generated_bindgen::subtle_crypto::{
    CryptoKeyPair, EncapsulatedBits, EncapsulatedKey, JwkMember, JwkTypeOrCurve,
};
use crate::{
    Completion, ErrorCode, JSObject, JSPromise, JSPromiseStrong, Job, JobContext, JsResult,
    JsThread,
};

pub struct SubtleCrypto;

type Values<'a> = &'a [JsLocal<'a>];
type Promise<'a> = Result<'a, JsLocal<'a>>;

/// What to make of the bytes that an operation results in.
struct Import {
    format: Format,
    algorithm: Normalized,
    is_extractable: bool,
    usages: Usages,
}

impl Import {
    fn run(&self, data: KeyData<'_>) -> web::Result<web::CryptoKey> {
        web::import_key(data, &self.algorithm, self.is_extractable, self.usages)
    }

    fn run_on_bytes(&self, bytes: RacyBytes<'_>) -> web::Result<web::CryptoKey> {
        self.run(KeyData::Bytes(self.format, bytes))
    }
}

enum Outcome {
    Bytes(SensitiveBytes),
    Boolean(bool),
    Generated(Generated),
    WrappedJwk(SensitiveBytes, Import),
}

impl Outcome {
    fn of(bytes: SensitiveBytes, import: Option<Import>) -> web::Result<Self> {
        Ok(match import {
            None => Self::Bytes(bytes),
            Some(import) if import.format == Format::Jwk => Self::WrappedJwk(bytes, import),
            Some(import) => Self::Generated(Generated::Key(import.run_on_bytes(bytes[..].into())?)),
        })
    }

    fn digest(hash: Hash, data: RacyBytes<'_>) -> Self {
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
            Self::Generated(Generated::Key(key)) => key_value(heap, key),
            Self::Generated(Generated::Pair { public, private }) => CryptoKeyPair {
                private_key: heap.create_crypto_key(private),
                public_key: heap.create_crypto_key(public),
            }
            .into_js(heap)?,
            Self::WrappedJwk(json, import) => {
                let jwk = parse_jwk(cx, &json)?;
                let key = import.run(KeyData::Jwk(&jwk)).or_throw(cx)?;
                key_value(&cx.heap, key)
            }
        })
    }
}

enum Work {
    Digest(Hash, SensitiveBytes),
    Generate(Generate),
    Cipher(Cipher, SensitiveBytes, Option<Import>),
    Sign(Signature, SensitiveBytes),
    Verify {
        with: Signature,
        signature: Vec<u8>,
        data: SensitiveBytes,
    },
    Derive(Derive, Option<Import>),
    Done(web::Result<Outcome>),
}

impl Work {
    fn finish(self) -> web::Result<Outcome> {
        match self {
            Self::Digest(hash, data) => Ok(Outcome::digest(hash, data[..].into())),
            Self::Generate(generate) => generate.run().map(Outcome::Generated),
            Self::Cipher(cipher, data, import) => Outcome::of(cipher.run(&data)?, import),
            Self::Sign(with, data) => with.sign(&data).map(|it| Outcome::Bytes(it.into())),
            Self::Verify {
                with,
                signature,
                data,
            } => with.verify(&signature, &data).map(Outcome::Boolean),
            Self::Derive(derive, import) => Outcome::of(derive.run()?, import),
            Self::Done(outcome) => outcome,
        }
    }

    fn schedule<'a>(self, cx: &mut JsScope<'a>) -> Promise<'a> {
        let promise = JSPromiseStrong::init(cx.global());
        let value = JsLocal::new(&cx.heap, promise.value());
        match self {
            Self::Done(_) => Job::<Self>::run_inline(&cx.js_thread(), self, promise),
            _ => Job::<Self>::schedule(&cx.js_thread(), self, promise),
        }
        Ok(value)
    }
}

impl JobContext for Work {
    type OffThread = Self;
    type Js = JSPromiseStrong;

    fn run(this: &mut Self, done: Completion<Self>) -> Option<Completion<Self>> {
        let work = core::mem::replace(this, Self::Done(Err(web::Error::operation_failed())));
        *this = Self::Done(work.finish());
        Some(done)
    }

    fn then(this: Self, mut promise: JSPromiseStrong, thread: &JsThread<'_>) -> JsResult<()> {
        let Self::Done(outcome) = this else {
            return Ok(());
        };
        JsScope::of(thread.global(), |cx| {
            let promise = promise.swap();
            let object = JsLocal::new(&cx.heap, promise.to_js()).downcast::<JSObject>();
            let Some(cx) = object.and_then(|it| cx.in_realm_of(it)) else {
                return Ok(());
            };
            match outcome.or_throw(cx).and_then(|it| it.into_js(cx)) {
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

fn key_value<'a>(heap: &JsHeap<'a>, key: web::CryptoKey) -> JsLocal<'a> {
    heap.create_crypto_key(key).as_value().as_value()
}

fn fulfilled<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Promise<'a> {
    let context = DomContext::current(&cx.heap);
    let promise = match context.is_stopped() || context.is_js_execution_forbidden() {
        true => JSPromise::create(cx.global()).to_js(),
        false => JSPromise::resolved_promise_value(cx.global(), value.to_js()),
    };
    Ok(JsLocal::new(&cx.heap, promise))
}

fn settled<'a>(cx: &mut JsScope<'a>, outcome: web::Result<Outcome>) -> Promise<'a> {
    let value = outcome.or_throw(cx)?.into_js(cx)?;
    fulfilled(cx, value)
}

/// It shows nothing of the key.
#[cold]
fn invalid_key_data<'a>(heap: &JsHeap<'a>, expected: &str, received: &dyn Display) -> Error<'a> {
    heap.error_with_code(
        ErrorCode::INVALID_ARG_TYPE,
        format_args!(
            "The \"keyData\" argument must be an instance of {expected}. Received {received}"
        ),
    )
}

fn copy_secret<'a>(heap: &JsHeap<'a>, buffer: Buffer<'a>) -> Result<'a, SensitiveBytes> {
    copy(heap, buffer).map(Into::into)
}

impl<'a> JsHeap<'a> {
    pub fn create_subtle_crypto(&self) -> JsWrapper<'a, SubtleCrypto> {
        SubtleCrypto.into_js(self)
    }

    pub fn create_jwk(&self, members: &jwk::Members<'_>) -> Result<'a, JsLocal<'a>> {
        const ROOM_OF_EMPTY_OBJECT: usize = 6;
        let room = Some(members.len()).filter(|it| *it > ROOM_OF_EMPTY_OBJECT);
        let object = self.create_object_with_room_for(room.unwrap_or(0));
        for (name, value) in members {
            let value = match value {
                jwk::Value::Text(text) => {
                    match (JwkTypeOrCurve::SPELLINGS.iter()).find(|it| it.1[0] == *text) {
                        Some((known, _)) => known.to_js_string(self).as_value(),
                        None => self.create_latin1_string(text.as_bytes()).as_value(),
                    }
                }
                jwk::Value::True => JsLocal::boolean(true),
                jwk::Value::Operations(usages) => create_usages(self, *usages)?.as_value(),
                jwk::Value::Bytes(_) | jwk::Value::Secret(_) => {
                    let bytes = value.bytes().unwrap_or_default();
                    let len = jwk::encoded_len(bytes);
                    (self.try_create_latin1_string_with(len, |to| jwk::encode(bytes, to))?)
                        .as_value()
                }
            };
            let name = JwkMember::SPELLINGS[*name as usize].0.to_js_string(self);
            object.upcast().put_under_atom(self, name, value)?;
        }
        Ok(object.as_seen().as_value())
    }
}

impl CryptoKey {
    /// `keyObject.toCryptoKey()`
    pub fn from_key_object<'a>(
        cx: &mut JsScope<'a>,
        key: &Key,
        algorithm: JsLocal<'a>,
        extractable: JsLocal<'a>,
        usages: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        let algorithm = Value::for_key_object(algorithm).algorithm(cx)?;
        let algorithm = algorithm.normalize(cx, Operation::ImportKey)?;
        let usages = Value::for_key_object(usages).usages(cx)?;
        let is_extractable = extractable.to_boolean();
        let key = web::import_key(KeyData::Key(key), &algorithm, is_extractable, usages);
        let key = key.or_throw(cx)?;
        Ok(cx.heap.create_crypto_key(key))
    }
}

/// The last three arguments of a method that makes a key.
struct KeyToMake<'a> {
    algorithm: AlgorithmIdentifier<'a>,
    is_extractable: bool,
    usages: Usages,
}

impl<'a> KeyToMake<'a> {
    fn take(cx: &mut JsScope<'a>, args: &mut Arguments<'a>) -> Result<'a, Self> {
        Ok(Self {
            algorithm: args.take().algorithm(cx)?,
            is_extractable: args.take().boolean(),
            usages: args.take().usages(cx)?,
        })
    }

    fn normalize(&self, cx: &mut JsScope<'a>, format: Format) -> Result<'a, Import> {
        Ok(Import {
            format,
            algorithm: self.algorithm.normalize(cx, Operation::ImportKey)?,
            is_extractable: self.is_extractable,
            usages: self.usages,
        })
    }
}

fn normalize_to_wrap<'a>(
    cx: &mut JsScope<'a>,
    algorithm: AlgorithmIdentifier<'a>,
) -> Result<'a, Normalized> {
    match algorithm.normalized(cx, Operation::WrapKey)? {
        Some(normalized) => Ok(normalized),
        None => algorithm.normalize(cx, Operation::Encrypt),
    }
}

fn run_cipher<'a>(
    cx: &mut JsScope<'a>,
    cipher: Cipher,
    data: SensitiveBytes,
    import: Option<Import>,
) -> Promise<'a> {
    let is_slow = cipher.is_slow();
    let work = Work::Cipher(cipher, data, import);
    match is_slow {
        true => work.schedule(cx),
        false => settled(cx, work.finish()),
    }
}

fn run_cipher_on_buffer<'a>(
    cx: &mut JsScope<'a>,
    direction: Direction,
    algorithm: Normalized,
    key: &web::CryptoKey,
    data: Buffer<'a>,
    import: Option<Import>,
) -> Promise<'a> {
    let len = data.with_racy_bytes(&cx.heap, |it| it.len());
    let cipher = Cipher::new(direction, algorithm, key, len).or_throw(cx)?;
    let data = copy_secret(&cx.heap, data)?;
    run_cipher(cx, cipher, data, import)
}

fn encrypt_or_decrypt<'a>(
    cx: &mut JsScope<'a>,
    values: Values<'a>,
    method: &'static str,
    direction: Direction,
    usage: Usages,
) -> Promise<'a> {
    let mut args = Arguments::new(&cx.heap, method, values, 3)?;
    let algorithm = args.take().algorithm(cx)?;
    let key = args.take().key(&cx.heap)?;
    let data = args.take().buffer(&cx.heap)?;
    let algorithm = algorithm.normalize(cx, Operation::Encrypt)?;
    key.check_use(algorithm.algorithm, usage).or_throw(cx)?;
    run_cipher_on_buffer(cx, direction, algorithm, &key, data, None)
}

#[expect(
    clippy::unused_self,
    reason = "there is one for a realm, and it has no state"
)]
impl SubtleCrypto {
    pub(crate) fn encrypt<'a>(&self, cx: &mut JsScope<'a>, values: Values<'a>) -> Promise<'a> {
        encrypt_or_decrypt(cx, values, "encrypt", Direction::Encrypt, Usages::ENCRYPT)
    }

    pub(crate) fn decrypt<'a>(&self, cx: &mut JsScope<'a>, values: Values<'a>) -> Promise<'a> {
        encrypt_or_decrypt(cx, values, "decrypt", Direction::Decrypt, Usages::DECRYPT)
    }

    pub(crate) fn sign<'a>(&self, cx: &mut JsScope<'a>, values: Values<'a>) -> Promise<'a> {
        let mut args = Arguments::new(&cx.heap, "sign", values, 3)?;
        let algorithm = args.take().algorithm(cx)?;
        let key = args.take().key(&cx.heap)?;
        let data = args.take().buffer(&cx.heap)?;
        let algorithm = algorithm.normalize(cx, Operation::Sign)?;
        let with = Signature::new(algorithm, &key, Usages::SIGN).or_throw(cx)?;
        Work::Sign(with, copy_secret(&cx.heap, data)?).schedule(cx)
    }

    pub(crate) fn verify<'a>(&self, cx: &mut JsScope<'a>, values: Values<'a>) -> Promise<'a> {
        let mut args = Arguments::new(&cx.heap, "verify", values, 4)?;
        let algorithm = args.take().algorithm(cx)?;
        let key = args.take().key(&cx.heap)?;
        let signature = args.take().buffer(&cx.heap)?;
        let data = args.take().buffer(&cx.heap)?;
        let algorithm = algorithm.normalize(cx, Operation::Sign)?;
        Work::Verify {
            with: Signature::new(algorithm, &key, Usages::VERIFY).or_throw(cx)?,
            signature: copy(&cx.heap, signature)?,
            data: copy_secret(&cx.heap, data)?,
        }
        .schedule(cx)
    }

    pub(crate) fn digest<'a>(&self, cx: &mut JsScope<'a>, values: Values<'a>) -> Promise<'a> {
        const WORTH_A_THREAD: usize = 64;
        let mut args = Arguments::new(&cx.heap, "digest", values, 2)?;
        let algorithm = args.take().algorithm(cx)?;
        let data = args.take().buffer(&cx.heap)?;
        let hash = algorithm.normalize_hash(cx)?;
        let digest = data.with_racy_bytes(&cx.heap, |data| {
            web::check_digest_input(data.len())?;
            Ok((data.len() < WORTH_A_THREAD).then(|| Outcome::digest(hash, data)))
        });
        match digest.or_throw(cx)? {
            Some(digest) => Work::Done(Ok(digest)),
            None => Work::Digest(hash, copy_secret(&cx.heap, data)?),
        }
        .schedule(cx)
    }

    pub(crate) fn generate_key<'a>(&self, cx: &mut JsScope<'a>, values: Values<'a>) -> Promise<'a> {
        let mut args = Arguments::new(&cx.heap, "generateKey", values, 3)?;
        let key = KeyToMake::take(cx, &mut args)?;
        let algorithm = key.algorithm.normalize(cx, Operation::GenerateKey)?;
        let generate = Generate::new(&algorithm, key.is_extractable, key.usages).or_throw(cx)?;
        match generate.is_slow() {
            true => Work::Generate(generate).schedule(cx),
            false => settled(cx, generate.run().map(Outcome::Generated)),
        }
    }

    pub(crate) fn derive_key<'a>(&self, cx: &mut JsScope<'a>, values: Values<'a>) -> Promise<'a> {
        let mut args = Arguments::new(&cx.heap, "deriveKey", values, 5)?;
        let algorithm = args.take().algorithm(cx)?;
        let key = args.take().key(&cx.heap)?;
        let derived = KeyToMake::take(cx, &mut args)?;
        let algorithm = algorithm.normalize(cx, Operation::DeriveBits)?;
        let import = derived.normalize(cx, Format::RawSecret)?;
        let for_length = derived.algorithm.normalize(cx, Operation::GetKeyLength)?;
        let derive = Derive::check_use(&key, algorithm.algorithm, Usages::DERIVE_KEY)
            .and_then(|()| Derive::new(algorithm, &key, for_length.key_length()?));
        Work::Derive(derive.or_throw(cx)?, Some(import)).schedule(cx)
    }

    pub(crate) fn derive_bits<'a>(&self, cx: &mut JsScope<'a>, values: Values<'a>) -> Promise<'a> {
        let mut args = Arguments::new(&cx.heap, "deriveBits", values, 2)?;
        let algorithm = args.take().algorithm(cx)?;
        let key = args.take().key(&cx.heap)?;
        let length = Some(args.take()).filter(|it| !it.value.is_undefined_or_null());
        let length = length.map(|it| it.unsigned_long(cx)).transpose()?;
        let algorithm = algorithm.normalize(cx, Operation::DeriveBits)?;
        let derive = Derive::check_use(&key, algorithm.algorithm, Usages::DERIVE_BITS)
            .and_then(|()| Derive::new(algorithm, &key, length));
        Work::Derive(derive.or_throw(cx)?, None).schedule(cx)
    }

    pub(crate) fn import_key<'a>(&self, cx: &mut JsScope<'a>, values: Values<'a>) -> Promise<'a> {
        let mut args = Arguments::new(&cx.heap, "importKey", values, 5)?;
        let format = args.take().format(cx)?;
        let data = args.take();
        let converted = match data.is_buffer() {
            true => Ok(data.buffer(&cx.heap)?),
            false => Err(data.json_web_key(cx)?),
        };
        let import = KeyToMake::take(cx, &mut args)?.normalize(cx, format)?;
        let key = match (format, &converted) {
            (Format::Jwk, Err(jwk)) => import.run(KeyData::Jwk(jwk)),
            (Format::Jwk, Ok(buffer)) => {
                let class = BStr::new(match buffer.to_js().is_buffer(cx.global()) {
                    true => &b"Buffer"[..],
                    false => buffer.to_js().get_class_info_name().unwrap_or_default(),
                });
                let received = format_args!("an instance of {class}");
                return Err(invalid_key_data(&cx.heap, "JsonWebKey", &received));
            }
            (_, Ok(buffer)) => buffer.with_racy_bytes(&cx.heap, |bytes| {
                check_size(&cx.heap, bytes.len(), "Input").map(|()| import.run_on_bytes(bytes))
            })?,
            (_, Err(_)) => {
                let received = "[Object: null prototype]";
                return Err(invalid_key_data(&cx.heap, "BufferSource", &received));
            }
        };
        settled(cx, key.map(Generated::Key).map(Outcome::Generated))
    }

    pub(crate) fn export_key<'a>(&self, cx: &mut JsScope<'a>, values: Values<'a>) -> Promise<'a> {
        let mut args = Arguments::new(&cx.heap, "exportKey", values, 2)?;
        let format = args.take().format(cx)?;
        let key = args.take().key(&cx.heap)?;
        let exported = match web::export_key(format, &key).or_throw(cx)? {
            Exported::Bytes(bytes) => Outcome::Bytes(bytes).into_js(cx)?,
            Exported::Jwk(jwk) => {
                for bytes in jwk.iter().filter_map(|it| it.1.bytes()) {
                    check_size(&cx.heap, jwk::encoded_len(bytes), "Output")?;
                }
                cx.heap.create_jwk(&jwk)?
            }
        };
        fulfilled(cx, exported)
    }

    pub(crate) fn wrap_key<'a>(&self, cx: &mut JsScope<'a>, values: Values<'a>) -> Promise<'a> {
        let mut args = Arguments::new(&cx.heap, "wrapKey", values, 4)?;
        let format = args.take().format(cx)?;
        let key = args.take().key(&cx.heap)?;
        let wrapping_key = args.take().key(&cx.heap)?;
        let algorithm = args.take().algorithm(cx)?;
        let algorithm = normalize_to_wrap(cx, algorithm)?;
        (wrapping_key.check_use(algorithm.algorithm, Usages::WRAP_KEY)).or_throw(cx)?;
        let data = match web::export_key(format, &key).or_throw(cx)? {
            Exported::Bytes(bytes) => bytes,
            Exported::Jwk(jwk) => {
                let block = if algorithm.algorithm == Algorithm::AesKw {
                    8
                } else {
                    1
                };
                web::to_json(&jwk, block).or_throw(cx)?
            }
        };
        let cipher = Cipher::new(Direction::Encrypt, algorithm, &wrapping_key, data.len());
        let cipher = cipher.or_throw(cx)?;
        run_cipher(cx, cipher, data, None)
    }

    pub(crate) fn unwrap_key<'a>(&self, cx: &mut JsScope<'a>, values: Values<'a>) -> Promise<'a> {
        let mut args = Arguments::new(&cx.heap, "unwrapKey", values, 7)?;
        let format = args.take().format(cx)?;
        let data = args.take().buffer(&cx.heap)?;
        let key = args.take().key(&cx.heap)?;
        let algorithm = args.take().algorithm(cx)?;
        let unwrapped = KeyToMake::take(cx, &mut args)?;
        let algorithm = normalize_to_wrap(cx, algorithm)?;
        let import = unwrapped.normalize(cx, format)?;
        (key.check_use(algorithm.algorithm, Usages::UNWRAP_KEY)).or_throw(cx)?;
        run_cipher_on_buffer(cx, Direction::Decrypt, algorithm, &key, data, Some(import))
    }

    pub(crate) fn get_public_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        values: Values<'a>,
    ) -> Promise<'a> {
        let mut args = Arguments::new(&cx.heap, "getPublicKey", values, 2)?;
        let key = args.take().key(&cx.heap)?;
        let usages = args.take().usages(cx)?;
        let public = web::get_public_key(&key, usages);
        settled(cx, public.map(Generated::Key).map(Outcome::Generated))
    }

    pub(crate) fn encapsulate_bits<'a>(
        &self,
        cx: &mut JsScope<'a>,
        values: Values<'a>,
    ) -> Promise<'a> {
        let mut args = Arguments::new(&cx.heap, "encapsulateBits", values, 2)?;
        let algorithm = args.take().algorithm(cx)?;
        let key = args.take().key(&cx.heap)?;
        let algorithm = algorithm.normalize(cx, Operation::Encapsulate)?.algorithm;
        let (ciphertext, shared_key) =
            web::encapsulate(algorithm, &key, Usages::ENCAPSULATE_BITS).or_throw(cx)?;
        let bits = EncapsulatedBits {
            shared_key: (cx.heap).create_array_buffer_from_vec(shared_key.into_vec())?,
            ciphertext: cx.heap.create_array_buffer_from_vec(ciphertext)?,
        }
        .into_js(&cx.heap)?;
        fulfilled(cx, bits)
    }

    pub(crate) fn encapsulate_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        values: Values<'a>,
    ) -> Promise<'a> {
        let mut args = Arguments::new(&cx.heap, "encapsulateKey", values, 5)?;
        let algorithm = args.take().algorithm(cx)?;
        let key = args.take().key(&cx.heap)?;
        let shared = KeyToMake::take(cx, &mut args)?;
        let algorithm = algorithm.normalize(cx, Operation::Encapsulate)?.algorithm;
        let import = shared.normalize(cx, Format::RawSecret)?;
        let (ciphertext, shared_key) =
            web::encapsulate(algorithm, &key, Usages::ENCAPSULATE_KEY).or_throw(cx)?;
        let shared_key = import.run_on_bytes(shared_key[..].into()).or_throw(cx)?;
        let encapsulated = EncapsulatedKey {
            ciphertext: cx.heap.create_array_buffer_from_vec(ciphertext)?,
            shared_key: cx.heap.create_crypto_key(shared_key),
        }
        .into_js(&cx.heap)?;
        fulfilled(cx, encapsulated)
    }

    pub(crate) fn decapsulate_bits<'a>(
        &self,
        cx: &mut JsScope<'a>,
        values: Values<'a>,
    ) -> Promise<'a> {
        let mut args = Arguments::new(&cx.heap, "decapsulateBits", values, 3)?;
        let algorithm = args.take().algorithm(cx)?;
        let key = args.take().key(&cx.heap)?;
        let ciphertext = args.take().buffer(&cx.heap)?;
        let algorithm = algorithm.normalize(cx, Operation::Encapsulate)?.algorithm;
        let shared_key = ciphertext.with_racy_bytes(&cx.heap, |ciphertext| {
            check_size(&cx.heap, ciphertext.len(), "Input")
                .map(|()| web::decapsulate(algorithm, &key, Usages::DECAPSULATE_BITS, ciphertext))
        })?;
        settled(cx, shared_key.and_then(|it| Outcome::of(it, None)))
    }

    pub(crate) fn decapsulate_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        values: Values<'a>,
    ) -> Promise<'a> {
        let mut args = Arguments::new(&cx.heap, "decapsulateKey", values, 6)?;
        let algorithm = args.take().algorithm(cx)?;
        let key = args.take().key(&cx.heap)?;
        let ciphertext = args.take().buffer(&cx.heap)?;
        let shared = KeyToMake::take(cx, &mut args)?;
        let algorithm = algorithm.normalize(cx, Operation::Encapsulate)?.algorithm;
        let import = shared.normalize(cx, Format::RawSecret)?;
        let shared_key = ciphertext.with_racy_bytes(&cx.heap, |ciphertext| {
            check_size(&cx.heap, ciphertext.len(), "Input")
                .map(|()| web::decapsulate(algorithm, &key, Usages::DECAPSULATE_KEY, ciphertext))
        })?;
        settled(cx, shared_key.and_then(|it| Outcome::of(it, Some(import))))
    }

    /// https://wicg.github.io/webcrypto-modern-algos/#SubtleCrypto-method-supports
    pub(crate) fn supports<'a>(cx: &mut JsScope<'a>, values: Values<'a>) -> Result<'a, bool> {
        use Operation::*;
        let mut args = Arguments::new(&cx.heap, "supports", values, 2)?;
        let method = args.take().string(cx)?;
        let algorithm = args.take().algorithm(cx)?;
        let (mut length, other) = match args.take() {
            last if last.value.is_undefined_or_null() => (None, None),
            last if last.value.to_js().is_number() => (Some(last.unsigned_long(cx)?), None),
            last => (None, Some(last.algorithm(cx)?)),
        };
        let method = method.view(&cx.heap)?;
        let method = method
            .to_encoded_slice()
            .trunc(LONGER_THAN_ANY_NAME)
            .to_utf8();
        let is_supported = match (&*method, other) {
            (b"deriveKey", None) => false,
            (b"deriveKey", Some(other)) => {
                valid(cx, other, ImportKey)?.is_some()
                    && match other
                        .normalized(cx, GetKeyLength)?
                        .map(|it| it.key_length())
                    {
                        Some(Ok(bits)) => {
                            length = bits;
                            true
                        }
                        _ => false,
                    }
            }
            (b"wrapKey", Some(other)) => valid(cx, other, ExportKey)?.is_some(),
            (b"unwrapKey", Some(other)) => valid(cx, other, ImportKey)?.is_some(),
            (b"encapsulateKey" | b"decapsulateKey", Some(other)) => {
                algorithm.normalized(cx, Encapsulate)?.is_some()
                    && valid(cx, other, ImportKey)?.is_some_and(|it| it.takes_shared_key())
            }
            _ => true,
        };
        if !is_supported {
            return Ok(false);
        }
        let operation = match &*method {
            b"digest" => {
                let hash = algorithm.try_normalize_hash(cx);
                return Ok(caught(cx, hash)?.is_some_and(|it| it.is_ok()));
            }
            b"getPublicKey" => {
                let algorithm = algorithm.normalized(cx, ExportKey)?;
                return Ok(algorithm.is_some_and(|it| it.algorithm.is_asymmetric()));
            }
            b"deriveBits" | b"deriveKey" => {
                let algorithm = valid(cx, algorithm, DeriveBits)?;
                return Ok(algorithm.is_some_and(|it| web::can_derive(&it.params, length)));
            }
            b"wrapKey" | b"unwrapKey" if valid(cx, algorithm, WrapKey)?.is_some() => {
                return Ok(true);
            }
            b"encrypt" | b"decrypt" | b"wrapKey" | b"unwrapKey" => Encrypt,
            b"sign" | b"verify" => Sign,
            b"generateKey" => GenerateKey,
            b"importKey" => ImportKey,
            b"exportKey" => ExportKey,
            b"encapsulateBits" | b"encapsulateKey" | b"decapsulateBits" | b"decapsulateKey" => {
                Encapsulate
            }
            _ => return Ok(false),
        };
        Ok(valid(cx, algorithm, operation)?.is_some())
    }
}

fn valid<'a>(
    cx: &mut JsScope<'a>,
    algorithm: AlgorithmIdentifier<'a>,
    operation: Operation,
) -> Result<'a, Option<Normalized>> {
    Ok(algorithm
        .normalized(cx, operation)?
        .filter(|it| it.validate().is_ok()))
}
