//! Key arguments: `prepareSecretKey()` and `prepareAsymmetricKey()` of Node's lib/internal/crypto/keys.js.

#![forbid(unsafe_code)]

use bun_boringssl_sys::{
    MLDSA87_PUBLIC_KEY_BYTES, MarkPopErrorOnReturn, OwnedEvpPkey, RsaPrivateComponents,
};
use bun_core::{RacyBytes, SensitiveBytes};
use bun_crypto::key::{self, AsymmetricAlgorithm, InputFormat, Key, KeyType, SecretKey};
use bun_crypto::{ParseKeyError, ec, jwk};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::webcore::{CryptoDeprecation, CryptoKey, GlobalScope};
use bun_jsc::{BuiltinName, ErrorCode, JSObject};
use bun_ptr::RefPtr;

use super::byte_source::{ByteSource, Bytes};
use super::key_encoding::{FormatType, incompatible_key_encoding, parse_input_key_encoding};
use super::key_object::KeyObject;
use super::util::{
    EXPECTED_BUFFER, EXPECTED_STRING_OR_BUFFER, check_size_int32, curve_by_name, error_with_code,
    lookup_keyword, string_equals,
};
use crate::node::Encoding;

const EXPECTED_KEY: &str = "of type string or an instance of ArrayBuffer, Buffer, TypedArray, DataView, KeyObject, or CryptoKey";

#[cold]
pub(super) fn invalid_key_object_type<'a>(
    heap: &JsHeap<'a>,
    key_type: KeyType,
    expected: &str,
) -> Error<'a> {
    let key_type = key_type.name();
    let message = format_args!("Invalid key object type {key_type}, expected {expected}.");
    heap.error_with_code(ErrorCode::CRYPTO_INVALID_KEY_OBJECT_TYPE, message)
}

/// From a `KeyObject` or a `CryptoKey`.
fn key_from_js<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Option<Key>> {
    if let Some(object) = value.as_class_ref::<KeyObject>() {
        return Ok(Some(object.key().clone()));
    }
    let Some(object) = value.as_class_ref::<CryptoKey>() else {
        return Ok(None);
    };
    GlobalScope::emit_deprecation_warning(cx, CryptoDeprecation::CryptoKeyInNodeCrypto)?;
    Ok(Some(object.key().clone()))
}

pub(super) enum PreparedSecretKey<'a> {
    Key(RefPtr<SecretKey>),
    Bytes(ByteSource<'a>),
}

impl<'a> PreparedSecretKey<'a> {
    fn from_key(heap: &JsHeap<'a>, key: Key) -> Result<'a, Self> {
        match key {
            Key::Secret(secret) => Ok(Self::Key(secret)),
            key => Err(invalid_key_object_type(heap, key.key_type(), "secret")),
        }
    }

    /// `prepareSecretKey()`
    #[inline]
    pub(super) fn from_js(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, Self> {
        match ByteSource::from_js(&cx.heap, value, encoding)? {
            Some(input) => Ok(Self::Bytes(input)),
            None => Self::from_key_object(cx, value),
        }
    }

    fn from_key_object(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Self> {
        match key_from_js(cx, value)? {
            Some(key) => Self::from_key(&cx.heap, key),
            None => Err(cx.invalid_arg_type(&"key", EXPECTED_KEY, value)),
        }
    }

    pub(super) fn read<'h>(&'h self, heap: &'h JsHeap<'a>) -> Result<'a, Bytes<'h, 'a>> {
        let bytes = match self {
            Self::Key(secret) => Bytes::Borrowed(secret),
            Self::Bytes(input) => input.read(heap)?,
        };
        check_size_int32(heap, bytes.len(), "key is too big")?;
        Ok(bytes)
    }

    #[inline]
    pub(super) fn with_racy_bytes<R>(
        &self,
        heap: &JsHeap<'a>,
        f: impl FnOnce(RacyBytes<'_>) -> Result<'a, R>,
    ) -> Result<'a, R> {
        let f = |key: RacyBytes<'_>| {
            check_size_int32(heap, key.len(), "key is too big")?;
            f(key)
        };
        match self {
            Self::Key(secret) => f(secret[..].into()),
            Self::Bytes(input) => input.with_racy_bytes(heap, f)?,
        }
    }

