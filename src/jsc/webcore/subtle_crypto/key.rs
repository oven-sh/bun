//! <https://w3c.github.io/webcrypto/#cryptokey-interface>

use std::sync::Arc;

use bun_alloc::AllocError;
use bun_core::WTFString;
use bun_webcrypto::{Attributes, Details, ErrorKind, Hash, Key, KeyType};

use super::convert::{Member, Place, ascii, invalid_this, object, type_error, usages_to_js};
use super::normalize::Identifier;
use super::settle::{Failure, Fallible, error_to_js};
use crate::bindgen::{Error, JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result};
use crate::crypto_key::JSKeyObject;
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

    pub(crate) fn get_extractable(&self) -> bool {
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
        if depth.to_js().to_number(cx.global())? < 0.0 {
            return Ok(this);
        }
        let wrapper =
            (this.as_wrapper::<Self>()).ok_or_else(|| invalid_this(&cx.heap, "CryptoKey"))?;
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

    pub(crate) fn key_type(&self) -> u8 {
        self.0.kind() as u8
    }

    /// The other members of `algorithm` follow from the key material.
    pub(crate) fn has_same_attributes_as(&self, other: JsLocal<'_>) -> bool {
        let attributes = |key: &Key| {
            (
                key.attributes(),
                key.kind(),
                key.hash(),
                key.partial_byte_length(),
            )
        };
        (other.as_class_ref::<Self>())
            .is_some_and(|other| attributes(&self.0) == attributes(&other.0))
    }

    /// `KeyObject.prototype.toCryptoKey`.
    pub(crate) fn from_key_object<'a>(
        cx: &mut JsScope<'a>,
        key_object: JsLocal<'a>,
        algorithm: JsLocal<'a>,
        extractable: JsLocal<'a>,
        usages: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let key_object = key_object.downcast().ok_or_else(|| type_error(&cx.heap))?;
        match import_key_object(cx, key_object, algorithm, extractable, usages) {
            Ok(key) => Ok(Self::create(&cx.heap, key)),
            Err(Failure::Js(error)) => Err(error),
            Err(Failure::Crypto(error)) => Err(Error::from_value(error_to_js(cx, &error)?)),
        }
    }
}

fn import_key_object<'a>(
    cx: &mut JsScope<'a>,
    key_object: JsLocal<'a, JSKeyObject>,
    algorithm: JsLocal<'a>,
    extractable: JsLocal<'a>,
    usages: JsLocal<'a>,
) -> Fallible<'a, Key> {
    // Unlike `importKey()`, Node normalizes the algorithm before it reads the usages.
    let (algorithm, params) = Identifier::new(cx, algorithm)?.for_import(cx)?;
    let attributes = Attributes {
        algorithm,
        is_extractable: extractable.to_boolean(),
        usages: super::convert::usages(cx, usages, Place::Unnamed)?,
    };
    let key = match key_object.key_type() {
        KeyType::Secret => {
            (key_object.export()).map(|it| Key::from_secret(attributes, params, it.bytes()))
        }
        kind => {
            (key_object.asymmetric_key()).map(|it| Key::from_pkey(attributes, params, kind, it))
        }
    };
    Ok(key.unwrap_or_else(|| Err(ErrorKind::Operation.into()))?)
}
