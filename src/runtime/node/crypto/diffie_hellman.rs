//! `DiffieHellman`, `DiffieHellmanGroup`, `ECDH` and `crypto.diffieHellman()`.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_boringssl_sys::{
    BIGNUM, BN_R_BITS_TOO_SMALL, ClearErrorOnReturn, DH, DH_R_BAD_GENERATOR, EC_GROUP, ERR_LIB_BN,
    ERR_LIB_DH, OBJ_nid2sn, OwnedBignum, OwnedDh, OwnedEcKey, OwnedEvpPkey, PointConversionForm,
    builtin_curves, put_error,
};
use bun_core::SensitiveBytes;
use bun_crypto::key::{AsymmetricAlgorithm, KeyType};
use bun_crypto::{DhPublicKeyError, ErrorQueue, dh, ec};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result};
use bun_jsc::{ErrorCode, JSArray};
use bun_sort::SharedSort as _;

use super::byte_source::ByteSource;
use super::cell::HeapBoundCell;
use super::crypto_job::{CallbackArgs, CryptoJob};
use super::key_input::{KeyInputContext, PreparedAsymmetricKey, invalid_key_object_type};
use super::key_object::KeyObject;
use super::util::{
    Text, bignum_from_bytes, check_size_int32, create_name_list, crypto_error_or_operation_failed,
    curve_by_short_name, encode_output, encoding_by_name, error_with_code, lookup_keyword,
    operation_failed, string_equals, take_crypto_error_or, validate_optional_callback,
};

#[cold]
fn invalid_value<'a>(heap: &JsHeap<'a>, message: &str) -> Error<'a> {
    error_with_code(heap, ErrorCode::INVALID_ARG_VALUE, message)
}

pub(super) fn prime_by_group_name<'a>(
    heap: &JsHeap<'a>,
    name: Text<'a>,
) -> Result<'a, OwnedBignum> {
    match name.lookup(heap, dh::find_group)? {
        Some(group) => Ok(OwnedBignum::rfc3526_prime(group).ok_or(AllocError)?),
        None => Err(error_with_code(
            heap,
            ErrorCode::CRYPTO_UNKNOWN_DH_GROUP,
            "Unknown DH group",
        )),
    }
}

/// What `DiffieHellman` and `DiffieHellmanGroup` have in common.
pub(crate) struct DiffieHellmanBase {
    dh: HeapBoundCell<OwnedDh>,
    estimated_size: u32,
    verify_error: i32,
}

enum Prime<'a> {
    Bits(i32),
    Bytes(ByteSource<'a>),
}

enum Generator<'a> {
    Number(i32),
    Bytes(ByteSource<'a>),
}

#[cold]
fn bad_generator<'a>(cx: &mut JsScope<'a>) -> Error<'a> {
    put_error(ERR_LIB_DH, DH_R_BAD_GENERATOR);
    take_crypto_error_or(cx, "Invalid generator")
}

impl DiffieHellmanBase {
    fn new(dh: OwnedDh, verify_error: i32) -> Self {
        Self {
            estimated_size: dh.p().num_bytes() as u32,
            dh: HeapBoundCell::new(dh),
            verify_error,
        }
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.estimated_size as usize
    }

    pub(crate) fn get_verify_error(&self) -> i32 {
        self.verify_error
    }