    pub(super) fn into_secret_key(self, heap: &JsHeap<'a>) -> Result<'a, RefPtr<SecretKey>> {
        match self {
            Self::Key(secret) => Ok(secret),
            Self::Bytes(input) => Ok(SecretKey::new(input.copy_checked(heap, "key is too big")?)),
        }
    }
}

#[derive(Clone, Copy)]
pub(super) enum KeyInputContext {
    ConsumePublic,
    ConsumePrivate,
    CreatePublic,
    CreatePrivate,
}

impl KeyInputContext {
    fn needs_private_key(self) -> bool {
        matches!(self, Self::ConsumePrivate | Self::CreatePrivate)
    }

    fn expected_type(self) -> &'static str {
        match self {
            Self::CreatePrivate => EXPECTED_STRING_OR_BUFFER,
            _ => EXPECTED_KEY,
        }
    }

    fn asymmetric_key_from_js<'a>(
        self,
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
    ) -> Result<'a, Option<OwnedEvpPkey>> {
        match (key_from_js(cx, value)?, self) {
            (None, _) => Ok(None),
            (Some(_), Self::CreatePrivate) => {
                Err(cx.invalid_arg_type(&"key", EXPECTED_STRING_OR_BUFFER, value))
            }
            (Some(Key::Private(key)), _) | (Some(Key::Public(key)), Self::ConsumePublic) => {
                Ok(Some(key))
            }
            (Some(key), Self::ConsumePublic) => Err(invalid_key_object_type(
                &cx.heap,
                key.key_type(),
                "private or public",
            )),
            (Some(key), _) => Err(invalid_key_object_type(&cx.heap, key.key_type(), "private")),
        }
    }
}

pub(super) enum PreparedAsymmetricKey<'a> {
    Key(OwnedEvpPkey),
    Encoded {
        data: ByteSource<'a>,
        format: InputFormat,
        passphrase: Option<SensitiveBytes>,
        context: KeyInputContext,
    },
}

impl<'a> PreparedAsymmetricKey<'a> {
    /// `prepareAsymmetricKey()`
    pub(super) fn from_js(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        context: KeyInputContext,
        name: &str,
    ) -> Result<'a, Self> {
        if let Some(key) = context.asymmetric_key_from_js(cx, value)? {
            return Ok(Self::Key(key));
        }
        if let Some(data) = ByteSource::from_js(&cx.heap, value, JsLocal::UNDEFINED)? {
            return Ok(Self::Encoded {
                data,
                format: InputFormat::Pem,
                passphrase: None,
                context,
            });
        }
        let Some(options) = value.as_non_callable_object() else {
            return Err(cx.invalid_arg_type(&name, context.expected_type(), value));
        };
        let data = options.get_named(cx, "key")?;
        let encoding = options.get(cx, BuiltinName::encoding)?;
        let format = options.get_named(cx, "format")?;
        if let Some(key) = context.asymmetric_key_from_js(cx, data)? {
            return Ok(Self::Key(key));
        }
        let data_name = format_args!("{name}.key");
        match FormatType::from_js(&cx.heap, format)? {
            Some(FormatType::Jwk) => {
                let jwk = cx.validate_object(data, &data_name)?;
                import_jwk(cx, jwk, context).map(Self::Key)
            }
            Some(FormatType::RawPublic) if context.needs_private_key() => {
                Err(cx.invalid_arg_value(&format_args!("{name}.format"), format))
            }
            Some(raw @ (FormatType::RawPublic | FormatType::RawPrivate | FormatType::RawSeed)) => {
                let Some(data) = data.as_buffer_source() else {
                    return Err(cx.invalid_arg_type(&data_name, EXPECTED_BUFFER, data));
                };
                import_raw(cx, options, data.into(), raw, name).map(Self::Key)
            }
            Some(FormatType::Pem | FormatType::Der) | None => {
                let Some(data) = ByteSource::from_js(&cx.heap, data, encoding)? else {
                    return Err(cx.invalid_arg_type(&data_name, context.expected_type(), data));
                };
                let key_type = context.needs_private_key().then_some(KeyType::Private);
                let (format, passphrase) = parse_input_key_encoding(cx, value, key_type, name)?;
                Ok(Self::Encoded {
                    data,
                    format,
                    passphrase,
                    context,
                })
            }
        }
    }

    pub(super) fn into_pkey(self, cx: &mut JsScope<'a>) -> Result<'a, OwnedEvpPkey> {
        let (data, format, passphrase, context) = match self {
            Self::Key(key) => return Ok(key),
            Self::Encoded {
                data,
                format,
                passphrase,
                context,
            } => (data, format, passphrase, context),
        };
        let parse = if context.needs_private_key() {
            key::parse_private
        } else {
            key::parse_public_or_private
        };
        let parsed = {
            let data = data.read(&cx.heap)?;
            check_size_int32(&cx.heap, data.len(), "keyData is too big")?;
            parse(data.as_racy_bytes(), format, passphrase.as_deref())
        };
        parsed.map_err(|error| match error {
            ParseKeyError::NeedsPassphrase => {
                (cx.heap).error_with_code(ErrorCode::MISSING_PASSPHRASE, format_args!("{error}"))
            }
            ParseKeyError::Openssl(error) => cx.crypto_error(&error.queue, error.default_message),
            ParseKeyError::Alloc(error) => error.into(),
        })
    }
}

