//! `DiffieHellman`, `DiffieHellmanGroup`, `ECDH`, `getCurves()` and `crypto.diffieHellman()`.

#![forbid(unsafe_code)]

use core::ffi::c_int;

use bun_alloc::AllocError;
use bun_boringssl_sys::{
    BIGNUM, BN_R_BITS_TOO_SMALL, ClearErrorOnReturn, DH, DH_R_BAD_GENERATOR, EC_GROUP, ERR_LIB_BN,
    ERR_LIB_DH, OBJ_nid2sn, OwnedBignum, OwnedDh, OwnedEcKey, OwnedEvpPkey, PointConversionForm,
    builtin_curve_nids, put_error,
};
use bun_core::SensitiveBytes;
use bun_crypto::dh::{self, DhPublicKeyError};
use bun_crypto::key::{AsymmetricKeyType, KeyType};
use bun_crypto::{CryptoErrorStore, ec};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result};
use bun_jsc::{ErrorCode, JsCell};
use bun_sort::SharedSort as _;

use super::byte_source::{StringOrBufferSource, get_array_buffer_or_view};
use super::crypto_job::{CryptoJob, JobResult};
use super::key_input::{KeyInputContext, PreparedAsymmetricKey, invalid_key_object_type};
use super::key_object::KeyObject;
use super::string_bytes::{encode_with_encoding_value, encoding_by_name};
use super::util::{
    POINT_FORMS, Text, check_size_int32, crypto_error_or_operation_failed, find_one_of,
    invalid_curve, operation_failed, take_crypto_error_or,
};

#[cold]
fn invalid_arg_value_with_message<'a>(heap: &JsHeap<'a>, message: &str) -> Error<'a> {
    heap.error_with_code(ErrorCode::INVALID_ARG_VALUE, format_args!("{message}"))
}

pub(super) fn prime_by_group_name<'a>(
    heap: &JsHeap<'a>,
    name: Text<'a>,
) -> Result<'a, OwnedBignum> {
    match name.with_first_characters(heap, dh::find_group)? {
        Some(group) => Ok(OwnedBignum::rfc3526_prime(group).ok_or(AllocError)?),
        None => Err(heap.error_with_code(
            ErrorCode::CRYPTO_UNKNOWN_DH_GROUP,
            format_args!("Unknown DH group"),
        )),
    }
}

/// The `rustTarget` of `DiffieHellman` and `DiffieHellmanGroup`, so it has the members of both.
pub(crate) struct DiffieHellmanBase {
    dh: JsCell<OwnedDh>,
    estimated_size: u32,
    verify_error: i32,
}

pub(crate) struct DiffieHellman(DiffieHellmanBase);

impl core::ops::Deref for DiffieHellman {
    type Target = DiffieHellmanBase;

    fn deref(&self) -> &DiffieHellmanBase {
        &self.0
    }
}

pub(crate) struct DiffieHellmanGroup(DiffieHellmanBase);

impl core::ops::Deref for DiffieHellmanGroup {
    type Target = DiffieHellmanBase;

    fn deref(&self) -> &DiffieHellmanBase {
        &self.0
    }
}

enum SizeOrKey<'a> {
    Size(i32),
    Key(StringOrBufferSource<'a>),
}

