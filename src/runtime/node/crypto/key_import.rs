//! Keys whose format is `jwk`, `raw-public`, `raw-private` or `raw-seed`.

#![forbid(unsafe_code)]

use bun_base64::Alphabet;
use bun_boringssl_sys::{MarkPopErrorOnReturn, OwnedEvpPkey, RsaPrivateComponents};
use bun_core::SensitiveBytes;
use bun_crypto::key::{AsymmetricKeyType, KeyObjectData};
use bun_crypto::{base64, ec, jwk};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{ErrorCode, JSObject};

use super::byte_source::StringOrBufferSource;
use super::key_encoding::{KeyFormatName, encoding_incompatible_with_key_type};
use super::key_input::{KEY_DATA_TOO_BIG, KeyInputContext};
use super::util::{Text, check_size_int32, curve_nid_by_name, find_one_of};

#[cold]
fn invalid_jwk<'a>(heap: &JsHeap<'a>, message: &str) -> Error<'a> {
    heap.error_with_code(ErrorCode::CRYPTO_INVALID_JWK, format_args!("{message}"))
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

fn decode_jwk_members<'a, const N: usize>(
    heap: &JsHeap<'a>,
    values: [JsLocal<'a>; N],
    invalid_message: &str,
) -> Result<'a, [SensitiveBytes; N]> {
    let mut decoded = core::array::from_fn(|_| SensitiveBytes::default());
    for (bytes, value) in decoded.iter_mut().zip(values) {
        let text = (value.as_string()).ok_or_else(|| invalid_jwk(heap, invalid_message))?;
        *bytes = base64::decode_lenient(text.view(heap)?.to_encoded_slice(), Alphabet::UrlSafe)?;
    }
    Ok(decoded)
}

fn decode_optional_jwk_member<'a>(
    heap: &JsHeap<'a>,
    value: JsLocal<'a>,
    invalid_message: &str,
) -> Result<'a, Option<SensitiveBytes>> {
    if value.is_undefined() {
        return Ok(None);
    }
    decode_jwk_members(heap, [value], invalid_message).map(|[bytes]| Some(bytes))
}

pub(super) fn import_jwk<'a>(
    cx: &mut JsScope<'a>,
    jwk: JsLocal<'a, JSObject>,
    context: KeyInputContext,
) -> Result<'a, OwnedEvpPkey> {
    type ImportFn =
        for<'a> fn(&mut JsScope<'a>, JsLocal<'a, JSObject>) -> Result<'a, KeyObjectData>;
    const IMPORTERS: [(&str, ImportFn); 4] = [
        ("RSA", import_rsa_jwk),
        ("EC", import_ec_jwk),
        ("OKP", import_okp_jwk),
        ("AKP", import_akp_jwk),
    ];
    let kty = jwk.get_named(cx, "kty")?;
    let Some(import) = find_one_of(&cx.heap, kty, &IMPORTERS)? else {
        return Err(match kty.as_string() {
            Some(kty) => cx.heap.error_with_code_around(
                ErrorCode::CRYPTO_INVALID_JWK,
                "",
                kty,
                " is not a supported JWK key type",
            ),
            None => invalid_jwk(&cx.heap, "Invalid JWK format"),
        });
    };
    match import(cx, jwk)? {
        KeyObjectData::Private(key) => Ok(key),
        KeyObjectData::Public(key) if !context.is_private_key_input() => Ok(key),
        _ => Err(invalid_jwk(
            &cx.heap,
            "JWK does not contain private key material",
        )),
    }
}

/// https://github.com/nodejs/node/blob/v26.12.1/src/crypto/crypto_rsa.cc#L372
fn import_rsa_jwk<'a>(
    cx: &mut JsScope<'a>,
    jwk: JsLocal<'a, JSObject>,
) -> Result<'a, KeyObjectData> {
    const INVALID_KEY: &str = "Invalid JWK RSA key";
    let [n, e, d, oth] = get_jwk_members(cx, jwk, ["n", "e", "d", "oth"])?;
    let [n, e] = decode_jwk_members(&cx.heap, [n, e], INVALID_KEY)?;
    let d = decode_optional_jwk_member(&cx.heap, d, INVALID_KEY)?;
    // BoringSSL has no multi-prime RSA.
    if !oth.is_undefined() {
        return Err(invalid_jwk(&cx.heap, INVALID_KEY));
    }
    let Some(d) = d else {
        return jwk::import_rsa(&n, &e, None).ok_or_else(|| invalid_jwk(&cx.heap, INVALID_KEY));
    };
    let crt_members = get_jwk_members(cx, jwk, ["p", "q", "dp", "dq", "qi"])?;
    let [p, q, dp, dq, qi] = decode_jwk_members(&cx.heap, crt_members, INVALID_KEY)?;
    let components = RsaPrivateComponents::<&[u8]> {
        d: &d,
        p: &p,
        q: &q,
        dp: &dp,
        dq: &dq,
        qi: &qi,
    };
    jwk::import_rsa(&n, &e, Some(components)).ok_or_else(|| invalid_jwk(&cx.heap, INVALID_KEY))
}

