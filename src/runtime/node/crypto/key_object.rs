//! `KeyObject` and its subclasses.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_base64::Alphabet;
use bun_boringssl::pkey::{Bignum, Raw};
use bun_boringssl_sys::{
    DerOrPem, KeyEncryption, MarkPopErrorOnReturn, PointConversionForm, Secret,
};
use bun_core::EncodedSlice;
use bun_crypto::ec;
use bun_crypto::key::{self, AsymmetricKeyType, ExportRawError, KeyObjectData, KeyType};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, JsWrapper, Result};
use bun_jsc::webcore::{CryptoDeprecation, CryptoKey, GlobalScope};
use bun_jsc::{BuiltinName, ErrorCode, JSObject, WrapperGuard};
use bun_simdutf_sys::simdutf::base64;

use super::byte_source::StringOrBufferSource;
use super::key_encoding::{
    KeyEncoding, KeyFormatName, RAW_PUBLIC_POINT_FORMS, encoding_incompatible_with_key_type,
    parse_private_key_encoding, parse_public_key_encoding,
};
use super::key_input::{self, KEY_TOO_BIG, KeyInputContext};
use super::util::{
    EXPECTED_BUFFER_SOURCE, bignum_to_big_int, find_one_of, get_named_or_undefined, not_one_of,
    operation_failed,
};
use crate::generated_bindgen::key_object::{
    AkpJwk, AsymmetricKeyTypeName, DsaKeyDetails, EcJwk, EcKeyDetails, JwkKeyType, KeyObjectType,
    OctJwk, OkpJwk, RsaKeyDetails, RsaPrivateJwk, RsaPublicJwk, js_PrivateKeyObject,
    js_PublicKeyObject, js_SecretKeyObject,
};

pub(crate) struct KeyObject {
    data: KeyObjectData,
    /// Cached, so that the GC does not have to load the key.
    estimated_size: usize,
}

type Object<'a> = JsWrapper<'a, KeyObject>;

#[cold]
fn invalid_this<'a>(heap: &JsHeap<'a>, class: &str) -> Error<'a> {
    let message = format_args!("Value of \"this\" must be of type {class}");
    heap.error_with_code(ErrorCode::INVALID_THIS, message)
}

#[inline]
fn validate_this<'a>(
    heap: &JsHeap<'a>,
    this: JsLocal<'a>,
) -> Result<'a, WrapperGuard<'a, KeyObject>> {
    (this.as_class_ref()).ok_or_else(|| invalid_this(heap, "KeyObject"))
}

impl From<KeyType> for KeyObjectType {
    fn from(key_type: KeyType) -> Self {
        match key_type {
            KeyType::Public => Self::Public,
            KeyType::Private => Self::Private,
            KeyType::Secret => Self::Secret,
        }
    }
}

impl From<AsymmetricKeyType> for AsymmetricKeyTypeName {
    fn from(key_type: AsymmetricKeyType) -> Self {
        match key_type {
            AsymmetricKeyType::Rsa => Self::Rsa,
            AsymmetricKeyType::Dsa => Self::Dsa,
            AsymmetricKeyType::Dh => Self::Dh,
            AsymmetricKeyType::Ec => Self::Ec,
            AsymmetricKeyType::Ed25519 => Self::Ed25519,
            AsymmetricKeyType::X25519 => Self::X25519,
            AsymmetricKeyType::MlDsa44 => Self::MlDsa44,
            AsymmetricKeyType::MlDsa65 => Self::MlDsa65,
            AsymmetricKeyType::MlDsa87 => Self::MlDsa87,
            AsymmetricKeyType::MlKem768 => Self::MlKem768,
            AsymmetricKeyType::MlKem1024 => Self::MlKem1024,
        }
    }
}

