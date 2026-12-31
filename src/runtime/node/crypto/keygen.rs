//! `generateKey()` and `generateKeyPair()`.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_boringssl::pkey::PKey;
use bun_boringssl_sys::{
    ClearErrorOnReturn, EVP_PKEY_ED448, EVP_PKEY_ED25519, EVP_PKEY_X448, EVP_PKEY_X25519,
    EcParamEncoding, OwnedBignum, RSA_F4,
};
use bun_crypto::key::{AsymmetricKeyType, KeyObjectData};
use bun_crypto::keygen::KeyPairParams;
use bun_crypto::{CryptoErrorStore, dh, digest};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{ErrorCode, JSObject};

use super::crypto_job::{CryptoJob, JobResult};
use super::diffie_hellman::prime_by_group_name;
use super::key_encoding::{
    KeyEncoding, PrivateKeyEncodingConfig, parse_private_key_encoding, parse_public_key_encoding,
};
use super::key_object::{KeyObject, encode_asymmetric_key};
use super::util::{
    EXPECTED_ARRAY_BUFFER_VIEW, Text, curve_nid_by_name, digest_by_name, find_one_of,
    get_named_or_undefined, incompatible_option_pair, normalize_options_and_callback,
};
use crate::generated_bindgen::node_crypto_binding::KeyPair;

#[cold]
fn unsupported_type<'a>(cx: &mut JsScope<'a>, r#type: Text<'a>) -> Error<'a> {
    let reason = "must be a supported key type";
    cx.invalid_arg_value_with_reason(&"type", r#type.as_value(), &reason)
}

struct SecretKeyGenJob {
    byte_length: usize,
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
        const SECRET_KEY_TYPES: [(&str, SecretKeyType); 2] =
            [("hmac", SecretKeyType::Hmac), ("aes", SecretKeyType::Aes)];
        const LENGTH_OPTION: &str = "options.length";
        let r#type = cx.validate_string(r#type, &"type")?;
        let length = cx
            .validate_object(options, &"options")?
            .get_named(cx, "length")?;
        let bits = match find_one_of(&cx.heap, r#type.as_value(), &SECRET_KEY_TYPES)? {
            Some(SecretKeyType::Hmac) => {
                cx.validate_integer(length, &LENGTH_OPTION, 8..=i32::MAX.into())? as usize
            }
            Some(SecretKeyType::Aes) => match length.to_js().get_number() {
                Some(bits @ (128.0 | 192.0 | 256.0)) => bits as usize,
                _ => {
                    let reason = "must be one of: 128, 192, 256";
                    return Err(cx.invalid_arg_value_with_reason(&LENGTH_OPTION, length, &reason));
                }
            },
            None => return Err(unsupported_type(cx, r#type)),
        };
        Ok(Self {
            byte_length: bits / 8,
        })
    }
}

impl CryptoJob for SecretKeyGenJob {
    type Output = core::result::Result<KeyObjectData, AllocError>;

    fn run(self, _: &dyn Fn() -> bool) -> Self::Output {
        KeyObjectData::generate_secret(self.byte_length)
    }

    fn encode_output<'a>(cx: &mut JsScope<'a>, output: Self::Output) -> Result<'a, JobResult<'a>> {
        Ok(KeyObject::create(&cx.heap, output?).as_value().into())
    }
}

pub(crate) fn generate_key<'a>(
    cx: &mut JsScope<'a>,
    r#type: JsLocal<'a>,
    options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, ()> {
    let (options, callback) = normalize_options_and_callback(cx, options, callback)?;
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
) -> Result<'a, KeyPairParams> {
    let modulus_length = options.get_named(cx, "modulusLength")?;
    // Above `i32::MAX` this wraps negative, which BoringSSL rejects.
    let modulus_length = cx.validate_uint32(modulus_length, &"options.modulusLength")? as i32;
    let public_exponent = options.get_named(cx, "publicExponent")?;
    let public_exponent = if public_exponent.is_undefined_or_null() {
        RSA_F4
    } else {
        cx.validate_uint32(public_exponent, &"options.publicExponent")?
    };
    Ok(KeyPairParams::Rsa {
        modulus_bits: modulus_length,
        exponent: public_exponent,
    })
}