/// https://github.com/nodejs/node/blob/v26.12.1/src/crypto/crypto_ec.cc#L550
fn import_ec_jwk<'a>(
    cx: &mut JsScope<'a>,
    jwk: JsLocal<'a, JSObject>,
) -> Result<'a, KeyObjectData> {
    const INVALID_KEY: &str = "Invalid JWK EC key";
    let Some(curve) = jwk.get_named(cx, "crv")?.as_string() else {
        return Err(invalid_jwk(&cx.heap, INVALID_KEY));
    };
    let nid = curve_nid_by_name(&cx.heap, curve)?;
    let [x, y, d] = get_jwk_members(cx, jwk, ["x", "y", "d"])?;
    let [x, y] = decode_jwk_members(&cx.heap, [x, y], INVALID_KEY)?;
    let d = decode_optional_jwk_member(&cx.heap, d, INVALID_KEY)?;
    jwk::import_ec(nid, &x, &y, d.as_deref()).ok_or_else(|| invalid_jwk(&cx.heap, INVALID_KEY))
}

fn import_okp_jwk<'a>(
    cx: &mut JsScope<'a>,
    jwk: JsLocal<'a, JSObject>,
) -> Result<'a, KeyObjectData> {
    const INVALID_KEY: &str = "Invalid JWK OKP key";
    let [crv, x, d] = get_jwk_members(cx, jwk, ["crv", "x", "d"])?;
    match key_type_by_crv_or_alg(&cx.heap, crv)?.filter(|it| it.is_okp()) {
        Some(key_type) => import_okp_or_akp_jwk(&cx.heap, key_type, x, d, INVALID_KEY),
        None => Err(invalid_jwk(&cx.heap, INVALID_KEY)),
    }
}

fn import_akp_jwk<'a>(
    cx: &mut JsScope<'a>,
    jwk: JsLocal<'a, JSObject>,
) -> Result<'a, KeyObjectData> {
    const INVALID_KEY: &str = "Invalid JWK AKP key";
    let [alg, public, private] = get_jwk_members(cx, jwk, ["alg", "pub", "priv"])?;
    match key_type_by_crv_or_alg(&cx.heap, alg)?.filter(|it| it.is_pqc()) {
        Some(key_type) => import_okp_or_akp_jwk(&cx.heap, key_type, public, private, INVALID_KEY),
        None => Err(invalid_jwk(&cx.heap, "Unsupported JWK AKP \"alg\"")),
    }
}

fn key_type_by_crv_or_alg<'a>(
    heap: &JsHeap<'a>,
    crv_or_alg: JsLocal<'a>,
) -> Result<'a, Option<AsymmetricKeyType>> {
    match crv_or_alg.as_string() {
        Some(name) => name.with_first_characters(heap, AsymmetricKeyType::from_jwk_crv_or_alg),
        None => Ok(None),
    }
}

/// https://github.com/nodejs/node/blob/v26.12.1/src/crypto/crypto_keys.cc#L229
fn import_okp_or_akp_jwk<'a>(
    heap: &JsHeap<'a>,
    key_type: AsymmetricKeyType,
    public: JsLocal<'a>,
    private: JsLocal<'a>,
    invalid_message: &str,
) -> Result<'a, KeyObjectData> {
    let [public] = decode_jwk_members(heap, [public], invalid_message)?;
    let private = decode_optional_jwk_member(heap, private, invalid_message)?;
    jwk::import_okp_or_akp(key_type, &public, private.as_deref())
        .ok_or_else(|| invalid_jwk(heap, invalid_message))
}

