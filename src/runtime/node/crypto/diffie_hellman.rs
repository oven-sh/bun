//! `DiffieHellman`, `DiffieHellmanGroup`, `ECDH` and `crypto.diffieHellman()`.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_boringssl_sys::{
    BIGNUM, BN_R_BITS_TOO_SMALL, BigNum, ClearErrorOnReturn, DH, DH_R_BAD_GENERATOR, EC_GROUP,
    ERR_LIB_BN, ERR_LIB_DH, OBJ_nid2sn, OwnedDh, OwnedEcKey, PKey, PointForm, builtin_curves,
    put_error,
};
use bun_core::SensitiveBytes;
use bun_crypto::dh::{self, PublicKeyError};
use bun_crypto::ec;
use bun_crypto::error::Errors;
use bun_crypto::key::{Algorithm, KeyType};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result};
use bun_jsc::{ErrorCode, JSArray};
use bun_sort::SharedSort as _;

use super::arguments::{
    Input, State, Text, as_buffer, check_size, encode, encoding_named, error, is_keyword, keyword,
    library_error, operation_failed, optional_callback, output_encoding,
};
use super::key_input::{Asymmetric, Purpose, invalid_curve, wrong_kind};
use super::key_object::KeyObject;
use super::task::{Answer, Task};

fn encode_as<'a>(
    cx: &mut JsScope<'a>,
    bytes: &[u8],
    encoding: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    let encoding = output_encoding(cx, encoding)?;
    encode(&cx.heap, bytes, encoding)
}

/// `None` if BoringSSL refuses that many bytes.
fn read_number<'a>(heap: &JsHeap<'a>, input: Input<'a>, name: &str) -> Result<'a, Option<BigNum>> {
    input.with(heap, |bytes| {
        check_size(heap, bytes.len(), name)?;
        let _clear = ClearErrorOnReturn::enter();
        Ok(BigNum::from_be_bytes(bytes))
    })?
}

#[cold]
fn invalid<'a>(heap: &JsHeap<'a>, message: &str) -> Error<'a> {
    error(heap, ErrorCode::INVALID_ARG_VALUE, message)
}

pub(super) fn prime_of_group<'a>(heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, BigNum> {
    match name.look_up(heap, dh::find_group)? {
        Some(group) => Ok(BigNum::rfc3526_prime(group).ok_or(AllocError)?),
        None => Err(error(
            heap,
            ErrorCode::CRYPTO_UNKNOWN_DH_GROUP,
            "Unknown DH group",
        )),
    }
}

/// What the two classes have in common.
pub(crate) struct Exchange {
    dh: State<OwnedDh>,
    size: u32,
    verify_error: i32,
}

enum Generator<'a> {
    Number(i32),
    Bytes(Input<'a>),
}

#[cold]
fn bad_generator<'a>(cx: &mut JsScope<'a>) -> Error<'a> {
    put_error(ERR_LIB_DH, DH_R_BAD_GENERATOR);
    library_error(cx, "Invalid generator")
}

impl Exchange {
    fn new(dh: OwnedDh, verify_error: i32) -> Self {
        Self {
            size: dh.p().num_bytes() as u32,
            dh: State::new(dh),
            verify_error,
        }
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.size as usize
    }

    pub(crate) fn get_verify_error(&self) -> i32 {
        self.verify_error
    }

