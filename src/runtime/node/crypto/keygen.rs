//! `generateKey()` and `generateKeyPair()`.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_boringssl_sys::{
    BigNum, ClearErrorOnReturn, NID_ED448, NID_X448, OPENSSL_EC_EXPLICIT_CURVE,
    OPENSSL_EC_NAMED_CURVE, PKey,
};
use bun_core::SensitiveBytes;
use bun_crypto::dh;
use bun_crypto::error::Errors;
use bun_crypto::key::{Algorithm, Key, KeyType, Parameters};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{ErrorCode, JSObject};

use super::arguments::{
    Text, as_buffer, digest_named, error, error_naming, keyword, member, optional_object,
    options_and_callback,
};
use super::key_encoding::{self, Output};
use super::key_input::curve_named;
use super::key_object::{KeyObject, export};
use super::task::{Answer, Task};
use crate::generated_bindgen::node_crypto_binding::KeyPair;

#[cold]
fn unsupported_type<'a>(cx: &mut JsScope<'a>, name: Text<'a>) -> Error<'a> {
    cx.invalid_arg_value_because(&"type", name.as_value(), &"must be a supported key type")
}

struct NewSecret {
    length: usize,
}

impl NewSecret {
    fn new<'a>(cx: &mut JsScope<'a>, name: JsLocal<'a>, options: JsLocal<'a>) -> Result<'a, Self> {
        const NAME: &str = "options.length";
        let name = cx.validate_string(name, &"type")?;
        let length = cx
            .validate_object(options, &"options")?
            .get_named(cx, "length")?;
        let bits = match keyword(&cx.heap, name.as_value(), &[("hmac", false), ("aes", true)])? {
            Some(false) => cx.validate_integer(length, &NAME, 8..=i32::MAX.into())? as usize,
            Some(true) => match length.to_js().get_number() {
                Some(bits @ (128.0 | 192.0 | 256.0)) => bits as usize,
                _ => {
                    let reason = "must be one of: 128, 192, 256";
                    return Err(cx.invalid_arg_value_because(&NAME, length, &reason));
                }
            },
            None => return Err(unsupported_type(cx, name)),
        };
        Ok(Self { length: bits / 8 })
    }
}

impl Task for NewSecret {
    type Outcome = core::result::Result<SensitiveBytes, AllocError>;

    fn run(self, _: &dyn Fn() -> bool) -> Self::Outcome {
        let mut key = SensitiveBytes::try_with_capacity(self.length)?;
        key.append_with(self.length, bun_boringssl_sys::rand_bytes_buf);
        Ok(key)
    }

    fn to_js<'a>(outcome: Self::Outcome, cx: &mut JsScope<'a>) -> Result<'a, Answer<'a>> {
        let heap = &cx.heap;
        Ok(KeyObject::create(heap, Key::secret(outcome?))
            .as_value()
            .into())
    }
}

pub(crate) fn generate_key<'a>(
    cx: &mut JsScope<'a>,
    name: JsLocal<'a>,
    options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, ()> {
    let (options, callback) = options_and_callback(options, callback);
    let callback = cx.validate_function(callback, &"callback")?;
    NewSecret::new(cx, name, options)?.schedule(cx, callback);
    Ok(())
}

pub(crate) fn generate_key_sync<'a>(
    cx: &mut JsScope<'a>,
    name: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    Ok(NewSecret::new(cx, name, options)?.run_now(cx)?.0)
}

fn rsa_parameters<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, Parameters> {
    let bits = options.get_named(cx, "modulusLength")?;
    let bits = cx.validate_uint32(bits, &"options.modulusLength")? as i32;
    let exponent = options.get_named(cx, "publicExponent")?;
    let exponent = match exponent.is_undefined_or_null() {
        true => 0x10001,
        false => cx.validate_uint32(exponent, &"options.publicExponent")?,
    };
    Ok(Parameters::Rsa { bits, exponent })
}