    fn get_bignum<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
        getter: fn(&DH) -> Option<&BIGNUM>,
        message: &str,
    ) -> Result<'a, JsLocal<'a>> {
        match getter(self.dh.get(&cx.heap)).and_then(BIGNUM::to_be_bytes) {
            Some(bytes) => encode_output(cx, &bytes, encoding),
            None => Err(error_with_code(
                &cx.heap,
                ErrorCode::CRYPTO_INVALID_STATE,
                message,
            )),
        }
    }

    pub(crate) fn generate_keys<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let key = self.dh.with_mut(&cx.heap, |dh| {
            let _clear = ClearErrorOnReturn::new();
            if !dh.generate_key() {
                return None;
            }
            dh.public_key()?.to_be_bytes()
        });
        match key {
            Some(key) => encode_output(cx, &key, encoding),
            None => Err(operation_failed(&cx.heap, "Key generation failed")),
        }
    }

    pub(crate) fn compute_secret<'a>(
        &self,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        input_encoding: JsLocal<'a>,
        output_encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let key = ByteSource::validate_attached(cx, key, &"key", input_encoding)?;
        let heap = &cx.heap;
        let key = bignum_from_bytes(heap, key, "secret is too big")?;
        let key = key.ok_or_else(|| invalid_value(heap, "Invalid public key"))?;
        dh::check_public_key(self.dh.get(heap), &key).map_err(|error| {
            let code = match error {
                DhPublicKeyError::TooSmall | DhPublicKeyError::TooLarge => {
                    ErrorCode::CRYPTO_INVALID_KEYLEN
                }
                DhPublicKeyError::Invalid | DhPublicKeyError::CheckFailed => {
                    ErrorCode::CRYPTO_INVALID_KEYTYPE
                }
            };
            heap.error_with_code(code, format_args!("{error}"))
        })?;
        let secret = {
            let _clear = ClearErrorOnReturn::new();
            self.dh.get(heap).compute_key(&key)
        };
        match secret {
            Some(secret) => encode_output(cx, &secret, output_encoding),
            None => Err(operation_failed(heap, "Failed to compute shared secret")),
        }
    }

    pub(crate) fn get_prime<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        self.get_bignum(cx, encoding, |dh| Some(dh.p()), "p is null")
    }

    pub(crate) fn get_generator<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        self.get_bignum(cx, encoding, |dh| Some(dh.g()), "g is null")
    }

    pub(crate) fn get_public_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let message = "No public key - did you forget to generate one?";
        self.get_bignum(cx, encoding, DH::public_key, message)
    }

    pub(crate) fn get_private_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let message = "No private key - did you forget to generate one?";
        self.get_bignum(cx, encoding, DH::private_key, message)
    }

    fn set_bignum<'a>(
        &self,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        encoding: JsLocal<'a>,
        setter: fn(&mut OwnedDh, OwnedBignum) -> bool,
        message: &str,
    ) -> Result<'a, ()> {
        let key = ByteSource::validate_attached(cx, key, &"key", encoding)?;
        let key = bignum_from_bytes(&cx.heap, key, "buf is too big")?;
        if key.is_some_and(|key| self.dh.with_mut(&cx.heap, |dh| setter(dh, key))) {
            return Ok(());
        }
        Err(invalid_value(&cx.heap, message))
    }
}

pub(crate) struct DiffieHellman(DiffieHellmanBase);

impl core::ops::Deref for DiffieHellman {
    type Target = DiffieHellmanBase;

    fn deref(&self) -> &DiffieHellmanBase {
        &self.0
    }
}