enum Generator<'a> {
    Number(i32),
    Bytes(StringOrBufferSource<'a>),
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
            dh: JsCell::new(dh),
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
        missing_message: &str,
    ) -> Result<'a, JsLocal<'a>> {
        match getter(self.dh.get()).and_then(BIGNUM::to_be_bytes) {
            Some(bytes) => encode_with_encoding_value(cx, &bytes, encoding),
            None => Err(cx.heap.error_with_code(
                ErrorCode::CRYPTO_INVALID_STATE,
                format_args!("{missing_message}"),
            )),
        }
    }

    pub(crate) fn generate_keys<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let key = self.dh.with_mut(|dh| {
            let _clear = ClearErrorOnReturn::new();
            if !dh.generate_key() {
                return None;
            }
            dh.public_key()?.to_be_bytes()
        });
        match key {
            Some(key) => encode_with_encoding_value(cx, &key, encoding),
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
        let key = get_array_buffer_or_view(cx, key, &"key", input_encoding.as_string())?
            .throw_if_detached(&cx.heap)?;
        let heap = &cx.heap;
        let key = key.to_bignum(heap, "secret is too big")?;
        let key = key.ok_or_else(|| invalid_arg_value_with_message(heap, "Invalid public key"))?;
        dh::check_public_key(self.dh.get(), &key).map_err(|error| {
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
            self.dh.get().compute_key_padded(&key)
        };
        match secret {
            Some(secret) => encode_with_encoding_value(cx, &secret, output_encoding),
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
        invalid_message: &str,
    ) -> Result<'a, ()> {
        let key = get_array_buffer_or_view(cx, key, &"key", encoding.as_string())?
            .throw_if_detached(&cx.heap)?;
        let key = key.to_bignum(&cx.heap, "buf is too big")?;
        if key.is_some_and(|key| self.dh.with_mut(|dh| setter(dh, key))) {
            return Ok(());
        }
        Err(invalid_arg_value_with_message(&cx.heap, invalid_message))
    }

    pub(crate) fn construct_diffie_hellman<'a>(
        cx: &mut JsScope<'a>,
        size_or_key: JsLocal<'a>,
        mut key_encoding: JsLocal<'a>,
        mut generator: JsLocal<'a>,
        mut generator_encoding: JsLocal<'a>,
    ) -> Result<'a, DiffieHellman> {
        const EXPECTED_NUMBER_STRING_OR_BUFFER_SOURCE: &str = "one of type number or string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView";
        const MIN_PRIME_BITS: i32 = 2;
        const MIN_GENERATOR: i32 = 2;
        let bits = if size_or_key.to_js().is_number() {
            Some(cx.validate_int32(size_or_key, &"sizeOrKey", i32::MIN..)?)
        } else if size_or_key.as_string().is_some() || size_or_key.as_buffer_source().is_some() {
            None
        } else {
            return Err(cx.invalid_arg_type(
                &"sizeOrKey",
                EXPECTED_NUMBER_STRING_OR_BUFFER_SOURCE,
                size_or_key,
            ));
        };
        let is_encoding = match key_encoding.as_string() {
            Some(encoding_name) => {
                encoding_by_name(&cx.heap, encoding_name)?.is_some()
                    || encoding_name.view(&cx.heap)?.eq_ascii(b"buffer")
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
        } else if let Some(bytes) =
            StringOrBufferSource::from_js(&cx.heap, generator, generator_encoding.as_string())?
        {
            Generator::Bytes(bytes)
        } else {
            return Err(cx.invalid_arg_type(
                &"generator",
                EXPECTED_NUMBER_STRING_OR_BUFFER_SOURCE,
                generator,
            ));
        };
        let size_or_key = match bits {
            Some(bits) => SizeOrKey::Size(bits),
            None => SizeOrKey::Key(get_array_buffer_or_view(
                cx,
                size_or_key,
                &"sizeOrKey",
                key_encoding.as_string(),
            )?),
        };

        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        let dh = match (size_or_key, generator) {
            // Node's behavior when it is built with BoringSSL.
            (SizeOrKey::Size(..MIN_PRIME_BITS), _) => {
                put_error(ERR_LIB_BN, BN_R_BITS_TOO_SMALL);
                return Err(take_crypto_error_or(cx, "Invalid prime length"));
            }
            (SizeOrKey::Size(_), Generator::Bytes(_)) => {
                return Err(
                    heap.invalid_arguments(format_args!("Second argument must be an int32"))
                );
            }
            (SizeOrKey::Size(_), Generator::Number(..MIN_GENERATOR)) => {
                return Err(bad_generator(cx));
            }
            (SizeOrKey::Size(bits), Generator::Number(generator)) => {
                OwnedDh::generate_parameters(bits, generator)
            }
            (SizeOrKey::Key(prime), generator) => {
                let prime = prime
                    .throw_if_detached(heap)?
                    .to_bignum(heap, "prime is too big")?;
                let prime =
                    prime.ok_or_else(|| invalid_arg_value_with_message(heap, "Invalid prime"))?;
                let generator = match generator {
                    Generator::Number(number) => OwnedBignum::from_u64(number.max(0) as u64),
                    Generator::Bytes(bytes) => bytes
                        .throw_if_detached(heap)?
                        .to_bignum(heap, "generator is too big")?,
                };
                let generator = generator
                    .ok_or_else(|| invalid_arg_value_with_message(heap, "Invalid generator"))?;
                // A generator that does not fit in a word is large enough.
                if generator
                    .to_u64()
                    .is_some_and(|it| it < MIN_GENERATOR as u64)
                {
                    return Err(bad_generator(cx));
                }
                OwnedDh::new(prime, generator)
            }
        };
        let dh = dh.ok_or_else(|| invalid_arg_value_with_message(heap, "Invalid DH parameters"))?;
        // Node's constructor reads `verifyError`.
        match dh::verify_error(&dh) {
            Some(verify_error) => Ok(DiffieHellman(Self::new(dh, verify_error))),
            None => Err(operation_failed(heap, "Checking DH parameters failed")),
        }
    }

    pub(crate) fn call_diffie_hellman<'a>(
        cx: &mut JsScope<'a>,
        size_or_key: JsLocal<'a>,
        key_encoding: JsLocal<'a>,
        generator: JsLocal<'a>,
        generator_encoding: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, DiffieHellman>> {
        let this = Self::construct_diffie_hellman(
            cx,
            size_or_key,
            key_encoding,
            generator,
            generator_encoding,
        )?;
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

    pub(crate) fn construct_group<'a>(
        cx: &mut JsScope<'a>,
        name: JsLocal<'a>,
    ) -> Result<'a, DiffieHellmanGroup> {
        const NO_VERIFY_ERROR: i32 = 0;
        let name = cx.validate_string(name, &"group name")?;
        let prime = prime_by_group_name(&cx.heap, name)?;
        let dh =
            OwnedBignum::from_u64(dh::STANDARD_GENERATOR).and_then(|it| OwnedDh::new(prime, it));
        // Not checked: https://github.com/nodejs/node/blob/v26.12.1/deps/ncrypto/ncrypto.cc#L2314
        Ok(DiffieHellmanGroup(Self::new(
            dh.ok_or(AllocError)?,
            NO_VERIFY_ERROR,
        )))
    }

    pub(crate) fn call_group<'a>(
        cx: &mut JsScope<'a>,
        name: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, DiffieHellmanGroup>> {
        Ok(Self::construct_group(cx, name)?.into_js(cx.heap.default_realm()))
    }
}

