//! https://w3c.github.io/webcrypto/#cryptokey-interface

use bun_core::{EncodedSlice, WTFString};
use bun_crypto::key::{self, KeyObjectData};
use bun_crypto::webcrypto::{self, KeyClass, KeyData, Operation};

use super::crypto_webidl::{ValueToConvert, webcrypto_error};
use super::inspect;
use crate::JSArray;
use crate::bindgen::{JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result};
use crate::generated_bindgen::subtle_crypto::{
    AesKeyAlgorithm, CryptoKeyForInspect, EcKeyAlgorithm, HmacKeyAlgorithm, KeyAlgorithm,
    KeyTypeName, KeyUsageName, RsaHashedKeyAlgorithm,
};
use crate::webcore_types::serializable;

#[derive(Clone)]
pub struct CryptoKey(webcrypto::CryptoKey);

type Object<'a> = JsWrapper<'a, CryptoKey>;

impl core::ops::Deref for CryptoKey {
    type Target = webcrypto::CryptoKey;
    #[inline]
    fn deref(&self) -> &webcrypto::CryptoKey {
        &self.0
    }
}

impl serializable::Shared for CryptoKey {
    fn to_js<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        Self::create(heap, self.0.clone()).as_value().as_value()
    }

    fn memory_cost(&self) -> usize {
        self.estimated_size()
    }
}

impl From<key::KeyType> for KeyTypeName {
    fn from(key_type: key::KeyType) -> Self {
        match key_type {
            key::KeyType::Public => Self::Public,
            key::KeyType::Private => Self::Private,
            key::KeyType::Secret => Self::Secret,
        }
    }
}

impl From<webcrypto::KeyUsage> for KeyUsageName {
    fn from(usage: webcrypto::KeyUsage) -> Self {
        match usage {
            webcrypto::KeyUsage::Encrypt => Self::Encrypt,
            webcrypto::KeyUsage::Decrypt => Self::Decrypt,
            webcrypto::KeyUsage::Sign => Self::Sign,
            webcrypto::KeyUsage::Verify => Self::Verify,
            webcrypto::KeyUsage::DeriveKey => Self::DeriveKey,
            webcrypto::KeyUsage::DeriveBits => Self::DeriveBits,
            webcrypto::KeyUsage::WrapKey => Self::WrapKey,
            webcrypto::KeyUsage::UnwrapKey => Self::UnwrapKey,
            webcrypto::KeyUsage::EncapsulateKey => Self::EncapsulateKey,
            webcrypto::KeyUsage::EncapsulateBits => Self::EncapsulateBits,
            webcrypto::KeyUsage::DecapsulateKey => Self::DecapsulateKey,
            webcrypto::KeyUsage::DecapsulateBits => Self::DecapsulateBits,
        }
    }
}

pub(super) fn create_usages<'a>(
    heap: &JsHeap<'a>,
    usages: webcrypto::KeyUsages,
) -> Result<'a, JsLocal<'a, JSArray>> {
    heap.create_array(usages, |heap, usage| {
        Ok(KeyUsageName::from(usage).to_js_string(heap).as_value())
    })
}

impl CryptoKey {
    pub(super) fn create<'a>(heap: &JsHeap<'a>, key: webcrypto::CryptoKey) -> Object<'a> {
        Self(key).into_js(heap.default_realm())
    }

    /// `keyObject.toCryptoKey()`
    pub fn from_key_object<'a>(
        cx: &mut JsScope<'a>,
        key: &KeyObjectData,
        algorithm: JsLocal<'a>,
        extractable: JsLocal<'a>,
        usages: JsLocal<'a>,
    ) -> Result<'a, Object<'a>> {
        let algorithm =
            ValueToConvert::argument_of_to_crypto_key(algorithm).to_algorithm_identifier(cx)?;
        let algorithm = algorithm.normalize(cx, Operation::ImportKey)?;
        let usages = ValueToConvert::argument_of_to_crypto_key(usages).to_key_usages(cx)?;
        let is_extractable = extractable.to_boolean();
        let key =
            webcrypto::import_key(KeyData::KeyObject(key), &algorithm, is_extractable, usages);
        let key = key.map_err(|error| webcrypto_error(cx, error))?;
        Ok(Self::create(&cx.heap, key))
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.handle().estimated_size()
    }

    pub(crate) fn equals(&self, other: JsLocal<'_>) -> bool {
        (other.as_class_ref::<Self>()).is_some_and(|other| self.0 == other.0)
    }

    pub(crate) fn get_type(&self) -> KeyTypeName {
        self.key_type().into()
    }

    pub(crate) fn get_extractable(&self) -> bool {
        self.is_extractable()
    }

    fn create_algorithm<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a>> {
        let atom = |text: &str| {
            heap.create_atom_string(EncodedSlice::latin1(text.as_bytes()))
                .upcast()
        };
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
        if let Some(rsa) = self.handle().as_asymmetric().and_then(|it| it.rsa()) {
            let exponent = rsa.e().to_be_bytes().ok_or(bun_alloc::AllocError)?;
            return RsaHashedKeyAlgorithm {
                name,
                modulus_length: rsa.bits(),
                public_exponent: heap.create_uint8_array(&exponent)?,
                hash,
            }
            .into_js(heap);
        }
        let KeyObjectData::Secret(secret) = self.handle() else {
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