pub(super) fn load_asymmetric_key<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    context: KeyInputContext,
    name: &str,
) -> Result<'a, OwnedEvpPkey> {
    PreparedAsymmetricKey::from_js(cx, value, context, name)?.into_pkey(cx)
}

fn get_jwk_members<'a, const N: usize>(
    cx: &mut JsScope<'a>,
    jwk: JsLocal<'a, JSObject>,
    names: [&'static str; N],
) -> Result<'a, [JsLocal<'a>; N]> {
    let mut values = [JsLocal::UNDEFINED; N];
    for (value, name) in values.iter_mut().zip(names) {
        *value = jwk.get_named(cx, name)?;
    }
    Ok(values)
}

/// `None` if one of them is not a string.
fn decode_members<'a, const N: usize>(
    heap: &JsHeap<'a>,
    values: [JsLocal<'a>; N],
) -> Result<'a, Option<[SensitiveBytes; N]>> {
    let mut decoded = core::array::from_fn(|_| SensitiveBytes::default());
    for (bytes, value) in decoded.iter_mut().zip(values) {
        let Some(text) = value.as_string() else {
            return Ok(None);
        };
        *bytes = jwk::decode_base64url(text.view(heap)?.to_encoded_slice())?;
    }
    Ok(Some(decoded))
}

/// The outer `None` if it is neither a string nor `undefined`.
fn decode_optional<'a>(
    heap: &JsHeap<'a>,
    value: JsLocal<'a>,
) -> Result<'a, Option<Option<SensitiveBytes>>> {
    if value.is_undefined() {
        return Ok(Some(None));
    }
    Ok(decode_members(heap, [value])?.map(|[bytes]| Some(bytes)))
}

fn import_jwk<'a>(
    cx: &mut JsScope<'a>,
    jwk: JsLocal<'a, JSObject>,
    context: KeyInputContext,
) -> Result<'a, OwnedEvpPkey> {
    type ImportFn = for<'a> fn(&mut JsScope<'a>, JsLocal<'a, JSObject>) -> Result<'a, Option<Key>>;
    const TYPES: [(&str, (ImportFn, &str)); 4] = [
        ("RSA", (import_rsa_jwk, "Invalid JWK RSA key")),
        ("EC", (import_ec_jwk, "Invalid JWK EC key")),
        ("OKP", (import_okp_jwk, "Invalid JWK OKP key")),
        ("AKP", (import_akp_jwk, "Invalid JWK AKP key")),
    ];
    const CODE: ErrorCode = ErrorCode::CRYPTO_INVALID_JWK;
    let kty = jwk.get_named(cx, "kty")?;
    let Some((import, invalid_message)) = lookup_keyword(&cx.heap, kty, &TYPES)? else {
        return Err(match kty.as_string() {
            Some(kty) => {
                cx.heap
                    .error_with_string(CODE, "", kty, " is not a supported JWK key type")
            }
            None => error_with_code(&cx.heap, CODE, "Invalid JWK format"),
        });
    };
    match import(cx, jwk)? {
        Some(Key::Private(key)) => Ok(key),
        Some(Key::Public(key)) if !context.needs_private_key() => Ok(key),
        Some(_) => Err(error_with_code(
            &cx.heap,
            CODE,
            "JWK does not contain private key material",
        )),
        None => Err(error_with_code(&cx.heap, CODE, invalid_message)),
    }
}

