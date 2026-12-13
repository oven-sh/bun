//! `KeyObject` and its subclasses.

#![forbid(unsafe_code)]

use core::fmt::Display;

use bun_alloc::AllocError;
use bun_boringssl_sys::{Asn1Format, KeyEncryption, PointConversionForm};
use bun_crypto::key::{self, AsymmetricAlgorithm, Key, KeyType};
use bun_crypto::{ExportJwkError, ExportRawError, ec, jwk};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, JsWrapper, Result};
use bun_jsc::webcore::{CryptoDeprecation, CryptoKey, GlobalScope};
use bun_jsc::{BuiltinName, ErrorCode, JSObject, WrapperGuard};

use super::byte_source::ByteSource;
use super::key_encoding::{
    FormatType, KeyEncoding, KeyEncodingConfig, POINT_FORMS, incompatible_key_encoding,
    parse_output_key_encoding,
};
use super::key_input::{self, KeyInputContext};
use super::util::{
    EXPECTED_BUFFER, bignum_to_big_int, get_option, lookup_keyword, operation_failed,
    validate_optional_one_of, validate_options,
};
use crate::generated_bindgen::key_object::{
    AsymmetricKeyType, DsaKeyDetails, EcKeyDetails, KeyObjectType, RsaKeyDetails,
    js_PrivateKeyObject, js_PublicKeyObject, js_SecretKeyObject,
};

