//! https://w3c.github.io/webcrypto/#cryptokey-interface

use bun_core::{EncodedSlice, WTFString};
use bun_crypto::key::{self, Key};
use bun_crypto::web::{self, Family};

use super::inspect;
use crate::bindgen::{JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result};
use crate::generated_bindgen::subtle_crypto::{
    AesKeyAlgorithm, CryptoKeyForInspect, EcKeyAlgorithm, HmacKeyAlgorithm, KeyAlgorithm, KeyType,
    KeyUsage, RsaHashedKeyAlgorithm,
};
use crate::webcore_types::serializable;
use crate::{JSArray, JSString};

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

impl<'a> JsHeap<'a> {
    pub fn create_crypto_key(&self, key: web::CryptoKey) -> Object<'a> {
        CryptoKey(key).into_js(self.default_realm())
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
    fn from(kind: key::KeyType) -> Self {
        match kind {
            key::KeyType::Public => Self::Public,
            key::KeyType::Private => Self::Private,
            key::KeyType::Secret => Self::Secret,
        }
    }
}

fn atom<'a>(heap: &JsHeap<'a>, text: &'static str) -> JsLocal<'a, JSString> {
    (heap.create_atom_string(EncodedSlice::latin1(text.as_bytes()))).upcast()
}

pub(super) fn create_usages<'a>(
    heap: &JsHeap<'a>,
    usages: web::Usages,
) -> Result<'a, JsLocal<'a, JSArray>> {
    heap.create_array(usages.iter(), |heap, usage| {
        let (name, _) = KeyUsage::SPELLINGS[usage.bits().trailing_zeros() as usize];
        Ok(name.to_js_string(heap).as_value())
    })
}

impl CryptoKey {
    pub(crate) fn estimated_size(&self) -> usize {
        self.key().estimated_size()
    }

    pub(crate) fn is_same_key_as(&self, other: JsLocal<'_>) -> bool {
        (other.as_class_ref::<Self>()).is_some_and(|other| self.0 == other.0)
    }

    pub(crate) fn get_type(&self) -> KeyType {
        self.key().key_type().into()
    }

    pub(crate) fn get_extractable(&self) -> bool {
        self.is_extractable()
    }

    fn create_algorithm<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a>> {
        let name = atom(heap, self.algorithm().name());
        let hash = match self.hash() {
            Some(hash) => {
                let name = atom(heap, hash.name());
                KeyAlgorithm { name }.into_js(heap)?
            }
            None => JsLocal::UNDEFINED,
        };
        let length = match self.key() {
            Key::Secret(secret) => secret.len() as f64 * 8.0,
            Key::Public(_) | Key::Private(_) => 0.0,
        };
        if let Some(curve) = self.curve() {
            let named_curve = atom(heap, curve.name());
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
        match self.algorithm().family() {
            Family::Aes => AesKeyAlgorithm { name, length }.into_js(heap),
            Family::Hmac => HmacKeyAlgorithm { name, hash, length }.into_js(heap),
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

    /// From the key itself: script can change what the getters keep.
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
