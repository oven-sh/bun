//! What stands for a key where a function takes one.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_boringssl_sys::{MarkPopErrorOnReturn, PKey, RsaPrivateParts};
use bun_core::{RacyBytes, SensitiveBytes};
use bun_crypto::key::{self, Algorithm, Key, KeyType, ParseError, Stored};
use bun_crypto::{ec, jwk};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::webcore::{CryptoKey, Deprecation, GlobalScope};
use bun_jsc::{BuiltinName, ErrorCode, JSObject};
use bun_ptr::RefPtr;

use super::arguments::{
    Bytes, Input, STRING_OR_BUFFER, Text, as_buffer, check_size, error, error_naming, is_keyword,
    keyword,
};
use super::key_encoding::{self, FormatName, incompatible_with_key_type};
use super::key_object::KeyObject;
use crate::node::Encoding;

const ANY_KEY: &str = "of type string or an instance of ArrayBuffer, Buffer, TypedArray, DataView, KeyObject, or CryptoKey";
const BUFFER: &str = "an instance of ArrayBuffer, Buffer, TypedArray, or DataView";

#[cold]
pub(super) fn wrong_kind<'a>(heap: &JsHeap<'a>, kind: KeyType, expected: &str) -> Error<'a> {
    let kind = kind.name();
    let message = format_args!("Invalid key object type {kind}, expected {expected}.");
    heap.error_with_code(ErrorCode::CRYPTO_INVALID_KEY_OBJECT_TYPE, message)
}

/// Of a `KeyObject` or a `CryptoKey`.
fn existing_key<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Option<Key>> {
    if let Some(object) = value.as_class_ref::<KeyObject>() {
        return Ok(Some(object.key().clone()));
    }
    let Some(object) = value.as_class_ref::<CryptoKey>() else {
        return Ok(None);
    };
    GlobalScope::warn_of(cx, Deprecation::CryptoKeyInNodeCrypto)?;
    Ok(Some(object.key().clone()))
}

pub(super) enum Secret<'a> {
    Existing(RefPtr<key::Secret>),
    Given(Input<'a>),
}

impl<'a> Secret<'a> {
    pub(super) fn of_key(heap: &JsHeap<'a>, key: Key) -> Result<'a, Self> {
        match key {
            Key::Secret(secret) => Ok(Self::Existing(secret)),
            key => Err(wrong_kind(heap, key.key_type(), "secret")),
        }
    }

    #[inline]
    pub(super) fn new(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, Self> {
        match Input::of(&cx.heap, value, encoding)? {
            Some(input) => Ok(Self::Given(input)),
            None => Self::existing(cx, value),
        }
    }

    fn existing(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Self> {
        match existing_key(cx, value)? {
            Some(key) => Self::of_key(&cx.heap, key),
            None => Err(cx.invalid_arg_type(&"key", ANY_KEY, value)),
        }
    }

    pub(super) fn read<'h>(&'h self, heap: &'h JsHeap<'a>) -> Result<'a, Bytes<'h, 'a>> {
        let bytes = match self {
            Self::Existing(secret) => Bytes::Borrowed(secret),
            Self::Given(input) => input.read(heap)?,
        };
        check_size(heap, bytes.len(), "key")?;
        Ok(bytes)
    }

    /// [`Input::with`]
    #[inline]
    pub(super) fn with<R>(
        &self,
        heap: &JsHeap<'a>,
        take: impl FnOnce(RacyBytes<'_>) -> Result<'a, R>,
    ) -> Result<'a, R> {
        let take = |key: RacyBytes<'_>| {
            check_size(heap, key.len(), "key")?;
            take(key)
        };
        match self {
            Self::Existing(secret) => take(secret[..].into()),
            Self::Given(input) => input.with(heap, take)?,
        }
    }

