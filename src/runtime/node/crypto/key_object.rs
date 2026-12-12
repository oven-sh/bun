//! `KeyObject` and its subclasses.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_boringssl_sys::{BIGNUM, Container, KeyEncryption, PointForm};
use bun_core::EncodedSlice;
use bun_crypto::jwk::{self, ExportError};
use bun_crypto::key::{self, Algorithm, Key, KeyType, RawError};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, JsWrapper, Result};
use bun_jsc::webcore::{CryptoKey, Deprecation, GlobalScope};
use bun_jsc::{BuiltinName, ErrorCode, JSObject, WrapperGuard};

use super::arguments::{atom, error, keyword, member, operation_failed};
use super::key_encoding::{
    self, Format, FormatName, Output, POINT_FORMS, incompatible_with_key_type,
};
use super::key_input::{self, Purpose};
use crate::generated_bindgen::key_object::{
    AsymmetricKeyType, DsaKeyDetails, EcKeyDetails, KeyObjectType, RsaKeyDetails,
    js_PrivateKeyObject, js_PublicKeyObject, js_SecretKeyObject,
};

pub(crate) struct KeyObject {
    key: Key,
    /// For the collector's threads, which so leave the memory of the key alone.
    size: usize,
}
type Object<'a> = JsWrapper<'a, KeyObject>;

#[cold]
fn invalid_this<'a>(heap: &JsHeap<'a>, class: &str) -> Error<'a> {
    let message = format_args!("Value of \"this\" must be of type {class}");
    heap.error_with_code(ErrorCode::INVALID_THIS, message)
}

#[inline]
fn this_key<'a>(heap: &JsHeap<'a>, this: JsLocal<'a>) -> Result<'a, WrapperGuard<'a, KeyObject>> {
    (this.as_class_ref()).ok_or_else(|| invalid_this(heap, "KeyObject"))
}

impl From<Algorithm> for AsymmetricKeyType {
    fn from(algorithm: Algorithm) -> Self {
        Self::SPELLINGS[algorithm as usize].0
    }
}

pub(super) fn create_big_int<'a>(heap: &JsHeap<'a>, number: &BIGNUM) -> Option<JsLocal<'a>> {
    let mut digits = number.to_be_bytes_padded(number.num_bytes().next_multiple_of(8))?;
    digits.reverse();
    Some(
        heap.try_create_big_int(false, digits[..].into())?
            .as_value(),
    )
}