pub(crate) struct ECDH {
    key: JsCell<OwnedEcKey>,
    estimated_size: usize,
}

fn curve_nid_by_short_name<'a>(heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, c_int> {
    (name.with_first_characters(heap, ec::curve_nid_from_short_name)?)
        .ok_or_else(|| invalid_curve(heap))
}

fn parse_point_form<'a>(
    cx: &mut JsScope<'a>,
    format: JsLocal<'a>,
) -> Result<'a, PointConversionForm> {
    if !format.to_boolean() {
        return Ok(PointConversionForm::Uncompressed);
    }
    find_one_of(&cx.heap, format, &POINT_FORMS)?.ok_or_else(|| {
        let code = ErrorCode::CRYPTO_ECDH_INVALID_FORMAT;
        cx.error_with_code_appending(code, "Invalid ECDH format: ", format)
    })
}

const DECODE_POINT_FAILED: &str = "Failed to convert Buffer to EC_POINT";
const ENCODE_POINT_FAILED: &str = "Failed to get public key length";

impl ECDH {
    pub(crate) fn constructor<'a>(cx: &mut JsScope<'a>, curve: JsLocal<'a>) -> Result<'a, Self> {
        let curve = cx.validate_string(curve, &"curve")?;
        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        match OwnedEcKey::from_curve_nid(curve_nid_by_short_name(heap, curve)?) {
            Some(key) => Ok(Self {
                estimated_size: key.group().field_bytes(),
                key: JsCell::new(key),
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
        let key = get_array_buffer_or_view(cx, key, &"key", input_encoding.as_string())?
            .throw_if_detached(&cx.heap)?;
        let form = parse_point_form(cx, format)?;
        let converted = {
            let heap = &cx.heap;
            let _clear = ClearErrorOnReturn::new();
            let key = key.to_byte_source(heap)?;
            check_size_int32(heap, key.len(), "key is too big")?;
            if key.is_empty() {
                return Ok(heap.empty_string().as_value());
            }
            let group = EC_GROUP::from_curve_nid(curve_nid_by_short_name(heap, curve)?)
                .ok_or_else(|| operation_failed(heap, "Failed to get EC_GROUP"))?;
            let point = group.decode_point(key.as_racy_bytes());
            let point = point.ok_or_else(|| operation_failed(heap, DECODE_POINT_FAILED))?;
            (group.encode_point(&point, form))
                .ok_or_else(|| operation_failed(heap, ENCODE_POINT_FAILED))?
        };
        encode_with_encoding_value(cx, &converted, output_encoding)
    }

    pub(crate) fn generate_keys<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
        format: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let ok = self.key.with_mut(|key| {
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
        let key = get_array_buffer_or_view(cx, key, &"key", input_encoding.as_string())?
            .throw_if_detached(&cx.heap)?;
        let secret = {
            let heap = &cx.heap;
            let _clear = ClearErrorOnReturn::new();
            let private_key = self.key.get();
            if !private_key.check_key() {
                return Err(heap.error_with_code(
                    ErrorCode::CRYPTO_INVALID_KEYPAIR,
                    format_args!("Invalid key pair"),
                ));
            }
            let key = key.to_byte_source(heap)?;
            check_size_int32(heap, key.len(), "buffer is too big")?;
            let Some(public_key) = private_key.group().decode_point(key.as_racy_bytes()) else {
                let message = format_args!("Public key is not valid for specified curve");
                return Err(
                    heap.error_with_code(ErrorCode::CRYPTO_ECDH_INVALID_PUBLIC_KEY, message)
                );
            };
            (private_key.compute_key(&public_key))
                .ok_or_else(|| operation_failed(heap, "Failed to compute ECDH key"))?
        };
        encode_with_encoding_value(cx, &secret, output_encoding)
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
            let key = self.key.get();
            let point = (key.public_key())
                .ok_or_else(|| operation_failed(heap, "Failed to get ECDH public key"))?;
            (key.group().encode_point(point, form))
                .ok_or_else(|| operation_failed(heap, ENCODE_POINT_FAILED))?
        };
        encode_with_encoding_value(cx, &encoded, encoding)
    }

    pub(crate) fn get_private_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let Some(key) = self.key.get().private_key() else {
            return Err(operation_failed(&cx.heap, "Failed to get ECDH private key"));
        };
        let key = key.to_be_bytes().ok_or(AllocError)?;
        encode_with_encoding_value(cx, &key, encoding)
    }

    pub(crate) fn set_public_key<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        let key = get_array_buffer_or_view(cx, key, &"key", encoding.as_string())?
            .throw_if_detached(&cx.heap)?;
        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        let point = self
            .key
            .get()
            .group()
            .decode_point(key.to_byte_source(heap)?.as_racy_bytes());
        let point = point.ok_or_else(|| operation_failed(heap, DECODE_POINT_FAILED))?;
        if !self.key.with_mut(|key| key.set_public_key(&point)) {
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
        let key = get_array_buffer_or_view(cx, key, &"key", encoding.as_string())?
            .throw_if_detached(&cx.heap)?;
        let heap = &cx.heap;
        let _clear = ClearErrorOnReturn::new();
        let scalar = key
            .to_bignum(heap, "key is too big")?
            .ok_or_else(|| operation_failed(heap, "Failed to convert Buffer to BN"))?;
        let group = self.key.get().group();
        if !ec::is_key_valid_for_curve(group, &scalar) {
            let message = format_args!("Private key is not valid for specified curve.");
            return Err(heap.error_with_code(ErrorCode::CRYPTO_INVALID_KEYTYPE, message));
        }
        let key = ec::key_pair_from_scalar(group.curve_nid(), &scalar)
            .ok_or_else(|| operation_failed(heap, "Failed to generate ECDH public key"))?;
        self.key.set(key);
        Ok(this)
    }
}

pub(crate) fn get_curves() -> impl IntoIterator<Item = impl AsRef<[u8]>> {
    let names = builtin_curve_nids().filter_map(OBJ_nid2sn);
    let mut names: Vec<_> = names.map(|it| it.to_cstr().to_bytes()).collect();
    names.shared_sort_unstable();
    names
}

struct DhJob {
    private_key: OwnedEvpPkey,
    public_key: OwnedEvpPkey,
}

impl CryptoJob for DhJob {
    type Output = core::result::Result<SensitiveBytes, CryptoErrorStore>;

    fn run(self, _: &dyn Fn() -> bool) -> Self::Output {
        self.private_key
            .derive(&self.public_key)
            .ok_or_else(CryptoErrorStore::capture)
    }

    fn encode_output<'a>(cx: &mut JsScope<'a>, output: Self::Output) -> Result<'a, JobResult<'a>> {
        let secret = output.map_err(|errors| {
            crypto_error_or_operation_failed(cx, &errors, "diffieHellman operation failed")
        })?;
        Ok(cx.heap.create_non_moving_buffer(&secret)?.into())
    }
}

/// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/crypto/diffiehellman.js#L289-L343
pub(crate) fn diffie_hellman<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    const PRIVATE_KEY_NAME: &str = "options.privateKey";
    const PUBLIC_KEY_NAME: &str = "options.publicKey";
    let options = cx.validate_object(options, &"options")?;
    let callback = cx.validate_optional_function(callback, &"callback")?;
    let private_key = options.get_named(cx, "privateKey")?;
    let public_key = options.get_named(cx, "publicKey")?;
    for (key, name) in [
        (private_key, PRIVATE_KEY_NAME),
        (public_key, PUBLIC_KEY_NAME),
    ] {
        if key.is_undefined_or_null() {
            return Err(cx.invalid_arg_value(&name, key));
        }
    }
    let private_object = private_key.as_class_ref::<KeyObject>();
    let public_object = public_key.as_class_ref::<KeyObject>();
    if let Some(key_type @ (KeyType::Public | KeyType::Secret)) =
        private_object.as_ref().map(|it| it.data().key_type())
    {
        return Err(invalid_key_object_type(&cx.heap, key_type, "private"));
    }
    if let Some(key_type @ KeyType::Secret) = public_object.as_ref().map(|it| it.data().key_type())
    {
        return Err(invalid_key_object_type(
            &cx.heap,
            key_type,
            "private or public",
        ));
    }
    if let (Some(private), Some(public)) = (&private_object, &public_object) {
        use AsymmetricKeyType::{Dh, Ec, X25519};
        let private = private.data().asymmetric_key_type();
        let public = public.data().asymmetric_key_type();
        if private != public || !matches!(private, Some(Dh | Ec | X25519)) {
            let [private, public] =
                [private, public].map(|it| it.map_or("undefined", AsymmetricKeyType::name));
            return Err(cx.heap.error_with_code(
                ErrorCode::CRYPTO_INCOMPATIBLE_KEY,
                format_args!("Incompatible key types for Diffie-Hellman: {private} and {public}"),
            ));
        }
    }
    let public_key = PreparedAsymmetricKey::from_js(
        cx,
        public_key,
        KeyInputContext::ConsumePublic,
        PUBLIC_KEY_NAME,
    )?;
    let private_key = PreparedAsymmetricKey::from_js(
        cx,
        private_key,
        KeyInputContext::ConsumePrivate,
        PRIVATE_KEY_NAME,
    )?;
    let job = DhJob {
        public_key: public_key.into_asymmetric_key(cx)?,
        private_key: private_key.into_asymmetric_key(cx)?,
    };
    job.run_or_schedule(cx, callback)
}