impl DiffieHellmanBase {
    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        size_or_key: JsLocal<'a>,
        mut key_encoding: JsLocal<'a>,
        mut generator: JsLocal<'a>,
        mut generator_encoding: JsLocal<'a>,
    ) -> Result<'a, DiffieHellman> {
        const EXPECTED: &str = "one of type number or string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView";
        let bits = if size_or_key.to_js().is_number() {
            Some(cx.validate_int32(size_or_key, &"sizeOrKey", i32::MIN..)?)
        } else if size_or_key.as_string().is_some() || size_or_key.as_buffer_source().is_some() {
            None
        } else {
            return Err(cx.invalid_arg_type(&"sizeOrKey", EXPECTED, size_or_key));
        };
        let is_encoding = match key_encoding.as_string() {
            Some(name) => {
                encoding_by_name(&cx.heap, name)?.is_some()
                    || string_equals(&cx.heap, key_encoding, "buffer")?
            }
            None => false,
        };
        if key_encoding.to_boolean() && !is_encoding {
            (generator, generator_encoding) = (key_encoding, generator);
            key_encoding = JsLocal::UNDEFINED;
        }
        let generator = if !generator.to_boolean() {
            Generator::Number(dh::STANDARD_GENERATOR as i32)
        } else if generator.to_js().is_number() {
            Generator::Number(cx.validate_int32(generator, &"generator", i32::MIN..)?)
        } else if let Some(bytes) = ByteSource::from_js(&cx.heap, generator, generator_encoding)? {
            Generator::Bytes(bytes)
        } else {
            return Err(cx.invalid_arg_type(&"generator", EXPECTED, generator));
        };
        let prime = match bits {
            Some(bits) => Prime::Bits(bits),
            None => {
                let name = "sizeOrKey";
                let bytes = ByteSource::validate(cx, size_or_key, &name, key_encoding)?;
                Prime::Bytes(bytes)
            }
        };

        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        let dh = match (prime, generator) {
            // Node's behavior when it is built with BoringSSL.
            (Prime::Bits(..2), _) => {
                put_error(ERR_LIB_BN, BN_R_BITS_TOO_SMALL);
                return Err(take_crypto_error_or(cx, "Invalid prime length"));
            }
            (Prime::Bits(_), Generator::Bytes(_)) => {
                let message = "Second argument must be an int32";
                return Err(error_with_code(heap, ErrorCode::INVALID_ARG_TYPE, message));
            }
            (Prime::Bits(_), Generator::Number(..2)) => return Err(bad_generator(cx)),
            (Prime::Bits(bits), Generator::Number(generator)) => {
                OwnedDh::generate_parameters(bits, generator)
            }
            (Prime::Bytes(prime), generator) => {
                let prime =
                    bignum_from_bytes(heap, prime.require_attached(heap)?, "prime is too big")?;
                let prime = prime.ok_or_else(|| invalid_value(heap, "Invalid prime"))?;
                let generator = match generator {
                    Generator::Number(number) => OwnedBignum::from_word(number.max(0) as u64),
                    Generator::Bytes(bytes) => bignum_from_bytes(
                        heap,
                        bytes.require_attached(heap)?,
                        "generator is too big",
                    )?,
                };
                let generator =
                    generator.ok_or_else(|| invalid_value(heap, "Invalid generator"))?;
                // A generator that does not fit in a word is large enough.
                if generator.to_word().is_some_and(|it| it < 2) {
                    return Err(bad_generator(cx));
                }
                OwnedDh::new(prime, generator)
            }
        };
        let dh = dh.ok_or_else(|| invalid_value(heap, "Invalid DH parameters"))?;
        // Node's constructor reads `verifyError`.
        match dh::verify_error(&dh) {
            Some(verify_error) => Ok(DiffieHellman(Self::new(dh, verify_error))),
            None => Err(operation_failed(heap, "Checking DH parameters failed")),
        }
    }

    pub(crate) fn call<'a>(
        cx: &mut JsScope<'a>,
        size_or_key: JsLocal<'a>,
        key_encoding: JsLocal<'a>,
        generator: JsLocal<'a>,
        generator_encoding: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, DiffieHellman>> {
        let this = Self::constructor(cx, size_or_key, key_encoding, generator, generator_encoding)?;
        Ok(this.into_js(cx.heap.default_realm()))
    }

    pub(crate) fn set_public_key<'a>(
        &self,
        this: JsWrapper<'a, DiffieHellman>,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, DiffieHellman>> {
        self.set_bignum(
            cx,
            key,
            encoding,
            OwnedDh::set_public_key,
            "Invalid public key",
        )?;
        Ok(this)
    }

    pub(crate) fn set_private_key<'a>(
        &self,
        this: JsWrapper<'a, DiffieHellman>,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, DiffieHellman>> {
        self.set_bignum(
            cx,
            key,
            encoding,
            OwnedDh::set_private_key,
            "Invalid private key",
        )?;
        Ok(this)
    }
}

