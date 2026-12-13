//! https://w3c.github.io/webcrypto/#cryptokey-interface

use bun_core::WTFString;
use bun_crypto::jwk;
use bun_crypto::key::{self, Key};
use bun_crypto::web::{self, KeyClass, KeyData, Operation};

use super::crypto_webidl::{IdlValue, MapWebError as _};
use super::inspect;
use crate::JSArray;
use crate::bindgen::{JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result};
use crate::generated_bindgen::subtle_crypto::{
    AesKeyAlgorithm, CryptoKeyForInspect, EcKeyAlgorithm, HmacKeyAlgorithm, JwkMember,
    JwkTypeOrCurve, KeyAlgorithm, KeyType, KeyUsage, RsaHashedKeyAlgorithm,
};
use crate::webcore_types::serializable;

#[derive(Clone)]
pub struct CryptoKey(web::CryptoKey);

type Object<'a> = JsWrapper<'a, CryptoKey>;

impl core::ops::Deref for CryptoKey {
    type Target = web::CryptoKey;
    #[inline]
    fn deref(&self) -> &web::CryptoKey {
        &self.0
    }
}

impl serializable::Shared for CryptoKey {
    fn to_js<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        self.clone().into_js(heap).as_value().as_value()
    }

    fn memory_cost(&self) -> usize {
        self.estimated_size()
    }
}

impl From<key::KeyType> for KeyType {
    fn from(key_type: key::KeyType) -> Self {
        match key_type {
            key::KeyType::Public => Self::Public,
            key::KeyType::Private => Self::Private,
            key::KeyType::Secret => Self::Secret,
        }
    }
}

impl From<web::KeyUsage> for KeyUsage {
    fn from(usage: web::KeyUsage) -> Self {
        match usage {
            web::KeyUsage::Encrypt => Self::Encrypt,
            web::KeyUsage::Decrypt => Self::Decrypt,
            web::KeyUsage::Sign => Self::Sign,
            web::KeyUsage::Verify => Self::Verify,
            web::KeyUsage::DeriveKey => Self::DeriveKey,
            web::KeyUsage::DeriveBits => Self::DeriveBits,
            web::KeyUsage::WrapKey => Self::WrapKey,
            web::KeyUsage::UnwrapKey => Self::UnwrapKey,
            web::KeyUsage::EncapsulateKey => Self::EncapsulateKey,
            web::KeyUsage::EncapsulateBits => Self::EncapsulateBits,
            web::KeyUsage::DecapsulateKey => Self::DecapsulateKey,
            web::KeyUsage::DecapsulateBits => Self::DecapsulateBits,
        }
    }
}

impl From<jwk::Member> for JwkMember {
    fn from(member: jwk::Member) -> Self {
        match member {
            jwk::Member::Alg => Self::Alg,
            jwk::Member::Crv => Self::Crv,
            jwk::Member::D => Self::D,
            jwk::Member::Dp => Self::Dp,
            jwk::Member::Dq => Self::Dq,
            jwk::Member::E => Self::E,
            jwk::Member::Ext => Self::Ext,
            jwk::Member::K => Self::K,
            jwk::Member::KeyOps => Self::KeyOps,
            jwk::Member::Kty => Self::Kty,
            jwk::Member::N => Self::N,
            jwk::Member::P => Self::P,
            jwk::Member::Priv => Self::Priv,
            jwk::Member::Pub => Self::Pub,
            jwk::Member::Q => Self::Q,
            jwk::Member::Qi => Self::Qi,
            jwk::Member::X => Self::X,
            jwk::Member::Y => Self::Y,
        }
    }
}

fn create_usages<'a>(
    heap: &JsHeap<'a>,
    usages: web::KeyUsages,
) -> Result<'a, JsLocal<'a, JSArray>> {
    heap.create_array(usages, |heap, usage| {
        Ok(KeyUsage::from(usage).to_js_string(heap).as_value())
    })
}