    fn get<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
        number: fn(&DH) -> Option<&BIGNUM>,
        if_absent: &str,
    ) -> Result<'a, JsLocal<'a>> {
        match number(self.dh.get(&cx.heap)).and_then(BIGNUM::to_be_bytes) {
            Some(bytes) => encode_as(cx, &bytes, encoding),
            None => Err(error(&cx.heap, ErrorCode::CRYPTO_INVALID_STATE, if_absent)),
        }
    }

    pub(crate) fn generate_keys<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let key = self.dh.with(&cx.heap, |dh| {
            let _clear = ClearErrorOnReturn::enter();
            dh.generate_key().then(|| dh.public_key()?.to_be_bytes())?
        });
        match key {
            Some(key) => encode_as(cx, &key, encoding),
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
        let (key, heap) = (Input::attached(cx, key, &"key", input_encoding)?, &cx.heap);
        let key = read_number(heap, key, "secret")?;
        let key = key.ok_or_else(|| invalid(heap, "Invalid public key"))?;
        dh::check_public_key(self.dh.get(heap), &key).map_err(|failure| {
            let (length, kind) = (
                ErrorCode::CRYPTO_INVALID_KEYLEN,
                ErrorCode::CRYPTO_INVALID_KEYTYPE,
            );
            match failure {
                PublicKeyError::TooSmall => error(heap, length, "Supplied key is too small"),
                PublicKeyError::TooLarge => error(heap, length, "Supplied key is too large"),
                PublicKeyError::Invalid => error(heap, kind, "Supplied key is invalid"),
                PublicKeyError::CheckFailed => error(heap, kind, "Unspecified validation error"),
            }
        })?;
        let secret = {
            let _clear = ClearErrorOnReturn::enter();
            self.dh.get(heap).compute_key(&key)
        };
        match secret {
            Some(secret) => encode_as(cx, &secret, output_encoding),
            None => Err(operation_failed(heap, "Failed to compute shared secret")),
        }
    }

    pub(crate) fn get_prime<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        self.get(cx, encoding, |dh| Some(dh.p()), "p is null")
    }

    pub(crate) fn get_generator<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        self.get(cx, encoding, |dh| Some(dh.g()), "g is null")
    }

    pub(crate) fn get_public_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let if_absent = "No public key - did you forget to generate one?";
        self.get(cx, encoding, DH::public_key, if_absent)
    }

    pub(crate) fn get_private_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let if_absent = "No private key - did you forget to generate one?";
        self.get(cx, encoding, DH::private_key, if_absent)
    }

    fn set<'a>(
        &self,
        cx: &mut JsScope<'a>,
        [key, encoding]: [JsLocal<'a>; 2],
        set: fn(&mut OwnedDh, BigNum) -> bool,
        if_invalid: &str,
    ) -> Result<'a, ()> {
        let key = Input::attached(cx, key, &"key", encoding)?;
        let key = read_number(&cx.heap, key, "buf")?;
        match key.is_some_and(|key| self.dh.with(&cx.heap, |dh| set(dh, key))) {
            true => Ok(()),
            false => Err(invalid(&cx.heap, if_invalid)),
        }
    }
}

pub(crate) struct DiffieHellman(Exchange);

impl core::ops::Deref for DiffieHellman {
    type Target = Exchange;

    fn deref(&self) -> &Exchange {
        &self.0
    }
}