impl KeyObject {
    pub(crate) fn create<'a>(heap: &JsHeap<'a>, key: Key) -> Object<'a> {
        let create = match key.key_type() {
            KeyType::Public => js_PublicKeyObject::create,
            KeyType::Private => js_PrivateKeyObject::create,
            KeyType::Secret => js_SecretKeyObject::create,
        };
        let size = key.estimated_size();
        create(heap.default_realm(), Self { key, size })
    }

    pub(crate) fn key(&self) -> &Key {
        &self.key
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.size
    }

    pub(crate) fn is_same_key_as(&self, other: JsLocal<'_>) -> bool {
        (other.as_class_ref::<Self>()).is_some_and(|other| self.key == other.key)
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        r#type: JsLocal<'a>,
        handle: JsLocal<'a>,
    ) -> Result<'a, Self> {
        match keyword(
            &cx.heap,
            r#type,
            &[("secret", ()), ("public", ()), ("private", ())],
        )? {
            Some(()) => Self::from_handle(cx, handle),
            None => Err(cx.invalid_arg_value(&"type", r#type)),
        }
    }

    /// JavaScript has no handles.
    pub(crate) fn from_handle<'a>(cx: &mut JsScope<'a>, handle: JsLocal<'a>) -> Result<'a, Self> {
        Err(cx.invalid_arg_type(&"handle", "of type object", handle))
    }

    pub(crate) fn from<'a>(cx: &mut JsScope<'a>, key: JsLocal<'a>) -> Result<'a, Object<'a>> {
        let Some(key) = key.as_class_ref::<CryptoKey>() else {
            return Err(cx.invalid_arg_type(&"key", "an instance of CryptoKey", key));
        };
        if !key.is_extractable() {
            GlobalScope::warn_of(cx, Deprecation::KeyObjectFromNonExtractableKey)?;
        }
        Ok(Self::create(&cx.heap, key.key().clone()))
    }

    pub(crate) fn equals<'a>(
        this: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        other: JsLocal<'a>,
    ) -> Result<'a, bool> {
        let Some(other) = other.as_class_ref::<Self>() else {
            let expected = "an instance of KeyObject";
            return Err(cx.invalid_arg_type(&"otherKeyObject", expected, other));
        };
        Ok(this_key(&cx.heap, this)?.key == other.key)
    }

    pub(crate) fn get_type(&self) -> KeyObjectType {
        match self.key.key_type() {
            KeyType::Public => KeyObjectType::Public,
            KeyType::Private => KeyObjectType::Private,
            KeyType::Secret => KeyObjectType::Secret,
        }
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
        match this_key(heap, this)?.key() {
            Key::Secret(secret) => Ok(secret.len() as u32),
            _ => Err(invalid_this(heap, "SecretKeyObject")),
        }
    }

    pub(crate) fn get_asymmetric_key_type<'a>(
        this: JsLocal<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Option<AsymmetricKeyType>> {
        match this_key(heap, this)?.key.as_asymmetric() {
            Some(key) => Ok(Algorithm::of(key).map(Into::into)),
            None => Err(invalid_this(heap, "AsymmetricKeyObject")),
        }
    }

    pub(crate) fn get_asymmetric_key_details<'a>(
        this: JsLocal<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let this = this_key(heap, this)?;
        let Some(key) = this.key.as_asymmetric() else {
            return Err(invalid_this(heap, "AsymmetricKeyObject"));
        };
        if let Some(rsa) = key.rsa() {
            return RsaKeyDetails {
                modulus_length: rsa.bits(),
                public_exponent: create_big_int(heap, rsa.e()).ok_or(AllocError)?,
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
        match key
            .ec_key()
            .and_then(|it| bun_crypto::ec::short_name(it.group()))
        {
            Some(name) => {
                let named_curve = atom(heap, name);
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
        let this = this_key(&cx.heap, this)?;
        let Key::Secret(secret) = this.key() else {
            return Err(invalid_this(&cx.heap, "SecretKeyObject"));
        };
        let options = super::arguments::optional_object(cx, options)?;
        let format = member(cx, options, "format")?;
        match keyword(&cx.heap, format, &[("buffer", false), ("jwk", true)])? {
            Some(true) => export_jwk(&cx.heap, this.key()),
            None if !format.is_undefined() => {
                let reason = "must be one of: undefined, 'buffer', 'jwk'";
                Err(cx.invalid_arg_value_because(&"options.format", format, &reason))
            }
            _ => Ok(cx.heap.create_buffer_for_secret(secret)?.as_value()),
        }
    }

    pub(crate) fn export_public<'a>(
        &self,
        cx: &mut JsScope<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let algorithm = self.key.as_asymmetric().and_then(|it| Algorithm::of(it));
        let format = member(cx, options.downcast(), "format")?;
        let format = match (
            FormatName::of(&cx.heap, format)?,
            options.downcast::<JSObject>(),
        ) {
            (Some(FormatName::Jwk), _) => Format::Jwk,
            (Some(FormatName::RawPublic), Some(options)) if algorithm == Some(Algorithm::Ec) => {
                let form = options.get(cx, BuiltinName::type_)?;
                match keyword(&cx.heap, form, &POINT_FORMS)? {
                    Some(form) => Format::RawPublic(form),
                    None if form.is_undefined() => Format::RawPublic(PointForm::Uncompressed),
                    None => {
                        let reason = "must be one of: 'compressed', 'uncompressed'";
                        return Err(cx.invalid_arg_value_because(&"options.type", form, &reason));
                    }
                }
            }
            (Some(FormatName::RawPublic), _) => Format::RawPublic(PointForm::Uncompressed),
            _ => {
                key_encoding::for_writing(cx, options, algorithm, KeyType::Public, "options")?
                    .format
            }
        };
        export(cx, &self.key, &format.into())
    }

    pub(crate) fn export_private<'a>(
        &self,
        cx: &mut JsScope<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let passphrase = member(cx, options.downcast(), "passphrase")?;
        let format = member(cx, options.downcast(), "format")?;
        let name = FormatName::of(&cx.heap, format)?;
        if !passphrase.is_undefined() && !matches!(name, Some(FormatName::Pem | FormatName::Der)) {
            let format = format.call_string_constructor(cx)?.view(&cx.heap)?;
            let parts = [
                EncodedSlice::latin1(b"The selected key encoding "),
                format.to_encoded_slice(),
                EncodedSlice::latin1(b" does not support encryption."),
            ];
            let code = ErrorCode::CRYPTO_INCOMPATIBLE_KEY_OPTIONS;
            return Err(cx.heap.error_with_code_of_parts(code, parts));
        }
        let output = match name {
            Some(FormatName::Jwk) => Format::Jwk.into(),
            Some(FormatName::RawPrivate) => Format::RawPrivate.into(),
            Some(FormatName::RawSeed) => Format::RawSeed.into(),
            _ => {
                let algorithm = self.key.as_asymmetric().and_then(|it| Algorithm::of(it));
                key_encoding::for_writing(cx, options, algorithm, KeyType::Private, "options")?
            }
        };
        export(cx, &self.key, &output)
    }
}