/// Only validated: BoringSSL's `EVP_PKEY_CTX` generates no such key.
/// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/crypto/keygen.js#L197-L230
fn parse_rsa_pss_params<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, KeyPairParams> {
    parse_rsa_params(cx, options)?;
    let hash = options.get_named(cx, "hashAlgorithm")?;
    let mgf1_hash = options.get_named(cx, "mgf1HashAlgorithm")?;
    let salt_length = options.get_named(cx, "saltLength")?;
    if !salt_length.is_undefined() {
        cx.validate_int32(salt_length, &"options.saltLength", 0..)?;
    }
    let hash = cx.validate_optional_string(hash, &"options.hashAlgorithm")?;
    let mgf1_hash = cx.validate_optional_string(mgf1_hash, &"options.mgf1HashAlgorithm")?;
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
        && name
            .with_first_characters(&cx.heap, digest::by_name)?
            .is_none()
    {
        let code = ErrorCode::CRYPTO_INVALID_DIGEST;
        return Err(cx
            .heap
            .error_with_code_around(code, "Invalid MGF1 digest: ", name, ""));
    }
    Ok(KeyPairParams::Unsupported)
}

/// Only validated: BoringSSL's `EVP_PKEY_CTX` generates no such key.
fn parse_dsa_params<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, KeyPairParams> {
    let modulus_length = options.get_named(cx, "modulusLength")?;
    cx.validate_uint32(modulus_length, &"options.modulusLength")?;
    let divisor_length = options.get_named(cx, "divisorLength")?;
    if !divisor_length.is_undefined_or_null() {
        cx.validate_int32(divisor_length, &"options.divisorLength", 0..)?;
    }
    Ok(KeyPairParams::Unsupported)
}

fn parse_ec_params<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, KeyPairParams> {
    const PARAM_ENCODINGS: [(&str, EcParamEncoding); 2] = [
        ("named", EcParamEncoding::Named),
        ("explicit", EcParamEncoding::Explicit),
    ];
    let curve = options.get_named(cx, "namedCurve")?;
    let curve = cx.validate_string(curve, &"options.namedCurve")?;
    let param_encoding = options.get_named(cx, "paramEncoding")?;
    let param_encoding = match find_one_of(&cx.heap, param_encoding, &PARAM_ENCODINGS)? {
        Some(param_encoding) => param_encoding,
        None if param_encoding.is_undefined_or_null() => EcParamEncoding::Named,
        None => return Err(cx.invalid_arg_value(&"options.paramEncoding", param_encoding)),
    };
    // Node accepts these key types as curve names.
    Ok(match curve_nid_by_name(&cx.heap, curve)? {
        EVP_PKEY_ED25519 => KeyPairParams::Named(AsymmetricKeyType::Ed25519),
        EVP_PKEY_X25519 => KeyPairParams::Named(AsymmetricKeyType::X25519),
        EVP_PKEY_ED448 | EVP_PKEY_X448 => KeyPairParams::Unsupported,
        nid => KeyPairParams::Ec {
            nid,
            param_encoding,
        },
    })
}

fn reject_incompatible_options<'a>(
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
) -> Result<'a, KeyPairParams> {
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
        reject_incompatible_options(&cx.heap, "group", &conflicting)?;
        let group = cx.validate_string(group, &"options.group")?;
        return Ok(KeyPairParams::Dh {
            prime: prime_by_group_name(&cx.heap, group)?,
            generator: dh::STANDARD_GENERATOR,
        });
    }
    let prime = if !prime.is_undefined_or_null() {
        reject_incompatible_options(&cx.heap, "prime", &[("primeLength", prime_length)])?;
        let buffer = prime.as_buffer_source();
        Some(buffer.ok_or_else(|| {
            cx.invalid_arg_type(&"options.prime", EXPECTED_ARRAY_BUFFER_VIEW, prime)
        })?)
    } else if !prime_length.is_undefined_or_null() {
        cx.validate_int32(prime_length, &"options.primeLength", 0..)?;
        None
    } else {
        let message =
            format_args!("At least one of the group, prime, or primeLength options is required");
        return Err(cx.heap.error_with_code(ErrorCode::MISSING_OPTION, message));
    };
    let generator = if generator.is_undefined_or_null() {
        dh::STANDARD_GENERATOR
    } else {
        cx.validate_int32(generator, &"options.generator", 0..)? as u64
    };
    // BoringSSL's `EVP_PKEY_CTX` does not generate parameters.
    let Some(prime) = prime else {
        return Ok(KeyPairParams::Unsupported);
    };
    let _clear = ClearErrorOnReturn::new();
    match prime.with_racy_bytes(&cx.heap, |it| OwnedBignum::from_be_bytes(it)) {
        Some(prime) => Ok(KeyPairParams::Dh { prime, generator }),
        None => Err(cx
            .heap
            .error_with_code(ErrorCode::OUT_OF_RANGE, format_args!("prime is too big"))),
    }
}