pub(crate) struct DiffieHellmanGroup(DiffieHellmanBase);

impl core::ops::Deref for DiffieHellmanGroup {
    type Target = DiffieHellmanBase;

    fn deref(&self) -> &DiffieHellmanBase {
        &self.0
    }
}

impl DiffieHellmanBase {
    pub(crate) fn construct_group<'a>(
        cx: &mut JsScope<'a>,
        name: JsLocal<'a>,
    ) -> Result<'a, DiffieHellmanGroup> {
        let name = cx.validate_string(name, &"group name")?;
        let prime = prime_by_group_name(&cx.heap, name)?;
        let dh =
            OwnedBignum::from_word(dh::STANDARD_GENERATOR).and_then(|it| OwnedDh::new(prime, it));
        // Not checked: https://github.com/nodejs/node/blob/v26.12.1/deps/ncrypto/ncrypto.cc#L2314
        Ok(DiffieHellmanGroup(Self::new(dh.ok_or(AllocError)?, 0)))
    }

    pub(crate) fn call_group<'a>(
        cx: &mut JsScope<'a>,
        name: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, DiffieHellmanGroup>> {
        Ok(Self::construct_group(cx, name)?.into_js(cx.heap.default_realm()))
    }
}

pub(crate) struct ECDH {
    key: HeapBoundCell<OwnedEcKey>,
    estimated_size: usize,
}

fn parse_point_form<'a>(
    cx: &mut JsScope<'a>,
    format: JsLocal<'a>,
) -> Result<'a, PointConversionForm> {
    const FORMS: [(&str, PointConversionForm); 3] = [
        ("compressed", PointConversionForm::Compressed),
        ("hybrid", PointConversionForm::Hybrid),
        ("uncompressed", PointConversionForm::Uncompressed),
    ];
    if !format.to_boolean() {
        return Ok(PointConversionForm::Uncompressed);
    }
    lookup_keyword(&cx.heap, format, &FORMS)?.ok_or_else(|| {
        let code = ErrorCode::CRYPTO_ECDH_INVALID_FORMAT;
        cx.error_with_value(code, "Invalid ECDH format: ", format)
    })
}

const DECODE_POINT_FAILED: &str = "Failed to convert Buffer to EC_POINT";
const ENCODE_POINT_FAILED: &str = "Failed to get public key length";

impl ECDH {
    pub(crate) fn constructor<'a>(cx: &mut JsScope<'a>, curve: JsLocal<'a>) -> Result<'a, Self> {
        let curve = cx.validate_string(curve, &"curve")?;
        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        match OwnedEcKey::from_curve_nid(curve_by_short_name(heap, curve)?) {
            Some(key) => Ok(Self {
                estimated_size: key.group().field_size(),
                key: HeapBoundCell::new(key),
            }),
            None => Err(operation_failed(
                heap,
                "Failed to create key using named curve",
            )),
        }
    }