    pub(super) fn into_shared(self, heap: &JsHeap<'a>) -> Result<'a, RefPtr<key::Secret>> {
        match self {
            Self::Existing(secret) => Ok(secret),
            Self::Given(input) => Ok(key::Secret::new(input.copy(heap, "key")?)),
        }
    }
}

pub(super) fn new_secret<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    encoding: JsLocal<'a>,
) -> Result<'a, Key> {
    match Input::of(&cx.heap, value, encoding)? {
        Some(input) => Ok(Key::secret(input.copy(&cx.heap, "key")?)),
        None => Err(cx.invalid_arg_type(&"key", BUFFER, value)),
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Purpose {
    ConsumePublic,
    ConsumePrivate,
    CreatePublic,
    CreatePrivate,
}

impl Purpose {
    fn needs_private_key(self) -> bool {
        matches!(self, Self::ConsumePrivate | Self::CreatePrivate)
    }

    fn expected(self) -> &'static str {
        match self {
            Self::CreatePrivate => STRING_OR_BUFFER,
            _ => ANY_KEY,
        }
    }

    fn existing_key<'a>(
        self,
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
    ) -> Result<'a, Option<PKey>> {
        match (existing_key(cx, value)?, self) {
            (None, _) => Ok(None),
            (Some(_), Self::CreatePrivate) => {
                Err(cx.invalid_arg_type(&"key", STRING_OR_BUFFER, value))
            }
            (Some(Key::Private(key)), _) | (Some(Key::Public(key)), Self::ConsumePublic) => {
                Ok(Some(key))
            }
            (Some(key), Self::ConsumePublic) => {
                Err(wrong_kind(&cx.heap, key.key_type(), "private or public"))
            }
            (Some(key), _) => Err(wrong_kind(&cx.heap, key.key_type(), "private")),
        }
    }
}

pub(super) enum Asymmetric<'a> {
    Loaded(PKey),
    Stored {
        data: Input<'a>,
        stored: Stored,
        passphrase: Option<SensitiveBytes>,
        is_private: bool,
    },
}

impl<'a> Asymmetric<'a> {
    /// `prepareAsymmetricKey()`
    pub(super) fn new(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        purpose: Purpose,
        name: &str,
    ) -> Result<'a, Self> {
        let is_private = purpose.needs_private_key();
        if let Some(key) = purpose.existing_key(cx, value)? {
            return Ok(Self::Loaded(key));
        }
        if let Some(data) = Input::of(&cx.heap, value, JsLocal::UNDEFINED)? {
            return Ok(Self::Stored {
                data,
                stored: Stored::Pem,
                passphrase: None,
                is_private,
            });
        }
        let options = value.downcast::<JSObject>();
        let Some(options) = options.filter(|_| value.as_callable().is_none()) else {
            return Err(cx.invalid_arg_type(&name, purpose.expected(), value));
        };
        let data = options.get_named(cx, "key")?;
        let encoding = options.get(cx, BuiltinName::encoding)?;
        let format = options.get_named(cx, "format")?;
        if let Some(key) = purpose.existing_key(cx, data)? {
            return Ok(Self::Loaded(key));
        }
        let name_of_data = format_args!("{name}.key");
        match FormatName::of(&cx.heap, format)? {
            Some(FormatName::Jwk) => {
                let jwk = cx.validate_object(data, &name_of_data)?;
                import_jwk(cx, jwk, is_private).map(Self::Loaded)
            }
            Some(FormatName::RawPublic) if is_private => {
                Err(cx.invalid_arg_value(&format_args!("{name}.format"), format))
            }
            Some(raw @ (FormatName::RawPublic | FormatName::RawPrivate | FormatName::RawSeed)) => {
                let Some(data) = as_buffer(data) else {
                    return Err(cx.invalid_arg_type(&name_of_data, BUFFER, data));
                };
                import_raw(cx, options, Input::from(data), raw, name).map(Self::Loaded)
            }
            Some(FormatName::Pem | FormatName::Der) | None => {
                let Some(data) = Input::of(&cx.heap, data, encoding)? else {
                    return Err(cx.invalid_arg_type(&name_of_data, purpose.expected(), data));
                };
                let kind = is_private.then_some(KeyType::Private);
                let (stored, passphrase) = key_encoding::for_reading(cx, value, kind, name)?;
                Ok(Self::Stored {
                    data,
                    stored,
                    passphrase,
                    is_private,
                })
            }
        }
    }

    pub(super) fn load(self, cx: &mut JsScope<'a>) -> Result<'a, PKey> {
        let (data, stored, passphrase, is_private) = match self {
            Self::Loaded(key) => return Ok(key),
            Self::Stored {
                data,
                stored,
                passphrase,
                is_private,
            } => (data, stored, passphrase, is_private),
        };
        let parse = match is_private {
            true => key::parse_private,
            false => key::parse_public_or_private,
        };
        let parsed = {
            let data = data.read(&cx.heap)?;
            check_size(&cx.heap, data.len(), "keyData")?;
            parse(data.racy(), stored, passphrase.as_deref())
        };
        parsed.map_err(|failure| match failure {
            ParseError::NeedsPassphrase => {
                let message = "Passphrase required for encrypted key";
                error(&cx.heap, ErrorCode::MISSING_PASSPHRASE, message)
            }
            ParseError::Failed(errors, fallback) => cx.crypto_error(&errors, fallback),
            ParseError::OutOfMemory => AllocError.into(),
        })
    }
}