impl<'a> JsHeap<'a> {
    pub fn create_jwk(&self, members: &jwk::Members<'_>) -> Result<'a, JsLocal<'a>> {
        /// `JSFinalObject::defaultInlineCapacity`, for the structure of `{}`.
        const DEFAULT_INLINE_CAPACITY: usize = 6;
        let object = self.create_object_with_room_for(members.len().max(DEFAULT_INLINE_CAPACITY));
        for (member, value) in members {
            let value = match value {
                jwk::Value::Text(text) => {
                    match (JwkTypeOrCurve::SPELLINGS.iter()).find(|it| it.1[0] == *text) {
                        Some((known, _)) => known.to_js_string(self).as_value(),
                        None => self.create_latin1_string(text.as_bytes()).as_value(),
                    }
                }
                jwk::Value::True => JsLocal::boolean(true),
                jwk::Value::KeyOps(usages) => create_usages(self, *usages)?.as_value(),
                jwk::Value::Bytes(_) | jwk::Value::BorrowedBytes(_) => {
                    let bytes = value.as_bytes().unwrap_or_default();
                    let len = jwk::base64url_len(bytes);
                    (self.try_create_latin1_string_with(len, |to| {
                        jwk::encode_base64url(bytes, to)
                    })?)
                    .as_value()
                }
            };
            let name = JwkMember::from(*member).to_js_string(self);
            object.upcast().put_under_atom(self, name, value)?;
        }
        Ok(object.as_seen().as_value())
    }
}

impl CryptoKey {
    pub(super) fn create<'a>(heap: &JsHeap<'a>, key: web::CryptoKey) -> Object<'a> {
        Self(key).into_js(heap.default_realm())
    }

    /// `keyObject.toCryptoKey()`
    pub fn from_key_object<'a>(
        cx: &mut JsScope<'a>,
        key: &Key,
        algorithm: JsLocal<'a>,
        extractable: JsLocal<'a>,
        usages: JsLocal<'a>,
    ) -> Result<'a, Object<'a>> {
        let algorithm = IdlValue::for_key_object(algorithm).to_algorithm_identifier(cx)?;
        let algorithm = algorithm.normalize(cx, Operation::ImportKey)?;
        let usages = IdlValue::for_key_object(usages).to_key_usages(cx)?;
        let is_extractable = extractable.to_boolean();
        let key = web::import_key(KeyData::KeyObject(key), &algorithm, is_extractable, usages);
        let key = key.map_web_err(cx)?;
        Ok(Self::create(&cx.heap, key))
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.key().estimated_size()
    }

    pub(crate) fn equals(&self, other: JsLocal<'_>) -> bool {
        (other.as_class_ref::<Self>()).is_some_and(|other| self.0 == other.0)
    }

    pub(crate) fn get_type(&self) -> KeyType {
        self.key_type().into()
    }

    pub(crate) fn get_extractable(&self) -> bool {
        self.is_extractable()
    }

    fn create_algorithm<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a>> {
        let atom = |text: &str| heap.create_latin1_atom_string(text.as_bytes()).upcast();
        let name = atom(self.algorithm().name());
        let hash = match self.hash() {
            Some(hash) => {
                let name = atom(hash.name());
                KeyAlgorithm { name }.into_js(heap)?
            }
            None => JsLocal::UNDEFINED,
        };
        if let Some(curve) = self.named_curve() {
            let named_curve = atom(curve.name());
            return EcKeyAlgorithm { name, named_curve }.into_js(heap);
        }
        if let Some(rsa) = self.key().as_asymmetric().and_then(|it| it.rsa()) {
            let exponent = rsa.e().to_be_bytes().ok_or(bun_alloc::AllocError)?;
            return RsaHashedKeyAlgorithm {
                name,
                modulus_length: rsa.bits(),
                public_exponent: heap.create_uint8_array(&exponent)?,
                hash,
            }
            .into_js(heap);
        }
        let Key::Secret(secret) = self.key() else {
            return KeyAlgorithm { name }.into_js(heap);
        };
        let length = secret.len() as f64 * 8.0;
        match self.algorithm().key_class() {
            KeyClass::Aes => AesKeyAlgorithm { name, length }.into_js(heap),
            KeyClass::Hmac => HmacKeyAlgorithm { name, hash, length }.into_js(heap),
            _ => KeyAlgorithm { name }.into_js(heap),
        }
    }

    pub(crate) fn get_algorithm<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        self.create_algorithm(this.realm(heap))
    }

    pub(crate) fn get_usages<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        create_usages(this.realm(heap), self.usages())
    }

    /// Built from the key, since script can mutate the cached getter values.
    pub(crate) fn inspect_custom<'a>(
        this: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        depth: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        if depth.to_js().to_number(cx.global())? < 0.0 {
            return Ok(this);
        }
        let Some(key) = this.as_class_ref::<Self>() else {
            return Ok(this);
        };
        let heap = &cx.heap;
        let data = CryptoKeyForInspect {
            r#type: key.get_type(),
            extractable: key.is_extractable(),
            algorithm: key.create_algorithm(heap)?,
            usages: create_usages(heap, key.usages())?,
        }
        .into_js(heap)?;
        let name = WTFString::try_from_latin1(b"CryptoKey")?;
        Ok(inspect::named_data(cx, &name, data, options)?.as_value())
    }
}