pub(crate) struct KeyObject {
    key: Key,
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

impl From<AsymmetricAlgorithm> for AsymmetricKeyType {
    fn from(algorithm: AsymmetricAlgorithm) -> Self {
        match algorithm {
            AsymmetricAlgorithm::Rsa => Self::Rsa,
            AsymmetricAlgorithm::Dsa => Self::Dsa,
            AsymmetricAlgorithm::Dh => Self::Dh,
            AsymmetricAlgorithm::Ec => Self::Ec,
            AsymmetricAlgorithm::Ed25519 => Self::Ed25519,
            AsymmetricAlgorithm::X25519 => Self::X25519,
            AsymmetricAlgorithm::MlDsa44 => Self::MlDsa44,
            AsymmetricAlgorithm::MlDsa65 => Self::MlDsa65,
            AsymmetricAlgorithm::MlDsa87 => Self::MlDsa87,
            AsymmetricAlgorithm::MlKem768 => Self::MlKem768,
            AsymmetricAlgorithm::MlKem1024 => Self::MlKem1024,
        }
    }
}

impl KeyObject {
    pub(crate) fn create<'a>(heap: &JsHeap<'a>, key: Key) -> Object<'a> {
        let create = match key.key_type() {
            KeyType::Public => js_PublicKeyObject::create,
            KeyType::Private => js_PrivateKeyObject::create,
            KeyType::Secret => js_SecretKeyObject::create,
        };
        let this = Self {
            estimated_size: key.estimated_size(),
            key,
        };
        create(heap.default_realm(), this)
    }

    pub(super) fn validate<'a>(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        name: &dyn Display,
    ) -> Result<'a, WrapperGuard<'a, Self>> {
        (value.as_class_ref())
            .ok_or_else(|| cx.invalid_arg_type(name, "an instance of KeyObject", value))
    }

    pub(crate) fn key(&self) -> &Key {
        &self.key
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.estimated_size
    }

    pub(crate) fn equals(&self, other: JsLocal<'_>) -> bool {
        (other.as_class_ref::<Self>()).is_some_and(|other| self.key == other.key)
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        r#type: JsLocal<'a>,
        handle: JsLocal<'a>,
    ) -> Result<'a, Self> {
        const TYPES: [(&str, ()); 3] = [("secret", ()), ("public", ()), ("private", ())];
        match lookup_keyword(&cx.heap, r#type, &TYPES)? {
            Some(()) => Self::construct_subclass(cx, handle),
            // https://github.com/nodejs/node/blob/e1fabe4f58722af265d11081b91ce287f90738f4/lib/internal/crypto/keys.js#L108
            None => Err(cx.invalid_arg_value(&"type", r#type)),
        }
    }

    /// User code cannot get a `KeyObjectHandle`, so every constructor throws.
    pub(crate) fn construct_subclass<'a>(
        cx: &mut JsScope<'a>,
        handle: JsLocal<'a>,
    ) -> Result<'a, Self> {
        Err(cx.invalid_arg_type(&"handle", "of type object", handle))
    }

    pub(crate) fn from<'a>(cx: &mut JsScope<'a>, key: JsLocal<'a>) -> Result<'a, Object<'a>> {
        let Some(key) = key.as_class_ref::<CryptoKey>() else {
            return Err(cx.invalid_arg_type(&"key", "an instance of CryptoKey", key));
        };
        if !key.is_extractable() {
            GlobalScope::emit_deprecation_warning(
                cx,
                CryptoDeprecation::KeyObjectFromNonExtractableKey,
            )?;
        }
        Ok(Self::create(&cx.heap, key.key().clone()))
    }

    pub(crate) fn do_equals<'a>(
        this: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        other: JsLocal<'a>,
    ) -> Result<'a, bool> {
        let other = Self::validate(cx, other, &"otherKeyObject")?;
        Ok(validate_this(&cx.heap, this)?.key == other.key)
    }

    pub(crate) fn get_type(&self) -> KeyObjectType {
        self.key.key_type().into()
    }

    pub(crate) fn to_crypto_key<'a>(
        &self,
        cx: &mut JsScope<'a>,
        algorithm: JsLocal<'a>,
        extractable: JsLocal<'a>,
        usages: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a, JSObject>> {
        let key = CryptoKey::from_key_object(cx, &self.key, algorithm, extractable, usages)?;
        Ok(key.as_value())
    }

    pub(crate) fn get_symmetric_key_size<'a>(
        this: JsLocal<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, u32> {
        match validate_this(heap, this)?.key() {
            Key::Secret(secret) => Ok(secret.len() as u32),
            _ => Err(invalid_this(heap, "SecretKeyObject")),
        }
    }

    pub(crate) fn get_asymmetric_key_type<'a>(
        this: JsLocal<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Option<AsymmetricKeyType>> {
        match validate_this(heap, this)?.key.as_asymmetric() {
            Some(key) => Ok(AsymmetricAlgorithm::from_pkey(key).map(Into::into)),
            None => Err(invalid_this(heap, "AsymmetricKeyObject")),
        }
    }

    pub(crate) fn get_asymmetric_key_details<'a>(
        this: JsLocal<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let this = validate_this(heap, this)?;
        let Some(key) = this.key.as_asymmetric() else {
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
        match key.ec_key().and_then(|it| ec::short_name(it.group())) {
            Some(name) => {
                let named_curve = heap.create_latin1_atom_string(name).upcast();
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
        let Key::Secret(secret) = this.key() else {
            return Err(invalid_this(&cx.heap, "SecretKeyObject"));
        };
        let options = validate_options(cx, options)?;
        let format = get_option(cx, options, "format")?;
        match lookup_keyword(&cx.heap, format, &FORMATS)? {
            Some(SecretFormat::Jwk) => export_jwk(&cx.heap, this.key()),
            None if !format.is_undefined() => {
                let reason = "must be one of: undefined, 'buffer', 'jwk'";
                Err(cx.invalid_arg_value_with_reason(&"options.format", format, &reason))
            }
            Some(SecretFormat::Buffer) | None => {
                Ok(cx.heap.create_sensitive_buffer(secret)?.as_value())
            }
        }
    }

    pub(crate) fn export_public<'a>(
        &self,
        cx: &mut JsScope<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let algorithm = self.key.asymmetric_algorithm();
        let format = get_option(cx, options.downcast(), "format")?;
        let encoding = match (
            FormatType::from_js(&cx.heap, format)?,
            options.downcast::<JSObject>(),
        ) {
            (Some(FormatType::Jwk), _) => KeyEncoding::Jwk,
            (Some(FormatType::RawPublic), Some(options))
                if algorithm == Some(AsymmetricAlgorithm::Ec) =>
            {
                let form = options.get(cx, BuiltinName::type_)?;
                let form = validate_optional_one_of(cx, form, &"options.type", &POINT_FORMS)?;
                KeyEncoding::RawPublic(form.unwrap_or(PointConversionForm::Uncompressed))
            }
            (Some(FormatType::RawPublic), _) => {
                KeyEncoding::RawPublic(PointConversionForm::Uncompressed)
            }
            _ => {
                parse_output_key_encoding(cx, options, algorithm, KeyType::Public, "options")?
                    .encoding
            }
        };
        export_key(cx, &self.key, &encoding.into())
    }

    pub(crate) fn export_private<'a>(
        &self,
        cx: &mut JsScope<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let passphrase = get_option(cx, options.downcast(), "passphrase")?;
        let format = get_option(cx, options.downcast(), "format")?;
        let format_type = FormatType::from_js(&cx.heap, format)?;
        if !passphrase.is_undefined()
            && !matches!(format_type, Some(FormatType::Pem | FormatType::Der))
        {
            let format = format.call_string_constructor(cx)?;
            return Err(cx.heap.error_with_string(
                ErrorCode::CRYPTO_INCOMPATIBLE_KEY_OPTIONS,
                "The selected key encoding ",
                format,
                " does not support encryption.",
            ));
        }
        let config = match format_type {
            Some(FormatType::Jwk) => KeyEncoding::Jwk.into(),
            Some(FormatType::RawPrivate) => KeyEncoding::RawPrivate.into(),
            Some(FormatType::RawSeed) => KeyEncoding::RawSeed.into(),
            _ => {
                let algorithm = self.key.asymmetric_algorithm();
                parse_output_key_encoding(cx, options, algorithm, KeyType::Private, "options")?
            }
        };
        export_key(cx, &self.key, &config)
    }
}