    pub(crate) fn call<'a>(
        cx: &mut JsScope<'a>,
        curve: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        Ok(Self::constructor(cx, curve)?.into_js(cx.heap.default_realm()))
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.estimated_size
    }

    pub(crate) fn convert_key<'a>(
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        curve: JsLocal<'a>,
        input_encoding: JsLocal<'a>,
        output_encoding: JsLocal<'a>,
        format: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let curve = cx.validate_string(curve, &"curve")?;
        let key = ByteSource::validate_attached(cx, key, &"key", input_encoding)?;
        let form = parse_point_form(cx, format)?;
        let converted = {
            let heap = &cx.heap;
            let _clear = ClearErrorOnReturn::new();
            let key = key.read(heap)?;
            check_size_int32(heap, key.len(), "key is too big")?;
            if key.is_empty() {
                return Ok(heap.empty_string().as_value());
            }
            let group = EC_GROUP::from_curve_nid(curve_by_short_name(heap, curve)?)
                .ok_or_else(|| operation_failed(heap, "Failed to get EC_GROUP"))?;
            let point = group.decode_point(key.as_racy_bytes());
            let point = point.ok_or_else(|| operation_failed(heap, DECODE_POINT_FAILED))?;
            (group.encode_point(&point, form))
                .ok_or_else(|| operation_failed(heap, ENCODE_POINT_FAILED))?
        };
        encode_output(cx, &converted, output_encoding)
    }

    pub(crate) fn generate_keys<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
        format: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let ok = self.key.with_mut(&cx.heap, |key| {
            let _clear = ClearErrorOnReturn::new();
            key.generate_key()
        });
        if !ok {
            return Err(operation_failed(&cx.heap, "Failed to generate key"));
        }
        self.get_public_key(cx, encoding, format)
    }

    pub(crate) fn compute_secret<'a>(
        &self,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        input_encoding: JsLocal<'a>,
        output_encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let key = ByteSource::validate_attached(cx, key, &"key", input_encoding)?;
        let secret = {
            let heap = &cx.heap;
            let _clear = ClearErrorOnReturn::new();
            let private_key = self.key.get(heap);
            if !private_key.check_key() {
                return Err(error_with_code(
                    heap,
                    ErrorCode::CRYPTO_INVALID_KEYPAIR,
                    "Invalid key pair",
                ));
            }
            let key = key.read(heap)?;
            check_size_int32(heap, key.len(), "buffer is too big")?;
            let Some(public_key) = private_key.group().decode_point(key.as_racy_bytes()) else {
                let message = "Public key is not valid for specified curve";
                return Err(error_with_code(
                    heap,
                    ErrorCode::CRYPTO_ECDH_INVALID_PUBLIC_KEY,
                    message,
                ));
            };
            (private_key.compute_key(&public_key))
                .ok_or_else(|| operation_failed(heap, "Failed to compute ECDH key"))?
        };
        encode_output(cx, &secret, output_encoding)
    }

    pub(crate) fn get_public_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
        format: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let form = parse_point_form(cx, format)?;
        let encoded = {
            let heap = &cx.heap;
            let _clear = ClearErrorOnReturn::new();
            let key = self.key.get(heap);
            let point = (key.public_key())
                .ok_or_else(|| operation_failed(heap, "Failed to get ECDH public key"))?;
            (key.group().encode_point(point, form))
                .ok_or_else(|| operation_failed(heap, ENCODE_POINT_FAILED))?
        };
        encode_output(cx, &encoded, encoding)
    }

    pub(crate) fn get_private_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let Some(key) = self.key.get(&cx.heap).private_key() else {
            return Err(operation_failed(&cx.heap, "Failed to get ECDH private key"));
        };
        let key = key.to_be_bytes().ok_or(AllocError)?;
        encode_output(cx, &key, encoding)
    }

    pub(crate) fn set_public_key<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        let key = ByteSource::validate_attached(cx, key, &"key", encoding)?;
        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        let point = self
            .key
            .get(heap)
            .group()
            .decode_point(key.read(heap)?.as_racy_bytes());
        let point = point.ok_or_else(|| operation_failed(heap, DECODE_POINT_FAILED))?;
        if !self.key.with_mut(heap, |key| key.set_public_key(&point)) {
            let message = "Failed to set EC_POINT as the public key";
            return Err(operation_failed(heap, message));
        }
        Ok(this)
    }

    pub(crate) fn set_private_key<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        let key = ByteSource::validate_attached(cx, key, &"key", encoding)?;
        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        let scalar = bignum_from_bytes(heap, key, "key is too big")?
            .ok_or_else(|| operation_failed(heap, "Failed to convert Buffer to BN"))?;
        let group = self.key.get(heap).group();
        if !ec::is_valid_private_key(group, &scalar) {
            let message = "Private key is not valid for specified curve.";
            return Err(error_with_code(
                heap,
                ErrorCode::CRYPTO_INVALID_KEYTYPE,
                message,
            ));
        }
        let key = ec::key_from_scalar(group.curve_nid(), &scalar)
            .ok_or_else(|| operation_failed(heap, "Failed to generate ECDH public key"))?;
        self.key.set(key);
        Ok(this)
    }
}