pub(super) fn load<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    purpose: Purpose,
    name: &str,
) -> Result<'a, PKey> {
    Asymmetric::new(cx, value, purpose, name)?.load(cx)
}

pub(super) fn curve_named<'a>(heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, i32> {
    name.look_up(heap, ec::nid_by_name)?
        .ok_or_else(|| invalid_curve(heap))
}

#[cold]
pub(super) fn invalid_curve<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    error(
        heap,
        ErrorCode::CRYPTO_INVALID_CURVE,
        "Invalid EC curve name",
    )
}

fn members<'a, const N: usize>(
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

/// `None` if one of them is no string.
fn decode<'a, const N: usize>(
    heap: &JsHeap<'a>,
    values: [JsLocal<'a>; N],
) -> Result<'a, Option<[SensitiveBytes; N]>> {
    let mut decoded = core::array::from_fn(|_| SensitiveBytes::default());
    for (bytes, value) in decoded.iter_mut().zip(values) {
        let Some(text) = value.as_string() else {
            return Ok(None);
        };
        *bytes = jwk::decode(text.view(heap)?.to_encoded_slice())?;
    }
    Ok(Some(decoded))
}

/// The outer `None` is for what is neither a string nor `undefined`.
fn decode_optional<'a>(
    heap: &JsHeap<'a>,
    value: JsLocal<'a>,
) -> Result<'a, Option<Option<SensitiveBytes>>> {
    match value.is_undefined() {
        true => Ok(Some(None)),
        false => Ok(decode(heap, [value])?.map(|[bytes]| Some(bytes))),
    }
}

fn import_jwk<'a>(
    cx: &mut JsScope<'a>,
    jwk: JsLocal<'a, JSObject>,
    must_be_private: bool,
) -> Result<'a, PKey> {
    type Import = for<'a> fn(&mut JsScope<'a>, JsLocal<'a, JSObject>) -> Result<'a, Imported>;
    const TYPES: [(&str, (Import, &str)); 4] = [
        ("RSA", (import_rsa_jwk, "Invalid JWK RSA key")),
        ("EC", (import_ec_jwk, "Invalid JWK EC key")),
        ("OKP", (import_okp_jwk, "Invalid JWK OKP key")),
        ("AKP", (import_akp_jwk, "Invalid JWK AKP key")),
    ];
    const CODE: ErrorCode = ErrorCode::CRYPTO_INVALID_JWK;
    let kty = jwk.get_named(cx, "kty")?;
    let Some((import, invalid)) = keyword(&cx.heap, kty, &TYPES)? else {
        return Err(match kty.as_string() {
            Some(kty) => error_naming(&cx.heap, CODE, "", kty, " is not a supported JWK key type"),
            None => error(&cx.heap, CODE, "Invalid JWK format"),
        });
    };
    match import(cx, jwk)? {
        Some(Key::Private(key)) => Ok(key),
        Some(Key::Public(key)) if !must_be_private => Ok(key),
        Some(_) => Err(error(
            &cx.heap,
            CODE,
            "JWK does not contain private key material",
        )),
        None => Err(error(&cx.heap, CODE, invalid)),
    }
}