impl Exchange {
    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        size_or_key: JsLocal<'a>,
        mut key_encoding: JsLocal<'a>,
        mut generator: JsLocal<'a>,
        mut generator_encoding: JsLocal<'a>,
    ) -> Result<'a, DiffieHellman> {
        const EXPECTED: &str = "one of type number or string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView";
        const INVALID_PARAMETERS: &str = "Invalid DH parameters";
        let bits = if size_or_key.to_js().is_number() {
            Some(cx.validate_int32(size_or_key, &"sizeOrKey", i32::MIN)?)
        } else if size_or_key.as_string().is_some() || as_buffer(size_or_key).is_some() {
            None
        } else {
            return Err(cx.invalid_arg_type(&"sizeOrKey", EXPECTED, size_or_key));
        };
        let is_encoding = match key_encoding.as_string() {
            Some(name) => {
                encoding_named(&cx.heap, name)?.is_some()
                    || is_keyword(&cx.heap, key_encoding, "buffer")?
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
            Generator::Number(cx.validate_int32(generator, &"generator", i32::MIN)?)
        } else if let Some(bytes) = Input::of(&cx.heap, generator, generator_encoding)? {
            Generator::Bytes(bytes)
        } else {
            return Err(cx.invalid_arg_type(&"generator", EXPECTED, generator));
        };
        let prime = Input::of(&cx.heap, size_or_key, key_encoding)?;

        let (heap, _clear) = (&cx.heap, ClearErrorOnReturn::enter());
        let dh = match (prime, bits.unwrap_or_default(), generator) {
            (None, ..2, _) => {
                put_error(ERR_LIB_BN, BN_R_BITS_TOO_SMALL);
                return Err(library_error(cx, "Invalid prime length"));
            }
            (None, _, Generator::Bytes(_)) => {
                let message = "Second argument must be an int32";
                return Err(error(heap, ErrorCode::INVALID_ARG_TYPE, message));
            }
            (None, _, Generator::Number(..2)) => return Err(bad_generator(cx)),
            (None, bits, Generator::Number(generator)) => {
                OwnedDh::generate_parameters(bits, generator)
            }
            (Some(prime), _, generator) => {
                let prime = read_number(heap, prime.unless_detached(heap)?, "prime")?;
                let prime = prime.ok_or_else(|| invalid(heap, "Invalid prime"))?;
                let generator = match generator {
                    Generator::Number(number) => BigNum::from_word(number.max(0) as u64),
                    Generator::Bytes(bytes) => {
                        read_number(heap, bytes.unless_detached(heap)?, "generator")?
                    }
                };
                let generator = generator.ok_or_else(|| invalid(heap, "Invalid generator"))?;
                if generator.word().is_some_and(|it| it < 2) {
                    return Err(bad_generator(cx));
                }
                OwnedDh::new(prime, generator)
            }
        };
        let dh = dh.ok_or_else(|| invalid(heap, INVALID_PARAMETERS))?;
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
        self.set(
            cx,
            [key, encoding],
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
        self.set(
            cx,
            [key, encoding],
            OwnedDh::set_private_key,
            "Invalid private key",
        )?;
        Ok(this)
    }
}

pub(crate) struct DiffieHellmanGroup(Exchange);

impl core::ops::Deref for DiffieHellmanGroup {
    type Target = Exchange;

    fn deref(&self) -> &Exchange {
        &self.0
    }
}

impl Exchange {
    pub(crate) fn construct_group<'a>(
        cx: &mut JsScope<'a>,
        name: JsLocal<'a>,
    ) -> Result<'a, DiffieHellmanGroup> {
        let name = cx.validate_string(name, &"group name")?;
        let prime = prime_of_group(&cx.heap, name)?;
        let dh = BigNum::from_word(dh::STANDARD_GENERATOR).and_then(|it| OwnedDh::new(prime, it));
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
    key: State<OwnedEcKey>,
    size: usize,
}

fn point_form<'a>(cx: &mut JsScope<'a>, format: JsLocal<'a>) -> Result<'a, PointForm> {
    const FORMS: [(&str, PointForm); 3] = [
        ("compressed", PointForm::Compressed),
        ("hybrid", PointForm::Hybrid),
        ("uncompressed", PointForm::Uncompressed),
    ];
    if !format.to_boolean() {
        return Ok(PointForm::Uncompressed);
    }
    keyword(&cx.heap, format, &FORMS)?.ok_or_else(|| {
        let code = ErrorCode::CRYPTO_ECDH_INVALID_FORMAT;
        cx.error_ending_in(code, "Invalid ECDH format: ", format)
    })
}

fn nid_by_short_name<'a>(heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, i32> {
    name.look_up(heap, ec::nid_by_short_name)?
        .ok_or_else(|| invalid_curve(heap))
}

const NO_POINT: &str = "Failed to convert Buffer to EC_POINT";
const NO_LENGTH: &str = "Failed to get public key length";