enum RawImportSupport {
    Supported(AsymmetricKeyType),
    /// `ed448` and `x448`
    UnavailableOkp,
    UnavailablePqc,
    NoRawFormat,
}

impl RawImportSupport {
    fn from_name(name: &[u8]) -> Option<Self> {
        match AsymmetricKeyType::from_name(name) {
            Some(AsymmetricKeyType::Rsa | AsymmetricKeyType::Dsa | AsymmetricKeyType::Dh) => {
                return Some(Self::NoRawFormat);
            }
            Some(key_type) => return Some(Self::Supported(key_type)),
            None => {}
        }
        let slh_dsa_bits = (name.strip_prefix(b"slh-dsa-sha2-"))
            .or_else(|| name.strip_prefix(b"slh-dsa-shake-"))
            .and_then(|rest| rest.strip_suffix(b"f").or_else(|| rest.strip_suffix(b"s")));
        match (name, slh_dsa_bits) {
            (b"rsa-pss", _) => Some(Self::NoRawFormat),
            (b"ed448" | b"x448", _) => Some(Self::UnavailableOkp),
            (b"ml-kem-512", _) | (_, Some(b"128" | b"192" | b"256")) => Some(Self::UnavailablePqc),
            _ => None,
        }
    }
}

/// `None` for a type that Node takes in this format, and BoringSSL lacks.
fn validate_raw_key_import_format<'a>(
    heap: &JsHeap<'a>,
    type_name: Text<'a>,
    format: KeyFormatName,
) -> Result<'a, Option<AsymmetricKeyType>> {
    let key_type = match type_name.with_first_characters(heap, RawImportSupport::from_name)? {
        Some(RawImportSupport::Supported(key_type)) => Some(key_type),
        Some(RawImportSupport::UnavailableOkp) => None,
        Some(RawImportSupport::UnavailablePqc) => {
            let message = format_args!("Unsupported key type");
            return Err(heap.error_with_code(ErrorCode::INVALID_ARG_VALUE, message));
        }
        Some(RawImportSupport::NoRawFormat) => {
            return Err(encoding_incompatible_with_key_type(heap));
        }
        None => {
            return Err(heap.error_with_code_around(
                ErrorCode::INVALID_ARG_VALUE,
                "Invalid asymmetricKeyType: ",
                type_name,
                "",
            ));
        }
    };
    let private_format = if key_type.is_some_and(AsymmetricKeyType::is_pqc) {
        KeyFormatName::RawSeed
    } else {
        KeyFormatName::RawPrivate
    };
    if format != KeyFormatName::RawPublic && format != private_format {
        return Err(encoding_incompatible_with_key_type(heap));
    }
    Ok(key_type)
}

pub(super) fn import_raw<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
    data: StringOrBufferSource<'a>,
    format: KeyFormatName,
    name: &str,
) -> Result<'a, OwnedEvpPkey> {
    let type_name = options.get_named(cx, "asymmetricKeyType")?;
    let type_name = cx.validate_string(type_name, &format_args!("{name}.asymmetricKeyType"))?;
    let curve = if type_name.view(&cx.heap)?.eq_ascii(b"ec") {
        let curve = options.get_named(cx, "namedCurve")?;
        Some(cx.validate_string(curve, &format_args!("{name}.namedCurve"))?)
    } else {
        None
    };
    let heap = &cx.heap;
    let data = data.to_byte_source(heap)?;
    check_size_int32(heap, data.len(), KEY_DATA_TOO_BIG)?;
    let key_type = validate_raw_key_import_format(heap, type_name, format)?;
    let nid = curve.map(|it| curve_nid_by_name(heap, it)).transpose()?;
    let is_public = format == KeyFormatName::RawPublic;
    let data = data.as_slice();
    let _pop = MarkPopErrorOnReturn::new();
    let key = match (nid, key_type) {
        (Some(nid), _) if is_public => ec::import_raw_public(nid, data),
        (Some(nid), _) => ec::import_raw_private(nid, data),
        (None, Some(it)) if is_public => it.import_raw_public(data),
        (None, Some(it)) => it.import_raw_private_or_seed(data),
        (None, None) => None,
    };
    let message = format_args!("Invalid key data");
    key.ok_or_else(|| heap.error_with_code(ErrorCode::INVALID_ARG_VALUE, message))
}