type Imported = Option<Key>;

fn imported(key: Option<PKey>, is_private: bool) -> Imported {
    key.map(if is_private {
        Key::Private
    } else {
        Key::Public
    })
}

fn import_rsa_jwk<'a>(cx: &mut JsScope<'a>, jwk: JsLocal<'a, JSObject>) -> Result<'a, Imported> {
    let [n, e, d, oth] = members(cx, jwk, ["n", "e", "d", "oth"])?;
    let (Some([n, e]), Some(d)) = (decode(&cx.heap, [n, e])?, decode_optional(&cx.heap, d)?) else {
        return Ok(None);
    };
    // BoringSSL has no keys of more than two primes.
    if !oth.is_undefined() {
        return Ok(None);
    }
    let Some(d) = d else {
        return Ok(jwk::import_rsa(&n, &e, None).map(Key::Public));
    };
    let rest = members(cx, jwk, ["p", "q", "dp", "dq", "qi"])?;
    let Some([p, q, dp, dq, qi]) = decode(&cx.heap, rest)? else {
        return Ok(None);
    };
    let parts = RsaPrivateParts::<&[u8]> {
        d: &d,
        p: &p,
        q: &q,
        dp: &dp,
        dq: &dq,
        qi: &qi,
    };
    Ok(jwk::import_rsa(&n, &e, Some(parts)).map(Key::Private))
}

fn import_ec_jwk<'a>(cx: &mut JsScope<'a>, jwk: JsLocal<'a, JSObject>) -> Result<'a, Imported> {
    let Some(curve) = jwk.get_named(cx, "crv")?.as_string() else {
        return Ok(None);
    };
    let nid = curve_named(&cx.heap, curve)?;
    let [x, y, d] = members(cx, jwk, ["x", "y", "d"])?;
    let (Some([x, y]), Some(d)) = (decode(&cx.heap, [x, y])?, decode_optional(&cx.heap, d)?) else {
        return Ok(None);
    };
    Ok(imported(
        jwk::import_ec(nid, &x, &y, d.as_deref()),
        d.is_some(),
    ))
}

fn import_okp_jwk<'a>(cx: &mut JsScope<'a>, jwk: JsLocal<'a, JSObject>) -> Result<'a, Imported> {
    let [name, public, private] = members(cx, jwk, ["crv", "x", "d"])?;
    match algorithm_of_jwk(&cx.heap, name)?.filter(|it| it.is_octet_key_pair()) {
        Some(algorithm) => import_raw_jwk(&cx.heap, algorithm, public, private),
        None => Ok(None),
    }
}

fn import_akp_jwk<'a>(cx: &mut JsScope<'a>, jwk: JsLocal<'a, JSObject>) -> Result<'a, Imported> {
    let [name, public, private] = members(cx, jwk, ["alg", "pub", "priv"])?;
    match algorithm_of_jwk(&cx.heap, name)?.filter(|it| it.is_post_quantum()) {
        Some(algorithm) => import_raw_jwk(&cx.heap, algorithm, public, private),
        None => {
            let message = "Unsupported JWK AKP \"alg\"";
            Err(error(&cx.heap, ErrorCode::CRYPTO_INVALID_JWK, message))
        }
    }
}

fn algorithm_of_jwk<'a>(heap: &JsHeap<'a>, name: JsLocal<'a>) -> Result<'a, Option<Algorithm>> {
    match name.as_string() {
        Some(name) => name.look_up(heap, Algorithm::from_jwk_name),
        None => Ok(None),
    }
}

fn import_raw_jwk<'a>(
    heap: &JsHeap<'a>,
    algorithm: Algorithm,
    public: JsLocal<'a>,
    private: JsLocal<'a>,
) -> Result<'a, Imported> {
    let (Some([public]), Some(private)) =
        (decode(heap, [public])?, decode_optional(heap, private)?)
    else {
        return Ok(None);
    };
    let key = jwk::import_raw(algorithm, &public, private.as_deref());
    Ok(imported(key, private.is_some()))
}

enum KnownType {
    Available(Algorithm),
    /// `ed448` and `x448`
    OtherOctetKeyPair,
    OtherPostQuantum,
    RsaPss,
}