impl KeyObject {
    pub(crate) fn create<'a>(heap: &JsHeap<'a>, data: KeyObjectData) -> Object<'a> {
        let create = match data.key_type() {
            KeyType::Public => js_PublicKeyObject::create,
            KeyType::Private => js_PrivateKeyObject::create,
            KeyType::Secret => js_SecretKeyObject::create,
        };
        let this = Self {
            estimated_size: data.estimated_size(),
            data,
        };
        create(heap.default_realm(), this)
    }

    pub(crate) fn data(&self) -> &KeyObjectData {
        &self.data
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.estimated_size
    }

    pub(crate) fn equals(&self, other: JsLocal<'_>) -> bool {
        (other.as_class_ref::<Self>()).is_some_and(|other| self.data == other.data)
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        r#type: JsLocal<'a>,
        handle: JsLocal<'a>,
    ) -> Result<'a, Self> {
        let key_types = [KeyType::Secret, KeyType::Public, KeyType::Private];
        match find_one_of(&cx.heap, r#type, &key_types.map(|it| (it.name(), it)))? {
            Some(_) => Self::constructor_with_handle(cx, handle),
            None => Err(cx.invalid_arg_value(&"type", r#type)),
        }
    }

    /// User code cannot get a `KeyObjectHandle`, so every constructor throws.
    pub(crate) fn constructor_with_handle<'a>(
        cx: &mut JsScope<'a>,
        handle: JsLocal<'a>,
    ) -> Result<'a, Self> {
        Err(cx.invalid_arg_type(&"handle", "of type object", handle))
    }

    pub(crate) fn from<'a>(
        cx: &mut JsScope<'a>,
        key: JsWrapper<'a, CryptoKey>,
    ) -> Result<'a, Object<'a>> {
        let key = key.payload_guard();
        if !key.get_extractable() {
            GlobalScope::emit_crypto_deprecation_warning(
                cx,
                CryptoDeprecation::KeyObjectFromNonExtractableKey,
            )?;
        }
        Ok(Self::create(&cx.heap, key.to_key_object_data()?))
    }

    pub(crate) fn do_equals<'a>(
        this: JsLocal<'a>,
        heap: &JsHeap<'a>,
        other_key_object: &Self,
    ) -> Result<'a, bool> {
        Ok(validate_this(heap, this)?.data == other_key_object.data)
    }

    pub(crate) fn get_type(&self) -> KeyObjectType {
        self.data.key_type().into()
    }

    pub(crate) fn to_crypto_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        algorithm: JsLocal<'a>,
        extractable: JsLocal<'a>,
        key_usages: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        CryptoKey::from_key_object(cx, &self.data, algorithm, extractable, key_usages)
    }

    pub(crate) fn get_symmetric_key_size<'a>(
        this: JsLocal<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, u32> {
        match validate_this(heap, this)?.data() {
            KeyObjectData::Secret(secret) => Ok(secret.len() as u32),
            _ => Err(invalid_this(heap, "SecretKeyObject")),
        }
    }

    pub(crate) fn get_asymmetric_key_type<'a>(
        this: JsLocal<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Option<AsymmetricKeyTypeName>> {
        match validate_this(heap, this)?.data.as_asymmetric() {
            Some(key) => Ok(AsymmetricKeyType::from_pkey(key).map(Into::into)),
            None => Err(invalid_this(heap, "AsymmetricKeyObject")),
        }
    }

    pub(crate) fn get_asymmetric_key_details<'a>(
        this: JsLocal<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let this = validate_this(heap, this)?;
        let Some(key) = this.data.as_asymmetric() else {
            return Err(invalid_this(heap, "AsymmetricKeyObject"));
        };
        if let Some(rsa) = key.rsa() {
            return RsaKeyDetails {
                modulus_length: rsa.bits(),
                public_exponent: bignum_to_big_int(heap, rsa.e()).ok_or(AllocError)?,
            }
            .into_js(heap);
        }
        if let Some(dsa) = key.dsa() {
            return DsaKeyDetails {
                modulus_length: dsa.p().num_bits(),
                divisor_length: dsa.q().num_bits(),
            }
            .into_js(heap);
        }
        match key.ec_key().and_then(|it| ec::curve_short_name(it.group())) {
            Some(name) => {
                let named_curve = heap.create_atom_string(EncodedSlice::latin1(name)).upcast();
                EcKeyDetails { named_curve }.into_js(heap)
            }
            None => Ok(heap.create_empty_object().as_value()),
        }
    }

    pub(crate) fn export_secret<'a>(
        this: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        #[derive(Clone, Copy)]
        enum SecretFormat {
            Buffer,
            Jwk,
        }
        const FORMATS: [(&str, SecretFormat); 2] =
            [("buffer", SecretFormat::Buffer), ("jwk", SecretFormat::Jwk)];
        let this = validate_this(&cx.heap, this)?;
        let KeyObjectData::Secret(secret) = this.data() else {
            return Err(invalid_this(&cx.heap, "SecretKeyObject"));
        };
        let options = cx.validate_optional_object(options, &"options")?;
        let format = get_named_or_undefined(cx, options, "format")?;
        match find_one_of(&cx.heap, format, &FORMATS)? {
            Some(SecretFormat::Jwk) => export_jwk(&cx.heap, this.data()),
            None if !format.is_undefined() => {
                let reason = "must be one of: undefined, 'buffer', 'jwk'";
                Err(cx.invalid_arg_value_with_reason(&"options.format", format, &reason))
            }
            Some(SecretFormat::Buffer) | None => {
                Ok(cx.heap.create_non_moving_buffer(secret)?.as_value())
            }
        }
    }

    pub(crate) fn export_public<'a>(
        &self,
        cx: &mut JsScope<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let key_type = self.data.asymmetric_key_type();
        let format = get_named_or_undefined(cx, options.downcast(), "format")?;
        let encoding = match (
            KeyFormatName::from_js(&cx.heap, format)?,
            options.downcast::<JSObject>(),
        ) {
            (Some(KeyFormatName::Jwk), _) => KeyEncoding::Jwk,
            (Some(KeyFormatName::RawPublic), Some(options))
                if key_type == Some(AsymmetricKeyType::Ec) =>
            {
                let form = options.get(cx, BuiltinName::type_)?;
                match find_one_of(&cx.heap, form, &RAW_PUBLIC_POINT_FORMS)? {
                    Some(form) => KeyEncoding::RawPublic(form),
                    None if form.is_undefined() => {
                        KeyEncoding::RawPublic(PointConversionForm::Uncompressed)
                    }
                    None => {
                        let one_of = RAW_PUBLIC_POINT_FORMS.map(|it| it.0);
                        return Err(not_one_of(cx, form, &"options.type", &one_of));
                    }
                }
            }
            (Some(KeyFormatName::RawPublic), _) => {
                KeyEncoding::RawPublic(PointConversionForm::Uncompressed)
            }
            _ => parse_public_key_encoding(cx, options, key_type, "options")?,
        };
        encode_asymmetric_key(cx, &self.data, encoding, None)
    }

    pub(crate) fn export_private<'a>(
        &self,
        cx: &mut JsScope<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let passphrase = get_named_or_undefined(cx, options.downcast(), "passphrase")?;
        let format = get_named_or_undefined(cx, options.downcast(), "format")?;
        let key_format = KeyFormatName::from_js(&cx.heap, format)?;
        if !passphrase.is_undefined()
            && !matches!(key_format, Some(KeyFormatName::Pem | KeyFormatName::Der))
        {
            let format = format.call_string_constructor(cx)?;
            return Err(cx.heap.error_with_code_around(
                ErrorCode::CRYPTO_INCOMPATIBLE_KEY_OPTIONS,
                "The selected key encoding ",
                format,
                " does not support encryption.",
            ));
        }
        let config = match key_format {
            Some(KeyFormatName::Jwk) => KeyEncoding::Jwk.into(),
            Some(KeyFormatName::RawPrivate) => KeyEncoding::RawPrivate.into(),
            Some(KeyFormatName::RawSeed) => KeyEncoding::RawSeed.into(),
            _ => {
                let key_type = self.data.asymmetric_key_type();
                parse_private_key_encoding(cx, options, key_type, "options")?
            }
        };
        encode_asymmetric_key(cx, &self.data, config.encoding, config.encryption.as_ref())
    }
}