/// `None`: the key is returned as a `KeyObject`.
struct KeyPairEncodings {
    public_key_encoding: Option<KeyEncoding>,
    private_key_encoding: Option<PrivateKeyEncodingConfig>,
}

fn parse_optional_key_encoding<'a, T>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    key_type: Option<AsymmetricKeyType>,
    name: &str,
    parse: fn(&mut JsScope<'a>, JsLocal<'a>, Option<AsymmetricKeyType>, &str) -> Result<'a, T>,
) -> Result<'a, Option<T>> {
    if value.is_undefined_or_null() {
        Ok(None)
    } else if value.as_non_callable_object().is_some() {
        parse(cx, value, key_type, name).map(Some)
    } else {
        Err(cx.invalid_arg_value(&name, value))
    }
}

struct KeyPairGenJob {
    params: KeyPairParams,
    encodings: KeyPairEncodings,
}

impl KeyPairGenJob {
    fn from_js<'a>(
        cx: &mut JsScope<'a>,
        r#type: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, Self> {
        type ParseFn =
            for<'a> fn(&mut JsScope<'a>, JsLocal<'a, JSObject>) -> Result<'a, KeyPairParams>;
        const PARSERS: [(&str, ParseFn); 5] = [
            ("rsa", parse_rsa_params),
            ("rsa-pss", parse_rsa_pss_params),
            ("dsa", parse_dsa_params),
            ("ec", parse_ec_params),
            ("dh", parse_dh_params),
        ];
        let r#type = cx.validate_string(r#type, &"type")?;
        let options_object = cx.validate_optional_object(options, &"options")?;
        let key_type = r#type.with_first_characters(&cx.heap, AsymmetricKeyType::from_name)?;
        let public_key_encoding = get_named_or_undefined(cx, options_object, "publicKeyEncoding")?;
        let private_key_encoding =
            get_named_or_undefined(cx, options_object, "privateKeyEncoding")?;
        let encodings = KeyPairEncodings {
            public_key_encoding: parse_optional_key_encoding(
                cx,
                public_key_encoding,
                key_type,
                "options.publicKeyEncoding",
                parse_public_key_encoding,
            )?,
            private_key_encoding: parse_optional_key_encoding(
                cx,
                private_key_encoding,
                key_type,
                "options.privateKeyEncoding",
                parse_private_key_encoding,
            )?,
        };
        let parse_params = find_one_of(&cx.heap, r#type.as_value(), &PARSERS)?;
        let params = match (parse_params, key_type) {
            (Some(parse_params), _) => {
                let options = cx.validate_object(options, &"options")?;
                parse_params(cx, options)?
            }
            (None, Some(key_type)) => KeyPairParams::Named(key_type),
            (None, None) => return Err(unsupported_type(cx, r#type)),
        };
        Ok(Self { params, encodings })
    }
}

impl CryptoJob for KeyPairGenJob {
    type Output = core::result::Result<(PKey, KeyPairEncodings), CryptoErrorStore>;

    fn run(self, _: &dyn Fn() -> bool) -> Self::Output {
        let key = self
            .params
            .generate()
            .ok_or_else(CryptoErrorStore::capture)?;
        Ok((key, self.encodings))
    }

    fn encode_output<'a>(cx: &mut JsScope<'a>, output: Self::Output) -> Result<'a, JobResult<'a>> {
        let (key, encodings) =
            output.map_err(|errors| cx.crypto_error(&errors, "Key generation job failed"))?;
        let mut key_to_js = |data, encoding, encryption| match encoding {
            Some(encoding) => encode_asymmetric_key(cx, &data, encoding, encryption),
            None => Ok(KeyObject::create(&cx.heap, data).as_value().as_value()),
        };
        let private_key_encoding = encodings.private_key_encoding.as_ref();
        Ok(JobResult {
            value: key_to_js(
                KeyObjectData::Public(key.clone()),
                encodings.public_key_encoding,
                None,
            )?,
            second_value: Some(key_to_js(
                KeyObjectData::Private(key),
                private_key_encoding.map(|it| it.encoding),
                private_key_encoding.and_then(|it| it.encryption.as_ref()),
            )?),
        })
    }
}

pub(crate) fn generate_key_pair<'a>(
    cx: &mut JsScope<'a>,
    r#type: JsLocal<'a>,
    options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, ()> {
    let (options, callback) = normalize_options_and_callback(cx, options, callback)?;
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
        private_key: keys.second_value.unwrap_or(JsLocal::UNDEFINED),
    })
}