fn rsa_pss_parameters<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, Parameters> {
    rsa_parameters(cx, options)?;
    let hash = options.get_named(cx, "hashAlgorithm")?;
    let mgf1_hash = options.get_named(cx, "mgf1HashAlgorithm")?;
    let salt_length = options.get_named(cx, "saltLength")?;
    if !salt_length.is_undefined() {
        cx.validate_int32(salt_length, &"options.saltLength", 0)?;
    }
    let mut name = |value: JsLocal<'a>, name: &str| match value.is_undefined() {
        true => Ok(None),
        false => cx.validate_string(value, &name).map(Some),
    };
    let hash = name(hash, "options.hashAlgorithm")?;
    let mgf1_hash = name(mgf1_hash, "options.mgf1HashAlgorithm")?;
    for removed in ["hash", "mgf1Hash"] {
        let value = options.get_named(cx, removed)?;
        if !value.is_undefined() {
            let name = format_args!("options.{removed}");
            return Err(cx.invalid_arg_value_because(&name, value, &"is no longer supported"));
        }
    }
    hash.map(|it| digest_named(&cx.heap, it)).transpose()?;
    if let Some(name) = mgf1_hash
        && name
            .look_up(&cx.heap, bun_crypto::digest::by_name)?
            .is_none()
    {
        let code = ErrorCode::CRYPTO_INVALID_DIGEST;
        return Err(error_naming(
            &cx.heap,
            code,
            "Invalid MGF1 digest: ",
            name,
            "",
        ));
    }
    Ok(Parameters::Unsupported)
}

fn dsa_parameters<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, Parameters> {
    let bits = options.get_named(cx, "modulusLength")?;
    cx.validate_uint32(bits, &"options.modulusLength")?;
    let divisor_length = options.get_named(cx, "divisorLength")?;
    if !divisor_length.is_undefined_or_null() {
        cx.validate_int32(divisor_length, &"options.divisorLength", 0)?;
    }
    Ok(Parameters::Unsupported)
}

fn ec_parameters<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, Parameters> {
    const ENCODINGS: [(&str, i32); 2] = [
        ("named", OPENSSL_EC_NAMED_CURVE),
        ("explicit", OPENSSL_EC_EXPLICIT_CURVE),
    ];
    let curve = options.get_named(cx, "namedCurve")?;
    let curve = cx.validate_string(curve, &"options.namedCurve")?;
    let encoding = options.get_named(cx, "paramEncoding")?;
    let encoding = match keyword(&cx.heap, encoding, &ENCODINGS)? {
        Some(encoding) => encoding,
        None if encoding.is_undefined_or_null() => OPENSSL_EC_NAMED_CURVE,
        None => return Err(cx.invalid_arg_value(&"options.paramEncoding", encoding)),
    };
    let nid = curve_named(&cx.heap, curve)?;
    if matches!(nid, NID_ED448 | NID_X448) {
        return Ok(Parameters::Unsupported);
    }
    let other = [Algorithm::Ed25519, Algorithm::X25519]
        .into_iter()
        .find(|it| it.id() == nid);
    Ok(other.map_or(Parameters::Ec { nid, encoding }, Parameters::Other))
}

fn dh_parameters<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, Parameters> {
    let group = options.get_named(cx, "group")?;
    let prime = options.get_named(cx, "prime")?;
    let prime_length = options.get_named(cx, "primeLength")?;
    let generator = options.get_named(cx, "generator")?;
    let excludes = |heap: &JsHeap<'a>, name: &str, others: &[(&str, JsLocal<'a>)]| match others
        .iter()
        .find(|it| !it.1.is_undefined_or_null())
    {
        Some((other, _)) => Err(heap.error_with_code(
            ErrorCode::INCOMPATIBLE_OPTION_PAIR,
            format_args!("Option \"{name}\" cannot be used in combination with option \"{other}\""),
        )),
        None => Ok(()),
    };
    if !group.is_undefined_or_null() {
        let others = [
            ("prime", prime),
            ("primeLength", prime_length),
            ("generator", generator),
        ];
        excludes(&cx.heap, "group", &others)?;
        let group = cx.validate_string(group, &"options.group")?;
        return Ok(Parameters::Dh {
            prime: super::diffie_hellman::prime_of_group(&cx.heap, group)?,
            generator: dh::STANDARD_GENERATOR,
        });
    }
    let prime = if !prime.is_undefined_or_null() {
        excludes(&cx.heap, "prime", &[("primeLength", prime_length)])?;
        let expected = "an instance of Buffer, TypedArray, or DataView";
        Some(
            as_buffer(prime)
                .ok_or_else(|| cx.invalid_arg_type(&"options.prime", expected, prime))?,
        )
    } else if !prime_length.is_undefined_or_null() {
        cx.validate_int32(prime_length, &"options.primeLength", 0)?;
        None
    } else {
        let message = "At least one of the group, prime, or primeLength options is required";
        return Err(error(&cx.heap, ErrorCode::MISSING_OPTION, message));
    };
    let generator = match generator.is_undefined_or_null() {
        true => dh::STANDARD_GENERATOR,
        false => cx.validate_int32(generator, &"options.generator", 0)? as u64,
    };
    let Some(prime) = prime else {
        return Ok(Parameters::Unsupported);
    };
    let _clear = ClearErrorOnReturn::enter();
    match prime.with_racy_bytes(&cx.heap, |it| BigNum::from_be_bytes(it)) {
        Some(prime) => Ok(Parameters::Dh { prime, generator }),
        None => Err(error(&cx.heap, ErrorCode::OUT_OF_RANGE, "prime is too big")),
    }
}

