use crate::bindgen::{DirectValue, JsHidden, JsLocal, JsWrapper, RegExpObject};
use crate::crypto_key::{JSCryptoKey, JSKeyObject, JSX509Certificate};
use crate::webcore::{DOMException, MessagePortRef};
use crate::{
    ErrorInstance, GetterSetter, JSArray, JSArrayBuffer, JSArrayBufferView, JSBigInt,
    JSCompiledObject, JSFinalObject, JSMap, JSObject, JSSet, JSString, JSType, JSWebAssemblyMemory,
    JSWebAssemblyModule, JSWrapperObject,
};

#[derive(Clone, Copy)]
pub(super) enum Kind<'a> {
    Empty,
    /// A number, a boolean, `null` or `undefined`.
    Immediate(JsLocal<'a>),
    String(JsLocal<'a, JSString>),
    BigInt(JsLocal<'a, JSBigInt>),
    Symbol,
    Accessor(JsHidden<'a, GetterSetter>),
    CustomAccessor,
    OtherCell,
    FinalObject(JsLocal<'a, JSFinalObject>),
    CompiledObject(JsLocal<'a, JSCompiledObject>),
    Array(JsLocal<'a, JSArray>),
    Map(JsLocal<'a, JSMap>),
    Set(JsLocal<'a, JSSet>),
    Buffer(JsLocal<'a, JSArrayBuffer>),
    View(JsLocal<'a, JSArrayBufferView>),
    RegExp(JsLocal<'a, RegExpObject>),
    OtherObject(JsLocal<'a, JSObject>),
}

impl<'a> Kind<'a> {
    #[inline]
    pub(super) fn of(value: impl Into<DirectValue<'a>>) -> Self {
        let value = value.into();
        Self::if_common(value).unwrap_or_else(|| Self::of_uncommon(value))
    }

    /// As [`of`](Self::of), if that is quick to tell.
    #[inline]
    pub(super) fn if_common(value: DirectValue<'a>) -> Option<Self> {
        if value.is_empty() {
            return Some(Self::Empty);
        }
        if let Some(value) = value.immediate() {
            return Some(Self::Immediate(value));
        }
        match value.js_type() {
            JSType::String => value.downcast().map(Self::String),
            JSType::FinalObject => value.downcast().map(Self::FinalObject),
            JSType::Array => value.downcast().map(Self::Array),
            _ => None,
        }
    }

    #[inline(never)]
    fn of_uncommon(value: DirectValue<'a>) -> Self {
        let kind = match value.js_type() {
            JSType::Symbol => Some(Self::Symbol),
            JSType::CustomGetterSetter => Some(Self::CustomAccessor),
            JSType::GetterSetter => value.accessor().map(Self::Accessor),
            JSType::DerivedArray => value.downcast().map(|array: JsLocal<'a, JSArray>| {
                // The elements of an array of the static tier are not in the cell.
                match array.to_js().is_static_tier_wrapper() {
                    true => Self::OtherObject(array.upcast()),
                    false => Self::Array(array),
                }
            }),
            JSType::HeapBigInt => value.downcast().map(Self::BigInt),
            JSType::CompiledObject => value.downcast().map(Self::CompiledObject),
            JSType::Map => value.downcast().map(Self::Map),
            JSType::Set => value.downcast().map(Self::Set),
            JSType::ArrayBuffer => value.downcast().map(Self::Buffer),
            JSType::RegExpObject => value.downcast().map(Self::RegExp),
            _ => (value.downcast().map(Self::View))
                .or_else(|| value.downcast().map(Self::OtherObject)),
        };
        kind.unwrap_or(Self::OtherCell)
    }
}

/// Of a [`Kind::OtherObject`].
pub(super) enum Class<'a> {
    Other,
    Date(f64),
    /// A `Boolean`, `Number`, `String` or `BigInt` object, with this in it.
    Boxed(JsLocal<'a>),
    Error(JsLocal<'a, ErrorInstance>),
    Port(JsWrapper<'a, MessagePortRef>),
    CryptoKey(JsLocal<'a, JSCryptoKey>),
    WasmModule(JsLocal<'a, JSWebAssemblyModule>),
    WasmMemory(JsLocal<'a, JSWebAssemblyMemory>),
    DomException(JsWrapper<'a, DOMException>),
    Certificate(JsLocal<'a, JSX509Certificate>),
    KeyObject(JsLocal<'a, JSKeyObject>),
}

impl<'a> Class<'a> {
    #[inline]
    pub(super) fn of(object: JsLocal<'a, JSObject>) -> Self {
        if object.to_js().is_date() {
            return Self::Date(object.to_js().get_unix_timestamp());
        }
        (object.downcast().map(Self::Error)).unwrap_or_else(|| Self::of_uncommon(object))
    }

    #[inline(never)]
    fn of_uncommon(object: JsLocal<'a, JSObject>) -> Self {
        let boxed = object.downcast::<JSWrapperObject>();
        let boxed = boxed.map(JsLocal::internal_value);
        (boxed.filter(|it| !it.to_js().is_symbol()).map(Self::Boxed))
            .or_else(|| object.as_wrapper().map(Self::Port))
            .or_else(|| object.as_wrapper().map(Self::DomException))
            .or_else(|| object.downcast().map(Self::CryptoKey))
            .or_else(|| object.downcast().map(Self::KeyObject))
            .or_else(|| object.downcast().map(Self::Certificate))
            .or_else(|| object.downcast().map(Self::WasmModule))
            .or_else(|| object.downcast().map(Self::WasmMemory))
            .unwrap_or(Self::Other)
    }
}