fn export_jwk<'a>(heap: &JsHeap<'a>, key: &Key) -> Result<'a, JsLocal<'a>> {
    let members = jwk::export(key).map_err(|error| {
        let code = match error {
            ExportJwkError::UnsupportedKeyType => ErrorCode::CRYPTO_JWK_UNSUPPORTED_KEY_TYPE,
            ExportJwkError::UnsupportedCurve(_) => ErrorCode::CRYPTO_JWK_UNSUPPORTED_CURVE,
            ExportJwkError::Failed => ErrorCode::CRYPTO_OPERATION_FAILED,
        };
        heap.error_with_code(code, format_args!("{error}"))
    })?;
    heap.create_jwk(&members)
}

pub(super) fn export_key<'a>(
    cx: &mut JsScope<'a>,
    key: &Key,
    config: &KeyEncodingConfig,
) -> Result<'a, JsLocal<'a>> {
    let heap = &cx.heap;
    let raw_to_js = |result: core::result::Result<&[u8], &ExportRawError>| match result {
        Ok(bytes) => Ok(heap.create_sensitive_buffer(bytes)?.as_value()),
        Err(ExportRawError::Incompatible) => Err(incompatible_key_encoding(heap)),
        Err(ExportRawError::Failed(message)) => Err(operation_failed(heap, message)),
    };
    let (format, encoded) = match (key, config.encoding) {
        (_, KeyEncoding::Jwk) => return export_jwk(heap, key),
        (Key::Public(key), KeyEncoding::RawPublic(form)) => {
            return raw_to_js(key::export_raw_public(key, form).as_deref());
        }
        (Key::Private(key), KeyEncoding::RawPrivate) => {
            return raw_to_js(key::export_raw_private(key).as_deref());
        }
        (Key::Private(key), KeyEncoding::RawSeed) => {
            return raw_to_js(key::export_raw_seed(key).as_deref());
        }
        (Key::Public(key), KeyEncoding::Asn1(format, encoding_type)) => {
            let encoded = key::write_public(key, format, encoding_type);
            let failed = |queue| cx.crypto_error(&queue, "Failed to encode public key");
            (format, encoded.map_err(failed)?)
        }
        (Key::Private(key), KeyEncoding::Asn1(format, encoding_type)) => {
            let encryption = config.encryption.as_ref().map(|it| KeyEncryption {
                cipher: it.cipher,
                passphrase: &it.passphrase,
            });
            let encoded = key::write_private(key, format, encoding_type, encryption);
            let failed = |queue| cx.crypto_error(&queue, "Failed to encode private key");
            (format, encoded.map_err(failed)?)
        }
        _ => return Err(incompatible_key_encoding(heap)),
    };
    match format {
        Asn1Format::Pem => Ok(cx.heap.try_create_latin1_string(&encoded)?.as_value()),
        Asn1Format::Der => Ok(cx.heap.create_sensitive_buffer(&encoded)?.as_value()),
    }
}

pub(crate) fn create_secret_key<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    encoding: JsLocal<'a>,
) -> Result<'a, Object<'a>> {
    let Some(bytes) = ByteSource::from_js(&cx.heap, key, encoding)? else {
        return Err(cx.invalid_arg_type(&"key", EXPECTED_BUFFER, key));
    };
    let key = Key::new_secret(bytes.copy_checked(&cx.heap, "key is too big")?);
    Ok(KeyObject::create(&cx.heap, key))
}

pub(crate) fn create_public_key<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
) -> Result<'a, Object<'a>> {
    let key = key_input::load_asymmetric_key(cx, key, KeyInputContext::CreatePublic, "key")?;
    Ok(KeyObject::create(&cx.heap, Key::Public(key)))
}

pub(crate) fn create_private_key<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
) -> Result<'a, Object<'a>> {
    let key = key_input::load_asymmetric_key(cx, key, KeyInputContext::CreatePrivate, "key")?;
    Ok(KeyObject::create(&cx.heap, Key::Private(key)))
}