impl ECDH {
    pub(crate) fn constructor<'a>(cx: &mut JsScope<'a>, curve: JsLocal<'a>) -> Result<'a, Self> {
        let curve = cx.validate_string(curve, &"curve")?;
        let (heap, _clear) = (&cx.heap, ClearErrorOnReturn::enter());
        match OwnedEcKey::by_curve_name(nid_by_short_name(heap, curve)?) {
            Some(key) => Ok(Self {
                size: key.group().field_size(),
                key: State::new(key),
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
        self.size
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
        let key = Input::attached(cx, key, &"key", input_encoding)?;
        let form = point_form(cx, format)?;
        let converted = {
            let (heap, _clear) = (&cx.heap, ClearErrorOnReturn::enter());
            let key = key.read(heap)?;
            check_size(heap, key.len(), "key")?;
            if key.len() == 0 {
                return Ok(heap.empty_string().as_value());
            }
            let group = EC_GROUP::by_curve_name(nid_by_short_name(heap, curve)?)
                .ok_or_else(|| operation_failed(heap, "Failed to get EC_GROUP"))?;
            let point = group.decode_point(key.racy());
            let point = point.ok_or_else(|| operation_failed(heap, NO_POINT))?;
            (group.encode_point(&point, form)).ok_or_else(|| operation_failed(heap, NO_LENGTH))?
        };
        encode_as(cx, &converted, output_encoding)
    }

    pub(crate) fn generate_keys<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
        format: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let ok = self.key.with(&cx.heap, |key| {
            let _clear = ClearErrorOnReturn::enter();
            key.generate()
        });
        match ok {
            true => self.get_public_key(cx, encoding, format),
            false => Err(operation_failed(&cx.heap, "Failed to generate key")),
        }
    }

    pub(crate) fn compute_secret<'a>(
        &self,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        input_encoding: JsLocal<'a>,
        output_encoding: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let key = Input::attached(cx, key, &"key", input_encoding)?;
        let secret = {
            let (heap, _clear) = (&cx.heap, ClearErrorOnReturn::enter());
            let ours = self.key.get(heap);
            if !ours.check() {
                return Err(error(
                    heap,
                    ErrorCode::CRYPTO_INVALID_KEYPAIR,
                    "Invalid key pair",
                ));
            }
            let key = key.read(heap)?;
            check_size(heap, key.len(), "buffer")?;
            let Some(theirs) = ours.group().decode_point(key.racy()) else {
                let message = "Public key is not valid for specified curve";
                return Err(error(
                    heap,
                    ErrorCode::CRYPTO_ECDH_INVALID_PUBLIC_KEY,
                    message,
                ));
            };
            (ours.compute_key(&theirs))
                .ok_or_else(|| operation_failed(heap, "Failed to compute ECDH key"))?
        };
        encode_as(cx, &secret, output_encoding)
    }

    pub(crate) fn get_public_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        encoding: JsLocal<'a>,
        format: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let form = point_form(cx, format)?;
        let encoded = {
            let (heap, _clear) = (&cx.heap, ClearErrorOnReturn::enter());
            let key = self.key.get(heap);
            let point = (key.public_key())
                .ok_or_else(|| operation_failed(heap, "Failed to get ECDH public key"))?;
            (key.group().encode_point(point, form))
                .ok_or_else(|| operation_failed(heap, NO_LENGTH))?
        };
        encode_as(cx, &encoded, encoding)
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
        encode_as(cx, &key, encoding)
    }

    pub(crate) fn set_public_key<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        let key = Input::attached(cx, key, &"key", encoding)?;
        let (heap, _clear) = (&cx.heap, ClearErrorOnReturn::enter());
        let point = self
            .key
            .get(heap)
            .group()
            .decode_point(key.read(heap)?.racy());
        let point = point.ok_or_else(|| operation_failed(heap, NO_POINT))?;
        match self.key.with(&cx.heap, |key| key.set_public_key(&point)) {
            true => Ok(this),
            false => Err(operation_failed(
                heap,
                "Failed to set EC_POINT as the public key",
            )),
        }
    }

    pub(crate) fn set_private_key<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        key: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        let key = Input::attached(cx, key, &"key", encoding)?;
        let (heap, _clear) = (&cx.heap, ClearErrorOnReturn::enter());
        let scalar = read_number(heap, key, "key")?
            .ok_or_else(|| operation_failed(heap, "Failed to convert Buffer to BN"))?;
        let group = self.key.get(heap).group();
        if !ec::is_valid_private_key(group, &scalar) {
            let message = "Private key is not valid for specified curve.";
            return Err(error(heap, ErrorCode::CRYPTO_INVALID_KEYTYPE, message));
        }
        let key = ec::private_key(group.curve_name(), &scalar)
            .ok_or_else(|| operation_failed(heap, "Failed to generate ECDH public key"))?;
        self.key.replace(key);
        Ok(this)
    }
}