fn export_jwk<'a>(heap: &JsHeap<'a>, data: &KeyObjectData) -> Result<'a, JsLocal<'a>> {
    let encode = |bytes: &[u8]| {
        let len = base64::encode_len(bytes.len(), Alphabet::UrlSafe);
        heap.try_create_latin1_string_with(len, |out| {
            base64::encode(bytes, out, Alphabet::UrlSafe);
        })
    };
    let (key, is_private) = match data {
        KeyObjectData::Public(key) => (key, false),
        KeyObjectData::Private(key) => (key, true),
        KeyObjectData::Secret(secret) => {
            let (kty, k) = (JwkKeyType::Oct, encode(secret)?);
            return OctJwk { kty, k }.into_js(heap);
        }
    };
    let failed = || operation_failed(heap, "Failed to export JWK");
    let member = |bytes: Option<Secret>| encode(&bytes.ok_or_else(failed)?);
    let _pop = MarkPopErrorOnReturn::new();
    let key_type = data.asymmetric_key_type();
    if key_type == Some(AsymmetricKeyType::Rsa) {
        let kty = JwkKeyType::Rsa;
        let n = member(key.rsa_modulus().and_then(Bignum::to_bytes))?;
        let e = member(key.rsa_exponent().and_then(Bignum::to_bytes))?;
        if !is_private {
            return RsaPublicJwk { kty, n, e }.into_js(heap);
        }
        let private = key.rsa_private_numbers().ok_or_else(failed)?;
        return RsaPrivateJwk {
            kty,
            n,
            e,
            d: encode(&private.d)?,
            p: encode(&private.p)?,
            q: encode(&private.q)?,
            dp: encode(&private.dp)?,
            dq: encode(&private.dq)?,
            qi: encode(&private.qi)?,
        }
        .into_js(heap);
    }
    if let Some(ec_key) = key.ec_key() {
        let Some(curve) = key.ec_curve() else {
            let name = ec::curve_short_name(ec_key.group()).unwrap_or_default();
            let message = format_args!("Unsupported JWK EC curve: {}.", name.escape_ascii());
            return Err(heap.error_with_code(ErrorCode::CRYPTO_JWK_UNSUPPORTED_CURVE, message));
        };
        let point = key.ec_point().ok_or_else(failed)?;
        let (x, y) = point[1..].split_at(curve.byte_len());
        let scalar = || key.ec_scalar()?.to_padded_bytes(curve.byte_len());
        return EcJwk {
            kty: JwkKeyType::Ec,
            x: encode(x)?,
            y: encode(y)?,
            crv: heap.create_latin1_string(curve.name().as_bytes()),
            d: is_private.then(|| member(scalar())).transpose()?,
        }
        .into_js(heap);
    }
    let Some(name) = key_type.and_then(AsymmetricKeyType::jwk_crv_or_alg) else {
        let message = format_args!("Unsupported JWK Key Type.");
        return Err(heap.error_with_code(ErrorCode::CRYPTO_JWK_UNSUPPORTED_KEY_TYPE, message));
    };
    let name = heap.create_latin1_string(name.as_bytes());
    let public = member(key.to_raw(Raw::Public))?;
    let private = |part| is_private.then(|| member(key.to_raw(part))).transpose();
    if key_type.is_some_and(AsymmetricKeyType::is_okp) {
        return OkpJwk {
            kty: JwkKeyType::Okp,
            crv: name,
            x: public,
            d: private(Raw::Private)?,
        }
        .into_js(heap);
    }
    AkpJwk {
        kty: JwkKeyType::Akp,
        alg: name,
        r#pub: public,
        r#priv: private(Raw::Seed)?,
    }
    .into_js(heap)
}

