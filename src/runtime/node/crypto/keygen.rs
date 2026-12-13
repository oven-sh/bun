//! `generateKey()` and `generateKeyPair()`.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_boringssl_sys::{
    ClearErrorOnReturn, EVP_PKEY_ED25519, EVP_PKEY_X25519, NID_ED448, NID_X448,
    OPENSSL_EC_EXPLICIT_CURVE, OPENSSL_EC_NAMED_CURVE, OwnedBignum, OwnedEvpPkey, RSA_F4,
};
use bun_crypto::key::{AsymmetricAlgorithm, Key, KeyGenParams, KeyType};
use bun_crypto::{ErrorQueue, dh, digest};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{ErrorCode, JSObject};

use super::crypto_job::{CallbackArgs, CryptoJob};
use super::diffie_hellman::prime_by_group_name;
use super::key_encoding::{KeyEncodingConfig, parse_output_key_encoding};
use super::key_object::{KeyObject, export_key};
use super::util::{
    EXPECTED_VIEW, Text, curve_by_name, digest_by_name, error_with_code, get_option,
    incompatible_option_pair, lookup_keyword, take_callback, validate_optional_string,
    validate_options,
};
use crate::generated_bindgen::node_crypto_binding::KeyPair;

#[cold]
fn unsupported_type<'a>(cx: &mut JsScope<'a>, r#type: Text<'a>) -> Error<'a> {
    let reason = "must be a supported key type";
    cx.invalid_arg_value_with_reason(&"type", r#type.as_value(), &reason)
}

struct SecretKeyGenJob {
    length: usize,
}

impl SecretKeyGenJob {
    fn from_js<'a>(
        cx: &mut JsScope<'a>,
        r#type: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, Self> {
        #[derive(Clone, Copy)]
        enum SecretKeyType {
            Hmac,
            Aes,
        }
        const TYPES: [(&str, SecretKeyType); 2] =
            [("hmac", SecretKeyType::Hmac), ("aes", SecretKeyType::Aes)];
        const NAME: &str = "options.length";
        let r#type = cx.validate_string(r#type, &"type")?;
        let length = cx
            .validate_object(options, &"options")?
            .get_named(cx, "length")?;
        let bits = match lookup_keyword(&cx.heap, r#type.as_value(), &TYPES)? {
            Some(SecretKeyType::Hmac) => {
                cx.validate_integer(length, &NAME, 8..=i32::MAX.into())? as usize
            }
            Some(SecretKeyType::Aes) => match length.to_js().get_number() {
                Some(bits @ (128.0 | 192.0 | 256.0)) => bits as usize,
                _ => {
                    let reason = "must be one of: 128, 192, 256";
                    return Err(cx.invalid_arg_value_with_reason(&NAME, length, &reason));
                }
            },
            None => return Err(unsupported_type(cx, r#type)),
        };
        Ok(Self { length: bits / 8 })
    }
}

impl CryptoJob for SecretKeyGenJob {
    type Output = core::result::Result<Key, AllocError>;

    fn run(self, _: &dyn Fn() -> bool) -> Self::Output {
        Key::generate_secret(self.length)
    }

    fn output_into_js<'a>(
        output: Self::Output,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, CallbackArgs<'a>> {
        Ok(KeyObject::create(&cx.heap, output?).as_value().into())
    }
}

pub(crate) fn generate_key<'a>(
    cx: &mut JsScope<'a>,
    r#type: JsLocal<'a>,
    mut options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, ()> {
    let callback = take_callback(cx, &mut options, callback)?;
    SecretKeyGenJob::from_js(cx, r#type, options)?.schedule(cx, callback);
    Ok(())
}

pub(crate) fn generate_key_sync<'a>(
    cx: &mut JsScope<'a>,
    r#type: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    Ok(SecretKeyGenJob::from_js(cx, r#type, options)?
        .run_sync(cx)?
        .value)
}

fn parse_rsa_params<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, KeyGenParams> {
    let bits = options.get_named(cx, "modulusLength")?;
    // Above `i32::MAX` this wraps negative, which BoringSSL rejects.
    let bits = cx.validate_uint32(bits, &"options.modulusLength")? as i32;
    let exponent = options.get_named(cx, "publicExponent")?;
    let exponent = if exponent.is_undefined_or_null() {
        RSA_F4
    } else {
        cx.validate_uint32(exponent, &"options.publicExponent")?
    };
    Ok(KeyGenParams::Rsa { bits, exponent })
}

/// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/crypto/keygen.js#L197-L230
fn parse_rsa_pss_params<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, KeyGenParams> {
    parse_rsa_params(cx, options)?;
    let hash = options.get_named(cx, "hashAlgorithm")?;
    let mgf1_hash = options.get_named(cx, "mgf1HashAlgorithm")?;
    let salt_length = options.get_named(cx, "saltLength")?;
    if !salt_length.is_undefined() {
        cx.validate_int32(salt_length, &"options.saltLength", 0..)?;
    }
    let hash = validate_optional_string(cx, hash, "options.hashAlgorithm")?;
    let mgf1_hash = validate_optional_string(cx, mgf1_hash, "options.mgf1HashAlgorithm")?;
    for key in ["hash", "mgf1Hash"] {
        let value = options.get_named(cx, key)?;
        if !value.is_undefined() {
            let name = format_args!("options.{key}");
            return Err(cx.invalid_arg_value_with_reason(&name, value, &"is no longer supported"));
        }
    }
    if let Some(name) = hash {
        digest_by_name(&cx.heap, name)?;
    }
    if let Some(name) = mgf1_hash
        && name.lookup(&cx.heap, digest::by_name)?.is_none()
    {
        let code = ErrorCode::CRYPTO_INVALID_DIGEST;
        return Err(cx
            .heap
            .error_with_string(code, "Invalid MGF1 digest: ", name, ""));
    }
    Ok(KeyGenParams::Unsupported)
}

fn parse_dsa_params<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, KeyGenParams> {
    let bits = options.get_named(cx, "modulusLength")?;
    cx.validate_uint32(bits, &"options.modulusLength")?;
    let divisor_length = options.get_named(cx, "divisorLength")?;
    if !divisor_length.is_undefined_or_null() {
        cx.validate_int32(divisor_length, &"options.divisorLength", 0..)?;
    }
    Ok(KeyGenParams::Unsupported)
}

fn parse_ec_params<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, KeyGenParams> {
    const PARAM_ENCODINGS: [(&str, i32); 2] = [
        ("named", OPENSSL_EC_NAMED_CURVE),
        ("explicit", OPENSSL_EC_EXPLICIT_CURVE),
    ];
    let curve = options.get_named(cx, "namedCurve")?;
    let curve = cx.validate_string(curve, &"options.namedCurve")?;
    let param_encoding = options.get_named(cx, "paramEncoding")?;
    let param_encoding = match lookup_keyword(&cx.heap, param_encoding, &PARAM_ENCODINGS)? {
        Some(param_encoding) => param_encoding,
        None if param_encoding.is_undefined_or_null() => OPENSSL_EC_NAMED_CURVE,
        None => return Err(cx.invalid_arg_value(&"options.paramEncoding", param_encoding)),
    };
    // Node accepts these key types as curve names.
    Ok(match curve_by_name(&cx.heap, curve)? {
        EVP_PKEY_ED25519 => KeyGenParams::Nid(AsymmetricAlgorithm::Ed25519),
        EVP_PKEY_X25519 => KeyGenParams::Nid(AsymmetricAlgorithm::X25519),
        NID_ED448 | NID_X448 => KeyGenParams::Unsupported,
        nid => KeyGenParams::Ec {
            nid,
            param_encoding,
        },
    })
}

fn check_incompatible_options<'a>(
    heap: &JsHeap<'a>,
    name: &str,
    conflicting: &[(&str, JsLocal<'a>)],
) -> Result<'a, ()> {
    for (conflict, value) in conflicting {
        if !value.is_undefined_or_null() {
            return Err(incompatible_option_pair(heap, name, conflict));
        }
    }
    Ok(())
}

fn parse_dh_params<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, KeyGenParams> {
    let group = options.get_named(cx, "group")?;
    let prime = options.get_named(cx, "prime")?;
    let prime_length = options.get_named(cx, "primeLength")?;
    let generator = options.get_named(cx, "generator")?;
    if !group.is_undefined_or_null() {
        let conflicting = [
            ("prime", prime),
            ("primeLength", prime_length),
            ("generator", generator),
        ];
        check_incompatible_options(&cx.heap, "group", &conflicting)?;
        let group = cx.validate_string(group, &"options.group")?;
        return Ok(KeyGenParams::Dh {
            prime: prime_by_group_name(&cx.heap, group)?,
            generator: dh::STANDARD_GENERATOR,
        });
    }
    let prime = if !prime.is_undefined_or_null() {
        check_incompatible_options(&cx.heap, "prime", &[("primeLength", prime_length)])?;
        let buffer = prime.as_buffer_source();
        Some(buffer.ok_or_else(|| cx.invalid_arg_type(&"options.prime", EXPECTED_VIEW, prime))?)
    } else if !prime_length.is_undefined_or_null() {
        cx.validate_int32(prime_length, &"options.primeLength", 0..)?;
        None
    } else {
        let message = "At least one of the group, prime, or primeLength options is required";
        return Err(error_with_code(
            &cx.heap,
            ErrorCode::MISSING_OPTION,
            message,
        ));
    };
    let generator = if generator.is_undefined_or_null() {
        dh::STANDARD_GENERATOR
    } else {
        cx.validate_int32(generator, &"options.generator", 0..)? as u64
    };
    // BoringSSL's `EVP_PKEY_CTX` does not generate parameters.
    let Some(prime) = prime else {
        return Ok(KeyGenParams::Unsupported);
    };
    let _clear = ClearErrorOnReturn::new();
    match prime.with_racy_bytes(&cx.heap, OwnedBignum::from_be_bytes) {
        Some(prime) => Ok(KeyGenParams::Dh { prime, generator }),
        None => Err(error_with_code(
            &cx.heap,
            ErrorCode::OUT_OF_RANGE,
            "prime is too big",
        )),
    }
}

