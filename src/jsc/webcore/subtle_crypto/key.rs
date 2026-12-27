//! <https://w3c.github.io/webcrypto/#cryptokey-interface>

use std::sync::Arc;

use bun_alloc::AllocError;
use bun_boringssl_sys::constant_time_eq;
use bun_core::WTFString;
use bun_crypto::key::KeyObjectData;
use bun_webcrypto::{Details, Hash, Key, KeyType};

use super::NewKey;
use super::convert::{Member, ascii, object, usages_to_js};
use super::settle::{Failure, Fallible, error_to_js};
use crate::bindgen::{Error, JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result};
use crate::generated_bindgen::subtle_crypto::KeyTypeName;
use crate::webcore::inspect;
use crate::{JSArray, JSObject};

pub struct CryptoKey(Arc<Key>);

impl CryptoKey {
    pub(crate) fn create<'a>(heap: &JsHeap<'a>, key: Key) -> JsLocal<'a> {
        Self(Arc::new(key))
            .into_js(heap.default_realm())
            .as_value()
            .as_value()
    }

    pub(super) fn of(value: JsLocal<'_>) -> Option<Arc<Key>> {
        Some(Arc::clone(&value.as_class_ref::<Self>()?.0))
    }

    pub(crate) fn key(&self) -> &Key {
        &self.0
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.0.estimated_size()
    }

    pub(crate) fn get_type(&self) -> KeyTypeName {
        match self.0.kind() {
            KeyType::Public => KeyTypeName::Public,
            KeyType::Private => KeyTypeName::Private,
            KeyType::Secret => KeyTypeName::Secret,
        }
    }

    pub fn get_extractable(&self) -> bool {
        self.0.attributes().is_extractable
    }

    #[inline(never)]
    fn details(&self) -> Option<Details> {
        bun_removable_features::removable_definition!(WebCrypto, Self::details);
        self.0.details()
    }

    pub(crate) fn get_algorithm<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSObject>> {
        let heap = this.realm(heap);
        let named = |name| (Member::Name, ascii(heap, name));
        let number = |member, it: u32| (member, JsLocal::number(it.into()));
        let hashed = |hash: Hash| {
            object(heap, &[named(hash.name())]).map(|it| (Member::Hash, it.as_value()))
        };
        let name = named(self.0.attributes().algorithm.name());
        match self.details().ok_or(AllocError)? {
            Details::None => object(heap, &[name]),
            Details::Aes { length } => object(heap, &[name, number(Member::Length, length)]),
            Details::Hmac { hash, length } => {
                object(heap, &[name, hashed(hash)?, number(Member::Length, length)])
            }
            Details::Ec { curve } => object(
                heap,
                &[name, (Member::NamedCurve, ascii(heap, curve.name()))],
            ),
            Details::Rsa {
                hash,
                modulus_length,
                public_exponent,
            } => {
                let length = number(Member::ModulusLength, modulus_length);
                let exponent = heap.create_uint8_array(&public_exponent)?.as_value();
                object(
                    heap,
                    &[
                        name,
                        length,
                        (Member::PublicExponent, exponent),
                        hashed(hash)?,
                    ],
                )
            }
        }
    }

    pub(crate) fn get_usages<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        usages_to_js(this.realm(heap), self.0.attributes().usages)
    }

    /// It does not show what the getters have cached, which a program can change.
    pub(crate) fn inspect_custom<'a>(
        this: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        depth: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let Some(wrapper) = this.as_wrapper::<Self>() else {
            return Ok(this);
        };
        if depth.to_js().to_number(cx.global())? < 0.0 {
            return Ok(this);
        }
        let (key, heap) = (wrapper.payload_guard(), &cx.heap);
        let members = [
            (Member::Type, key.get_type().to_js_string(heap).as_value()),
            (Member::Extractable, JsLocal::boolean(key.get_extractable())),
            (
                Member::Algorithm,
                key.get_algorithm(wrapper, heap)?.as_value(),
            ),
            (Member::Usages, key.get_usages(wrapper, heap)?.as_value()),
        ];
        let data = object(heap, &members)?.as_value();
        let name = WTFString::try_from_latin1(b"CryptoKey")?;
        Ok(inspect::named_data(cx, &name, data, options)?.as_value())
    }

    /// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/util/comparisons.js#L426-L457
    pub(crate) fn equals(&self, other: JsLocal<'_>) -> bool {
        // The other members of `algorithm` follow from the key material.
        let attributes = |key: &Key| (key.attributes(), key.kind(), key.hash());
        other.as_class_ref::<Self>().is_some_and(|other| {
            let (a, b) = (&self.0, &other.0);
            attributes(a) == attributes(b)
                && match a.secret().zip(b.secret()) {
                    Some((a, b)) => constant_time_eq(a, b),
                    None => (a.to_pkey().zip(b.to_pkey())).is_some_and(|(a, b)| a.public_eq(&b)),
                }
        })
    }

    /// `KeyObject.from`.
    pub fn to_key_object_data(&self) -> core::result::Result<KeyObjectData, AllocError> {
        KeyObjectData::from_crypto_key(&self.0)
    }

    /// `KeyObject.prototype.toCryptoKey`.
    pub fn from_key_object<'a>(
        cx: &mut JsScope<'a>,
        key_object: &KeyObjectData,
        algorithm: JsLocal<'a>,
        extractable: JsLocal<'a>,
        usages: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let new_key = NewKey::convert(cx, [algorithm, extractable, usages])?;
        match import_key_object(cx, key_object, new_key) {
            Ok(key) => Ok(Self::create(&cx.heap, key)),
            Err(Failure::Js(error)) => Err(error),
            Err(Failure::Crypto(error)) => Err(Error::from_value(error_to_js(cx, &error)?)),
        }
    }
}

fn import_key_object<'a>(
    cx: &mut JsScope<'a>,
    key_object: &KeyObjectData,
    new_key: NewKey<'a>,
) -> Fallible<'a, Key> {
    let import = new_key.normalize(cx)?;
    Ok(key_object.to_crypto_key(import.attributes, &import.params)?)
}