pub(super) fn encode_asymmetric_key<'a>(
    cx: &mut JsScope<'a>,
    data: &KeyObjectData,
    encoding: KeyEncoding,
    encryption: Option<&KeyEncryption>,
) -> Result<'a, JsLocal<'a>> {
    let heap = &cx.heap;
    let raw_to_js = |result: core::result::Result<&[u8], &ExportRawError>| match result {
        Ok(bytes) => Ok(heap.create_non_moving_buffer(bytes)?.as_value()),
        Err(ExportRawError::UnsupportedKeyType) => Err(encoding_incompatible_with_key_type(heap)),
        Err(ExportRawError::Failed(message)) => Err(operation_failed(heap, message)),
    };
    let (format, encoded) = match (data, encoding) {
        (_, KeyEncoding::Jwk) => return export_jwk(heap, data),
        (KeyObjectData::Public(key), KeyEncoding::RawPublic(form)) => {
            return raw_to_js(key::export_raw_public(key, form).as_deref());
        }
        (KeyObjectData::Private(key), KeyEncoding::RawPrivate) => {
            return raw_to_js(key::export_raw_private(key).as_deref());
        }
        (KeyObjectData::Private(key), KeyEncoding::RawSeed) => {
            return raw_to_js(key::export_raw_seed(key).as_deref());
        }
        (KeyObjectData::Public(key), KeyEncoding::DerOrPem(format, encoding_type)) => {
            let encoded = key::write_public(key, format, encoding_type);
            let failed = |errors| cx.crypto_error(&errors, "Failed to encode public key");
            (format, encoded.map_err(failed)?)
        }
        (KeyObjectData::Private(key), KeyEncoding::DerOrPem(format, encoding_type)) => {
            let encoded = key::write_private(key, format, encoding_type, encryption);
            let failed = |errors| cx.crypto_error(&errors, "Failed to encode private key");
            (format, encoded.map_err(failed)?)
        }
        _ => return Err(encoding_incompatible_with_key_type(heap)),
    };
    match format {
        DerOrPem::Pem => Ok(cx.heap.try_create_latin1_string(&encoded)?.as_value()),
        DerOrPem::Der => Ok(cx.heap.create_non_moving_buffer(&encoded)?.as_value()),
    }
}

pub(crate) fn create_secret_key<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    encoding: JsLocal<'a>,
) -> Result<'a, Object<'a>> {
    let Some(bytes) = StringOrBufferSource::from_js(&cx.heap, key, encoding.as_string())? else {
        // Node leaves strings out of the message: https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/lib/internal/crypto/keys.js#L763-L769
        return Err(cx.invalid_arg_type(&"key", EXPECTED_BUFFER_SOURCE, key));
    };
    let data = KeyObjectData::new_secret(bytes.check_size_int32_and_copy(&cx.heap, KEY_TOO_BIG)?);
    Ok(KeyObject::create(&cx.heap, data))
}

pub(crate) fn create_public_key<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
) -> Result<'a, Object<'a>> {
    let key = key_input::parse_asymmetric_key(cx, key, KeyInputContext::CreatePublic, "key")?;
    Ok(KeyObject::create(&cx.heap, KeyObjectData::Public(key)))
}

pub(crate) fn create_private_key<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
) -> Result<'a, Object<'a>> {
    let key = key_input::parse_asymmetric_key(cx, key, KeyInputContext::CreatePrivate, "key")?;
    Ok(KeyObject::create(&cx.heap, KeyObjectData::Private(key)))
}