fn export_jwk<'a>(heap: &JsHeap<'a>, key: &Key) -> Result<'a, JsLocal<'a>> {
    let members = jwk::export(key).map_err(|failure| match failure {
        ExportError::UnsupportedKeyType => {
            let code = ErrorCode::CRYPTO_JWK_UNSUPPORTED_KEY_TYPE;
            error(heap, code, "Unsupported JWK Key Type.")
        }
        ExportError::UnsupportedCurve(name) => heap.error_with_code(
            ErrorCode::CRYPTO_JWK_UNSUPPORTED_CURVE,
            format_args!("Unsupported JWK EC curve: {}.", bstr::BStr::new(name)),
        ),
        ExportError::Failed => operation_failed(heap, "Failed to export JWK"),
    })?;
    heap.create_jwk(&members)
}

pub(super) fn export<'a>(
    cx: &mut JsScope<'a>,
    key: &Key,
    output: &Output,
) -> Result<'a, JsLocal<'a>> {
    let heap = &cx.heap;
    let raw = |raw: core::result::Result<&[u8], &RawError>| match raw {
        Ok(raw) => Ok(heap.create_buffer_for_secret(raw)?.as_value()),
        Err(RawError::Incompatible) => Err(incompatible_with_key_type(heap)),
        Err(RawError::Failed(message)) => Err(operation_failed(heap, message)),
    };
    let (container, written) = match (key, output.format) {
        (_, Format::Jwk) => return export_jwk(heap, key),
        (Key::Public(key), Format::RawPublic(form)) => {
            return raw(key::raw_public(key, form).as_deref());
        }
        (Key::Private(key), Format::RawPrivate) => return raw(key::raw_private(key).as_deref()),
        (Key::Private(key), Format::RawSeed) => return raw(key::raw_seed(key).as_deref()),
        (Key::Public(key), Format::Asn1(container, encoding)) => {
            let written = key::write_public(key, container, encoding);
            let failed = |errors| cx.crypto_error(&errors, "Failed to encode public key");
            (container, written.map_err(failed)?)
        }
        (Key::Private(key), Format::Asn1(container, encoding)) => {
            let encryption = output.encryption.as_ref().map(|it| KeyEncryption {
                cipher: it.cipher,
                passphrase: &it.passphrase,
            });
            let written = key::write_private(key, container, encoding, encryption);
            let failed = |errors| cx.crypto_error(&errors, "Failed to encode private key");
            (container, written.map_err(failed)?)
        }
        _ => return Err(incompatible_with_key_type(heap)),
    };
    match container {
        Container::Pem => Ok(cx.heap.try_create_latin1_string(&written)?.as_value()),
        Container::Der => Ok(cx.heap.create_buffer_for_secret(&written)?.as_value()),
    }
}

pub(crate) fn create_secret_key<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
    encoding: JsLocal<'a>,
) -> Result<'a, Object<'a>> {
    let key = key_input::new_secret(cx, key, encoding)?;
    Ok(KeyObject::create(&cx.heap, key))
}

pub(crate) fn create_public_key<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
) -> Result<'a, Object<'a>> {
    let key = key_input::load(cx, key, Purpose::CreatePublic, "key")?;
    Ok(KeyObject::create(&cx.heap, Key::Public(key)))
}

pub(crate) fn create_private_key<'a>(
    cx: &mut JsScope<'a>,
    key: JsLocal<'a>,
) -> Result<'a, Object<'a>> {
    let key = key_input::load(cx, key, Purpose::CreatePrivate, "key")?;
    Ok(KeyObject::create(&cx.heap, Key::Private(key)))
}