/// `None` stands for a `KeyObject`.
struct Outputs {
    public: Option<Output>,
    private: Option<Output>,
}

struct NewPair(Parameters, Outputs);

impl NewPair {
    fn new<'a>(cx: &mut JsScope<'a>, name: JsLocal<'a>, options: JsLocal<'a>) -> Result<'a, Self> {
        type Read = for<'a> fn(&mut JsScope<'a>, JsLocal<'a, JSObject>) -> Result<'a, Parameters>;
        const WITH_OPTIONS: [(&str, Read); 5] = [
            ("rsa", rsa_parameters),
            ("rsa-pss", rsa_pss_parameters),
            ("dsa", dsa_parameters),
            ("ec", ec_parameters),
            ("dh", dh_parameters),
        ];
        let name = cx.validate_string(name, &"type")?;
        let object = optional_object(cx, options)?;
        let algorithm = name.look_up(&cx.heap, Algorithm::from_type_name)?;
        let public = member(cx, object, "publicKeyEncoding")?;
        let private = member(cx, object, "privateKeyEncoding")?;
        let mut output = |value: JsLocal<'a>, kind, name: &str| {
            if value.is_undefined_or_null() {
                Ok(None)
            } else if value.downcast::<JSObject>().is_some() && value.as_callable().is_none() {
                key_encoding::for_writing(cx, value, algorithm, kind, name).map(Some)
            } else {
                Err(cx.invalid_arg_value(&name, value))
            }
        };
        let outputs = Outputs {
            public: output(public, KeyType::Public, "options.publicKeyEncoding")?,
            private: output(private, KeyType::Private, "options.privateKeyEncoding")?,
        };
        let parameters = match (
            keyword(&cx.heap, name.as_value(), &WITH_OPTIONS)?,
            algorithm,
        ) {
            (Some(read), _) => {
                let options = cx.validate_object(options, &"options")?;
                read(cx, options)?
            }
            (None, Some(algorithm)) => Parameters::Other(algorithm),
            (None, None) => return Err(unsupported_type(cx, name)),
        };
        Ok(Self(parameters, outputs))
    }
}

impl Task for NewPair {
    type Outcome = core::result::Result<(PKey, Outputs), Errors>;

    fn run(self, _: &dyn Fn() -> bool) -> Self::Outcome {
        Ok((self.0.generate().ok_or_else(Errors::take)?, self.1))
    }

    fn to_js<'a>(outcome: Self::Outcome, cx: &mut JsScope<'a>) -> Result<'a, Answer<'a>> {
        let (key, outputs) =
            outcome.map_err(|errors| cx.crypto_error(&errors, "Key generation job failed"))?;
        let mut write = |key, output: Option<Output>| match output {
            Some(output) => export(cx, &key, &output),
            None => Ok(KeyObject::create(&cx.heap, key).as_value().as_value()),
        };
        let public = write(Key::Public(key.clone()), outputs.public)?;
        Ok(Answer(
            public,
            Some(write(Key::Private(key), outputs.private)?),
        ))
    }
}

pub(crate) fn generate_key_pair<'a>(
    cx: &mut JsScope<'a>,
    name: JsLocal<'a>,
    options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, ()> {
    let (options, callback) = options_and_callback(options, callback);
    let callback = cx.validate_function(callback, &"callback")?;
    NewPair::new(cx, name, options)?.schedule(cx, callback);
    Ok(())
}

pub(crate) fn generate_key_pair_sync<'a>(
    cx: &mut JsScope<'a>,
    name: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, KeyPair<'a>> {
    let Answer(public_key, private_key) = NewPair::new(cx, name, options)?.run_now(cx)?;
    Ok(KeyPair {
        public_key,
        private_key: private_key.unwrap_or(JsLocal::UNDEFINED),
    })
}