pub(crate) fn get_curves<'a>(heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSArray>> {
    let names = builtin_curves().filter_map(OBJ_nid2sn);
    let mut names: Vec<_> = names.map(|it| it.to_cstr().to_bytes()).collect();
    names.shared_sort_unstable();
    heap.create_array(names, |heap, name| {
        Ok(heap.create_latin1_string(name).as_value())
    })
}

struct Agreement {
    ours: PKey,
    theirs: PKey,
}

impl Task for Agreement {
    type Outcome = core::result::Result<SensitiveBytes, Errors>;

    fn run(self, _: &dyn Fn() -> bool) -> Self::Outcome {
        dh::agree(&self.ours, &self.theirs).ok_or_else(Errors::take)
    }

    fn to_js<'a>(outcome: Self::Outcome, cx: &mut JsScope<'a>) -> Result<'a, Answer<'a>> {
        let heap = &cx.heap;
        const FAILED: &str = "diffieHellman operation failed";
        match outcome {
            Ok(secret) => Ok(heap.create_buffer_for_secret(&secret)?.into()),
            Err(errors) if errors.is_empty() => Err(operation_failed(heap, FAILED)),
            Err(errors) => Err(cx.crypto_error(&errors, FAILED)),
        }
    }
}

pub(crate) fn diffie_hellman<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    const NAMES: [&str; 2] = ["options.privateKey", "options.publicKey"];
    let options = cx.validate_object(options, &"options")?;
    let callback = optional_callback(cx, callback)?;
    let keys = [
        options.get_named(cx, "privateKey")?,
        options.get_named(cx, "publicKey")?,
    ];
    if let Some((&key, name)) = keys
        .iter()
        .zip(NAMES)
        .find(|it| it.0.is_undefined_or_null())
    {
        return Err(cx.invalid_arg_value(&name, key));
    }
    let objects = keys.map(|it| it.as_class_ref::<KeyObject>());
    match objects
        .each_ref()
        .map(|it| it.as_ref().map(|it| it.key().key_type()))
    {
        [Some(kind @ (KeyType::Public | KeyType::Secret)), _] => {
            return Err(wrong_kind(&cx.heap, kind, "private"));
        }
        [_, Some(KeyType::Secret)] => {
            return Err(wrong_kind(&cx.heap, KeyType::Secret, "private or public"));
        }
        _ => {}
    }
    if let [Some(ours), Some(theirs)] = &objects {
        let [ours, theirs] =
            [ours, theirs].map(|it| it.key().as_asymmetric().and_then(|it| Algorithm::of(it)));
        if ours != theirs
            || !matches!(
                ours,
                Some(Algorithm::Dh | Algorithm::Ec | Algorithm::X25519)
            )
        {
            let [ours, theirs] =
                [ours, theirs].map(|it| it.map_or("undefined", Algorithm::type_name));
            return Err(cx.heap.error_with_code(
                ErrorCode::CRYPTO_INCOMPATIBLE_KEY,
                format_args!("Incompatible key types for Diffie-Hellman: {ours} and {theirs}"),
            ));
        }
    }
    let theirs = Asymmetric::new(cx, keys[1], Purpose::ConsumePublic, NAMES[1])?;
    let ours = Asymmetric::new(cx, keys[0], Purpose::ConsumePrivate, NAMES[0])?;
    let agreement = Agreement {
        theirs: theirs.load(cx)?,
        ours: ours.load(cx)?,
    };
    agreement.run_or_schedule(cx, callback)
}