/// https://github.com/nodejs/node/blob/v26.12.1/src/crypto/crypto_rsa.cc#L372
fn import_rsa_jwk<'a>(cx: &mut JsScope<'a>, jwk: JsLocal<'a, JSObject>) -> Result<'a, Option<Key>> {
    let [n, e, d, oth] = get_jwk_members(cx, jwk, ["n", "e", "d", "oth"])?;
    let (Some([n, e]), Some(d)) = (
        decode_members(&cx.heap, [n, e])?,
        decode_optional(&cx.heap, d)?,
    ) else {
        return Ok(None);
    };
    // BoringSSL has no multi-prime RSA.
    if !oth.is_undefined() {
        return Ok(None);
    }
    let Some(d) = d else {
        return Ok(jwk::import_rsa(&n, &e, None));
    };
    let crt_members = get_jwk_members(cx, jwk, ["p", "q", "dp", "dq", "qi"])?;
    let Some([p, q, dp, dq, qi]) = decode_members(&cx.heap, crt_members)? else {
        return Ok(None);
    };
    let components = RsaPrivateComponents::<&[u8]> {
        d: &d,
        p: &p,
        q: &q,
        dp: &dp,
        dq: &dq,
        qi: &qi,
    };
    Ok(jwk::import_rsa(&n, &e, Some(components)))
}

/// https://github.com/nodejs/node/blob/v26.12.1/src/crypto/crypto_ec.cc#L550
fn import_ec_jwk<'a>(cx: &mut JsScope<'a>, jwk: JsLocal<'a, JSObject>) -> Result<'a, Option<Key>> {
    let Some(curve) = jwk.get_named(cx, "crv")?.as_string() else {
        return Ok(None);
    };
    let nid = curve_by_name(&cx.heap, curve)?;
    let [x, y, d] = get_jwk_members(cx, jwk, ["x", "y", "d"])?;
    let (Some([x, y]), Some(d)) = (
        decode_members(&cx.heap, [x, y])?,
        decode_optional(&cx.heap, d)?,
    ) else {
        return Ok(None);
    };
    Ok(jwk::import_ec(nid, &x, &y, d.as_deref()))
}

fn import_okp_jwk<'a>(cx: &mut JsScope<'a>, jwk: JsLocal<'a, JSObject>) -> Result<'a, Option<Key>> {
    let [name, public, private] = get_jwk_members(cx, jwk, ["crv", "x", "d"])?;
    match algorithm_by_jwk_name(&cx.heap, name)?.filter(|it| it.is_okp()) {
        Some(algorithm) => import_okp_or_akp_jwk(&cx.heap, algorithm, public, private),
        None => Ok(None),
    }
}

fn import_akp_jwk<'a>(cx: &mut JsScope<'a>, jwk: JsLocal<'a, JSObject>) -> Result<'a, Option<Key>> {
    let [name, public, private] = get_jwk_members(cx, jwk, ["alg", "pub", "priv"])?;
    match algorithm_by_jwk_name(&cx.heap, name)?.filter(|it| it.is_pqc()) {
        Some(algorithm) => import_okp_or_akp_jwk(&cx.heap, algorithm, public, private),
        None => {
            let message = "Unsupported JWK AKP \"alg\"";
            Err(error_with_code(
                &cx.heap,
                ErrorCode::CRYPTO_INVALID_JWK,
                message,
            ))
        }
    }
}

fn algorithm_by_jwk_name<'a>(
    heap: &JsHeap<'a>,
    name: JsLocal<'a>,
) -> Result<'a, Option<AsymmetricAlgorithm>> {
    match name.as_string() {
        Some(name) => name.lookup(heap, AsymmetricAlgorithm::from_jwk_name),
        None => Ok(None),
    }
}

/// https://github.com/nodejs/node/blob/v26.12.1/src/crypto/crypto_keys.cc#L229
fn import_okp_or_akp_jwk<'a>(
    heap: &JsHeap<'a>,
    algorithm: AsymmetricAlgorithm,
    public: JsLocal<'a>,
    private: JsLocal<'a>,
) -> Result<'a, Option<Key>> {
    let (Some([public]), Some(private)) = (
        decode_members(heap, [public])?,
        decode_optional(heap, private)?,
    ) else {
        return Ok(None);
    };
    Ok(jwk::import_okp_or_akp(
        algorithm,
        &public,
        private.as_deref(),
    ))
}

enum RawKeyType {
    Supported(AsymmetricAlgorithm),
    /// `ed448` and `x448`
    UnsupportedOkp,
    UnsupportedPqc,
    RsaPss,
}