impl KnownType {
    fn named(name: &[u8]) -> Option<Self> {
        if let Some(algorithm) = Algorithm::from_type_name(name) {
            return Some(Self::Available(algorithm));
        }
        let slh_dsa = (name.strip_prefix(b"slh-dsa-sha2-"))
            .or_else(|| name.strip_prefix(b"slh-dsa-shake-"))
            .and_then(|rest| rest.strip_suffix(b"f").or_else(|| rest.strip_suffix(b"s")));
        match (name, slh_dsa) {
            (b"rsa-pss", _) => Some(Self::RsaPss),
            (b"ed448" | b"x448", _) => Some(Self::OtherOctetKeyPair),
            (b"ml-kem-512", _) | (_, Some(b"128" | b"192" | b"256")) => {
                Some(Self::OtherPostQuantum)
            }
            _ => None,
        }
    }
}

fn import_raw<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
    data: Input<'a>,
    format: FormatName,
    name: &str,
) -> Result<'a, PKey> {
    const CODE: ErrorCode = ErrorCode::INVALID_ARG_VALUE;
    /// The public key of ML-DSA-87.
    const LONGEST: usize = 2592;
    let type_name = options.get_named(cx, "asymmetricKeyType")?;
    let type_name = cx.validate_string(type_name, &format_args!("{name}.asymmetricKeyType"))?;
    let curve = match is_keyword(&cx.heap, type_name.as_value(), "ec")? {
        true => {
            let curve = options.get_named(cx, "namedCurve")?;
            Some(cx.validate_string(curve, &format_args!("{name}.namedCurve"))?)
        }
        false => None,
    };
    let heap = &cx.heap;
    let mut data = data.read(heap)?;
    check_size(heap, data.len(), "keyData")?;
    let (algorithm, has_seed) = match type_name.look_up(heap, KnownType::named)? {
        Some(KnownType::Available(Algorithm::Rsa | Algorithm::Dsa | Algorithm::Dh))
        | Some(KnownType::RsaPss) => return Err(incompatible_with_key_type(heap)),
        Some(KnownType::Available(it)) => (Some(it), it.is_post_quantum()),
        Some(KnownType::OtherOctetKeyPair) => (None, false),
        Some(KnownType::OtherPostQuantum) => return Err(error(heap, CODE, "Unsupported key type")),
        None => {
            let before = "Invalid asymmetricKeyType: ";
            return Err(error_naming(heap, CODE, before, type_name, ""));
        }
    };
    let is_public = format == FormatName::RawPublic;
    if !is_public && has_seed != (format == FormatName::RawSeed) {
        return Err(incompatible_with_key_type(heap));
    }
    let curve = curve.map(|it| curve_named(heap, it)).transpose()?;
    let (data, _pop) = (data.stable_within(LONGEST)?, MarkPopErrorOnReturn::enter());
    let key = match (curve, algorithm) {
        (Some(nid), _) if is_public => ec::public_key(nid, data).and_then(PKey::from_ec_key),
        (Some(nid), _) => key::ec_from_raw_private(nid, data),
        (None, Some(it)) if is_public => PKey::from_raw_public_key(it.id(), data),
        (None, Some(it)) => it.private_key_from(data),
        (None, None) => None,
    };
    key.ok_or_else(|| error(heap, CODE, "Invalid key data"))
}

/// The key of `hkdf()`.
pub(super) fn input_keying_material<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
) -> Result<'a, Secret<'a>> {
    if let Some(object) = value.as_class_ref::<KeyObject>() {
        return Secret::of_key(&cx.heap, object.key().clone());
    }
    match (value.as_string(), as_buffer(value)) {
        (Some(text), _) => Ok(Secret::Given(Input::text(text, Encoding::Utf8))),
        (_, Some(buffer)) => Ok(Secret::Given(Input::from(buffer))),
        _ => {
            let expected = "of type string or an instance of SecretKeyObject, ArrayBuffer, TypedArray, DataView, or Buffer";
            Err(cx.invalid_arg_type(&"ikm", expected, value))
        }
    }
}