pub(crate) fn get_curves<'a>(heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSArray>> {
    let names = builtin_curves().filter_map(OBJ_nid2sn);
    let mut names: Vec<_> = names.map(|it| it.to_cstr().to_bytes()).collect();
    names.shared_sort_unstable();
    create_name_list(heap, names)
}

struct DhJob {
    private_key: OwnedEvpPkey,
    public_key: OwnedEvpPkey,
}

impl CryptoJob for DhJob {
    type Output = core::result::Result<SensitiveBytes, ErrorQueue>;

    fn run(self, _: &dyn Fn() -> bool) -> Self::Output {
        dh::derive_shared_secret(&self.private_key, &self.public_key).ok_or_else(ErrorQueue::take)
    }

    fn output_into_js<'a>(
        output: Self::Output,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, CallbackArgs<'a>> {
        let secret = output.map_err(|queue| {
            crypto_error_or_operation_failed(cx, &queue, "diffieHellman operation failed")
        })?;
        Ok(cx.heap.create_sensitive_buffer(&secret)?.into())
    }
}

/// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/crypto/diffiehellman.js#L289-L343
pub(crate) fn diffie_hellman<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    const PRIVATE_KEY: &str = "options.privateKey";
    const PUBLIC_KEY: &str = "options.publicKey";
    let options = cx.validate_object(options, &"options")?;
    let callback = validate_optional_callback(cx, callback)?;
    let private_key = options.get_named(cx, "privateKey")?;
    let public_key = options.get_named(cx, "publicKey")?;
    for (key, name) in [(private_key, PRIVATE_KEY), (public_key, PUBLIC_KEY)] {
        if key.is_undefined_or_null() {
            return Err(cx.invalid_arg_value(&name, key));
        }
    }
    let private_object = private_key.as_class_ref::<KeyObject>();
    let public_object = public_key.as_class_ref::<KeyObject>();
    if let Some(key_type @ (KeyType::Public | KeyType::Secret)) =
        private_object.as_ref().map(|it| it.key().key_type())
    {
        return Err(invalid_key_object_type(&cx.heap, key_type, "private"));
    }
    if let Some(key_type @ KeyType::Secret) = public_object.as_ref().map(|it| it.key().key_type()) {
        let expected = "private or public";
        return Err(invalid_key_object_type(&cx.heap, key_type, expected));
    }
    if let (Some(private), Some(public)) = (&private_object, &public_object) {
        use AsymmetricAlgorithm::{Dh, Ec, X25519};
        let private = private.key().asymmetric_algorithm();
        let public = public.key().asymmetric_algorithm();
        if private != public || !matches!(private, Some(Dh | Ec | X25519)) {
            let [private, public] = [private, public]
                .map(|it| it.map_or("undefined", AsymmetricAlgorithm::key_type_name));
            return Err(cx.heap.error_with_code(
                ErrorCode::CRYPTO_INCOMPATIBLE_KEY,
                format_args!("Incompatible key types for Diffie-Hellman: {private} and {public}"),
            ));
        }
    }
    let public_key =
        PreparedAsymmetricKey::from_js(cx, public_key, KeyInputContext::ConsumePublic, PUBLIC_KEY)?;
    let private_key = PreparedAsymmetricKey::from_js(
        cx,
        private_key,
        KeyInputContext::ConsumePrivate,
        PRIVATE_KEY,
    )?;
    let job = DhJob {
        public_key: public_key.into_pkey(cx)?,
        private_key: private_key.into_pkey(cx)?,
    };
    job.run_or_schedule(cx, callback)
}