impl RawKeyType {
    fn from_name(name: &[u8]) -> Option<Self> {
        if let Some(algorithm) = AsymmetricAlgorithm::from_key_type_name(name) {
            return Some(Self::Supported(algorithm));
        }
        let slh_dsa = (name.strip_prefix(b"slh-dsa-sha2-"))
            .or_else(|| name.strip_prefix(b"slh-dsa-shake-"))
            .and_then(|rest| rest.strip_suffix(b"f").or_else(|| rest.strip_suffix(b"s")));
        match (name, slh_dsa) {
            (b"rsa-pss", _) => Some(Self::RsaPss),
            (b"ed448" | b"x448", _) => Some(Self::UnsupportedOkp),
            (b"ml-kem-512", _) | (_, Some(b"128" | b"192" | b"256")) => Some(Self::UnsupportedPqc),
            _ => None,
        }
    }
}

fn import_raw<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
    data: ByteSource<'a>,
    format: FormatType,
    name: &str,
) -> Result<'a, OwnedEvpPkey> {
    const CODE: ErrorCode = ErrorCode::INVALID_ARG_VALUE;
    let type_name = options.get_named(cx, "asymmetricKeyType")?;
    let type_name = cx.validate_string(type_name, &format_args!("{name}.asymmetricKeyType"))?;
    let curve = if string_equals(&cx.heap, type_name.as_value(), "ec")? {
        let curve = options.get_named(cx, "namedCurve")?;
        Some(cx.validate_string(curve, &format_args!("{name}.namedCurve"))?)
    } else {
        None
    };
    let heap = &cx.heap;
    let mut data = data.read(heap)?;
    check_size_int32(heap, data.len(), "keyData is too big")?;
    let algorithm = match type_name.lookup(heap, RawKeyType::from_name)? {
        Some(RawKeyType::Supported(
            AsymmetricAlgorithm::Rsa | AsymmetricAlgorithm::Dsa | AsymmetricAlgorithm::Dh,
        ))
        | Some(RawKeyType::RsaPss) => return Err(incompatible_key_encoding(heap)),
        Some(RawKeyType::Supported(it)) => Some(it),
        Some(RawKeyType::UnsupportedOkp) => None,
        Some(RawKeyType::UnsupportedPqc) => {
            return Err(error_with_code(heap, CODE, "Unsupported key type"));
        }
        None => {
            let prefix = "Invalid asymmetricKeyType: ";
            return Err(heap.error_with_string(CODE, prefix, type_name, ""));
        }
    };
    let is_public = format == FormatType::RawPublic;
    let has_seed = algorithm.is_some_and(AsymmetricAlgorithm::is_pqc);
    if !is_public && has_seed != (format == FormatType::RawSeed) {
        return Err(incompatible_key_encoding(heap));
    }
    let curve = curve.map(|it| curve_by_name(heap, it)).transpose()?;
    // No raw key is longer.
    let data = data.make_stable_prefix(MLDSA87_PUBLIC_KEY_BYTES)?;
    let _pop = MarkPopErrorOnReturn::new();
    let key = match (curve, algorithm) {
        (Some(nid), _) if is_public => ec::import_raw_public(nid, data),
        (Some(nid), _) => ec::import_raw_private(nid, data),
        (None, Some(it)) if is_public => it.import_raw_public(data),
        (None, Some(it)) => it.import_raw_private(data),
        (None, None) => None,
    };
    key.ok_or_else(|| error_with_code(heap, CODE, "Invalid key data"))
}

pub(super) fn prepare_hkdf_key<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
) -> Result<'a, PreparedSecretKey<'a>> {
    if let Some(object) = value.as_class_ref::<KeyObject>() {
        return PreparedSecretKey::from_key(&cx.heap, object.key().clone());
    }
    match (value.as_string(), value.as_buffer_source()) {
        (Some(text), _) => Ok(PreparedSecretKey::Bytes(ByteSource::from_string(
            text,
            Encoding::Utf8,
        ))),
        (_, Some(buffer)) => Ok(PreparedSecretKey::Bytes(ByteSource::from(buffer))),
        _ => {
            let expected = "of type string or an instance of SecretKeyObject, ArrayBuffer, TypedArray, DataView, or Buffer";
            Err(cx.invalid_arg_type(&"ikm", expected, value))
        }
    }
}