/// `None` stands for a `KeyObject`.
struct KeyPairEncodings {
    public: Option<KeyEncodingConfig>,
    private: Option<KeyEncodingConfig>,
}

struct KeyPairGenJob {
    params: KeyGenParams,
    encodings: KeyPairEncodings,
}

impl KeyPairGenJob {
    fn from_js<'a>(
        cx: &mut JsScope<'a>,
        r#type: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, Self> {
        type ParseFn =
            for<'a> fn(&mut JsScope<'a>, JsLocal<'a, JSObject>) -> Result<'a, KeyGenParams>;
        const PARSERS: [(&str, ParseFn); 5] = [
            ("rsa", parse_rsa_params),
            ("rsa-pss", parse_rsa_pss_params),
            ("dsa", parse_dsa_params),
            ("ec", parse_ec_params),
            ("dh", parse_dh_params),
        ];
        let r#type = cx.validate_string(r#type, &"type")?;
        let options_object = validate_options(cx, options)?;
        let algorithm = r#type.lookup(&cx.heap, AsymmetricAlgorithm::from_key_type_name)?;
        let public = get_option(cx, options_object, "publicKeyEncoding")?;
        let private = get_option(cx, options_object, "privateKeyEncoding")?;
        let mut parse_key_encoding = |value: JsLocal<'a>, key_type, name: &str| {
            if value.is_undefined_or_null() {
                Ok(None)
            } else if value.as_non_callable_object().is_some() {
                parse_output_key_encoding(cx, value, algorithm, key_type, name).map(Some)
            } else {
                Err(cx.invalid_arg_value(&name, value))
            }
        };
        let encodings = KeyPairEncodings {
            public: parse_key_encoding(public, KeyType::Public, "options.publicKeyEncoding")?,
            private: parse_key_encoding(private, KeyType::Private, "options.privateKeyEncoding")?,
        };
        let parse_params = lookup_keyword(&cx.heap, r#type.as_value(), &PARSERS)?;
        let params = match (parse_params, algorithm) {
            (Some(parse_params), _) => {
                let options = cx.validate_object(options, &"options")?;
                parse_params(cx, options)?
            }
            (None, Some(algorithm)) => KeyGenParams::Nid(algorithm),
            (None, None) => return Err(unsupported_type(cx, r#type)),
        };
        Ok(Self { params, encodings })
    }
}

impl CryptoJob for KeyPairGenJob {
    type Output = core::result::Result<(OwnedEvpPkey, KeyPairEncodings), ErrorQueue>;

    fn run(self, _: &dyn Fn() -> bool) -> Self::Output {
        let key = self.params.generate_key().ok_or_else(ErrorQueue::take)?;
        Ok((key, self.encodings))
    }

    fn output_into_js<'a>(
        output: Self::Output,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, CallbackArgs<'a>> {
        let (key, encodings) =
            output.map_err(|queue| cx.crypto_error(&queue, "Key generation job failed"))?;
        let mut key_to_js = |key, config: Option<KeyEncodingConfig>| match config {
            Some(config) => export_key(cx, &key, &config),
            None => Ok(KeyObject::create(&cx.heap, key).as_value().as_value()),
        };
        Ok(CallbackArgs {
            value: key_to_js(Key::Public(key.clone()), encodings.public)?,
            extra: Some(key_to_js(Key::Private(key), encodings.private)?),
        })
    }
}

pub(crate) fn generate_key_pair<'a>(
    cx: &mut JsScope<'a>,
    r#type: JsLocal<'a>,
    mut options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, ()> {
    let callback = take_callback(cx, &mut options, callback)?;
    KeyPairGenJob::from_js(cx, r#type, options)?.schedule(cx, callback);
    Ok(())
}

pub(crate) fn generate_key_pair_sync<'a>(
    cx: &mut JsScope<'a>,
    r#type: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, KeyPair<'a>> {
    let keys = KeyPairGenJob::from_js(cx, r#type, options)?.run_sync(cx)?;
    Ok(KeyPair {
        public_key: keys.value,
        private_key: keys.extra.unwrap_or(JsLocal::UNDEFINED),
    })
}
