//! The types of WebIDL that the arguments and the results have.

use std::alloc::Global;

use bun_alloc::AllocError;
use bun_core::{EncodedSlice, WTFString, WTFStringImplExt as _};
use bun_webcrypto::ErrorKind::Operation;
use bun_webcrypto::{self as webcrypto, MAX_INPUT_LEN, Source, Usages};

use crate::bindgen::{BufferSource, Error, JsHeap, JsLocal, JsScope, Result};
pub(super) use crate::generated_bindgen::subtle_crypto::CryptoMember as Member;
use crate::generated_bindgen::subtle_crypto::KeyUsage;
use crate::js_array_buffer::{JSArrayBuffer, JSArrayBufferView};
use crate::webcore::webidl::for_each_in_sequence;
use crate::{ErrorCode, JSArray, JSObject, JSType};

pub(super) const TOO_LARGE: &str = "Input data is too large";

pub(super) trait Convert<'a>: Sized {
    /// What an error calls the type.
    const NAME: &'static str;
    fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Self>;
}

pub(super) fn type_error<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    heap.type_error(format_args!("Type error"))
}

impl<'a> Convert<'a> for WTFString {
    const NAME: &'static str = "DOMString";
    fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Self> {
        Ok(value.to_wtf_string(cx)?)
    }
}

/// `[EnforceRange]`.
fn integer_up_to<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>, max: u32) -> Result<'a, u32> {
    if let Some(integer) = value.as_int32().and_then(|it| u32::try_from(it).ok()) {
        return if integer <= max {
            Ok(integer)
        } else {
            Err(type_error(&cx.heap))
        };
    }
    let number = value.to_js().to_number(cx.global())?.trunc();
    if (0.0..=f64::from(max)).contains(&number) {
        return Ok(number as u32);
    }
    let text = JsLocal::number(number).to_wtf_string(cx)?;
    let text = text.to_encoded_slice();
    Err(cx
        .heap
        .type_error(format_args!("Value {text} is outside the range [0, {max}]")))
}

macro_rules! integers {
    ($($integer:ty = $name:literal,)+) => {$(
        impl<'a> Convert<'a> for $integer {
            const NAME: &'static str = $name;
            fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Self> {
                Ok(integer_up_to(cx, value, Self::MAX as u32)? as Self)
            }
        }
    )+};
}

integers! {
    u8 = "octet",
    u16 = "unsigned short",
    u32 = "unsigned long",
}

/// A `BufferSource` whose length can only change to zero.
#[derive(Clone, Copy)]
pub(super) struct Buffer<'a>(JsLocal<'a, BufferSource>);

pub(super) enum Refusal {
    NoBuffer,
    Shared,
    Resizable { class: &'static str },
}

impl<'a> Buffer<'a> {
    pub(super) fn classify(value: JsLocal<'a>) -> core::result::Result<Self, Refusal> {
        let (buffer, class, is_resizable, is_shared) =
            if let Some(it) = value.downcast::<JSArrayBufferView>() {
                (
                    it.upcast(),
                    "ArrayBufferView",
                    it.is_resizable(),
                    it.is_shared(),
                )
            } else if let Some(it) = value.downcast::<JSArrayBuffer>() {
                (
                    it.upcast(),
                    "ArrayBuffer",
                    it.max_byte_length().is_some(),
                    it.is_shared(),
                )
            } else {
                return Err(Refusal::NoBuffer);
            };
        match (is_resizable, is_shared) {
            (true, _) => Err(Refusal::Resizable { class }),
            (false, true) => Err(Refusal::Shared),
            (false, false) => Ok(Self(buffer)),
        }
    }

    /// `None` for a value that is left to the other types of a union.
    pub(super) fn in_union(heap: &JsHeap<'a>, value: JsLocal<'a>) -> Result<'a, Option<Self>> {
        match Self::classify(value) {
            Ok(buffer) => Ok(Some(buffer)),
            Err(Refusal::NoBuffer | Refusal::Shared) => Ok(None),
            Err(Refusal::Resizable { class }) => {
                Err(heap.type_error(format_args!("{class} cannot be resizable")))
            }
        }
    }

    pub(super) fn len(self) -> usize {
        self.0.current_byte_length()
    }

    pub(super) fn check_len(self) -> webcrypto::Result<()> {
        Operation.unless(self.len() <= MAX_INPUT_LEN, TOO_LARGE)
    }

    /// Not for what reads a byte twice: the buffer can be mapped, or filled by a pending read.
    pub(super) fn with_bytes<R>(self, heap: &JsHeap<'a>, f: impl FnOnce(&[u8]) -> R) -> R {
        self.0.with_bytes(heap, f)
    }
}

impl Source for Buffer<'_> {
    fn copy(self) -> webcrypto::Result<Vec<u8>> {
        let len = self.len();
        let mut bytes =
            Vec::try_with_capacity_in(len, Global).map_err(|_| Operation.with(TOO_LARGE))?;
        self.0.append_bytes_to(&mut bytes, len);
        Ok(bytes)
    }
}

impl<'a> Convert<'a> for Buffer<'a> {
    const NAME: &'static str = "(ArrayBufferView or ArrayBuffer)";
    fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Self> {
        Self::in_union(&cx.heap, value)?.ok_or_else(|| type_error(&cx.heap))
    }
}

pub(super) struct BigInteger<'a>(pub(super) Buffer<'a>);

impl<'a> Convert<'a> for BigInteger<'a> {
    const NAME: &'static str = "Uint8Array";
    fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Self> {
        match Buffer::classify(value) {
            Ok(buffer) if value.to_js().js_type() == JSType::Uint8Array => Ok(Self(buffer)),
            _ => Err(type_error(&cx.heap)),
        }
    }
}

#[derive(Clone, Copy)]
pub(super) struct Dictionary<'a> {
    /// `None` for `undefined` and `null`.
    object: Option<JsLocal<'a, JSObject>>,
    name: &'static str,
}

impl<'a> Dictionary<'a> {
    pub(super) fn new(object: JsLocal<'a, JSObject>, name: &'static str) -> Self {
        Self {
            object: Some(object),
            name,
        }
    }

    pub(super) fn convert(
        heap: &JsHeap<'a>,
        value: JsLocal<'a>,
        name: &'static str,
    ) -> Result<'a, Self> {
        match value.downcast() {
            None if !value.is_undefined_or_null() => Err(type_error(heap)),
            object => Ok(Self { object, name }),
        }
    }

    pub(super) fn get(
        self,
        cx: &mut JsScope<'a>,
        member: Member,
    ) -> Result<'a, Option<JsLocal<'a>>> {
        let Some(object) = self.object else {
            return Ok(None);
        };
        let name = member.to_js_string(&cx.heap).to_atom();
        Ok(Some(object.get_by_impl(cx, &name)?).filter(|it| !it.is_undefined()))
    }

    pub(super) fn optional<T: Convert<'a>>(
        self,
        cx: &mut JsScope<'a>,
        member: Member,
    ) -> Result<'a, Option<T>> {
        self.get(cx, member)?
            .map(|it| T::convert(cx, it))
            .transpose()
    }

    pub(super) fn required<T: Convert<'a>>(
        self,
        cx: &mut JsScope<'a>,
        member: Member,
    ) -> Result<'a, T> {
        self.optional(cx, member)?
            .ok_or_else(|| self.missing(&cx.heap, member, T::NAME))
    }

    pub(super) fn missing(self, heap: &JsHeap<'a>, member: Member, expected: &str) -> Error<'a> {
        missing_member(heap, self.name, member, expected)
    }
}

pub(super) fn name_of(member: Member) -> &'static str {
    let (_, [name]) = Member::SPELLINGS[member as usize];
    name
}

#[cold]
pub(super) fn missing_member<'a>(
    heap: &JsHeap<'a>,
    dictionary: &str,
    member: Member,
    expected: &str,
) -> Error<'a> {
    let member = name_of(member);
    let message = format_args!(
        "Member {dictionary}.{member} is required and must be an instance of {expected}"
    );
    heap.error_with_code(ErrorCode::ERR_MISSING_OPTION, message)
}

fn bit_of(usage: KeyUsage) -> Usages {
    match usage {
        KeyUsage::Encrypt => Usages::ENCRYPT,
        KeyUsage::Decrypt => Usages::DECRYPT,
        KeyUsage::Sign => Usages::SIGN,
        KeyUsage::Verify => Usages::VERIFY,
        KeyUsage::DeriveKey => Usages::DERIVE_KEY,
        KeyUsage::DeriveBits => Usages::DERIVE_BITS,
        KeyUsage::WrapKey => Usages::WRAP_KEY,
        KeyUsage::UnwrapKey => Usages::UNWRAP_KEY,
        KeyUsage::EncapsulateKey => Usages::ENCAPSULATE_KEY,
        KeyUsage::EncapsulateBits => Usages::ENCAPSULATE_BITS,
        KeyUsage::DecapsulateKey => Usages::DECAPSULATE_KEY,
        KeyUsage::DecapsulateBits => Usages::DECAPSULATE_BITS,
    }
}

fn each_usage() -> impl Iterator<Item = (Usages, KeyUsage, &'static str)> {
    (KeyUsage::SPELLINGS.iter()).map(|&(usage, [name])| (bit_of(usage), usage, name))
}

pub(super) fn usage_named(name: EncodedSlice<'_>) -> Option<Usages> {
    each_usage().find_map(|(bit, _, it)| name.eq_ascii(it.as_bytes()).then_some(bit))
}

pub(super) fn usage_names(usages: Usages) -> impl Iterator<Item = &'static str> {
    each_usage().filter_map(move |(bit, _, name)| usages.contains(bit).then_some(name))
}

/// `sequence<KeyUsage>`.
pub(super) fn usages<'a>(cx: &mut JsScope<'a>, sequence: JsLocal<'a>) -> Result<'a, Usages> {
    let mut usages = Usages::empty();
    for_each_in_sequence(cx, sequence, size_of::<u32>(), |cx, item| {
        if !item.to_js().js_type().is_string_like() {
            return Err(cx.heap.type_error(format_args!("value must be a string")));
        }
        let usage = usage_named(item.to_wtf_string(cx)?.to_encoded_slice());
        usages |= usage.ok_or_else(|| {
            cx.heap
                .type_error(format_args!("value must be enumeration (string)"))
        })?;
        Ok(())
    })?;
    Ok(usages)
}

pub(super) fn usages_to_js<'a>(
    heap: &JsHeap<'a>,
    usages: Usages,
) -> Result<'a, JsLocal<'a, JSArray>> {
    let names: bun_collections::smallvec::SmallVec<[KeyUsage; 16]> = each_usage()
        .filter_map(|(bit, usage, _)| usages.contains(bit).then_some(usage))
        .collect();
    heap.create_array(names, |heap, it| Ok(it.to_js_string(heap).as_value()))
}

pub(super) fn ascii<'a>(heap: &JsHeap<'a>, text: &str) -> JsLocal<'a> {
    heap.create_latin1_string(text.as_bytes()).as_value()
}

pub(super) fn array_buffer<'a>(heap: &JsHeap<'a>, bytes: &[u8]) -> Result<'a, JsLocal<'a>> {
    Ok(heap
        .try_create_array_buffer(bytes.into())
        .ok_or(AllocError)?
        .as_value())
}

/// A member that is `undefined` is left out.
pub(super) fn object<'a>(
    heap: &JsHeap<'a>,
    members: &[(Member, JsLocal<'a>)],
) -> Result<'a, JsLocal<'a, JSObject>> {
    let members = members.iter().filter(|(_, value)| !value.is_undefined());
    let object = heap.create_object_with_room_for(members.clone().count());
    for &(member, value) in members {
        object
            .upcast()
            .put_under_atom(heap, member.to_js_string(heap), value)?;
    }
    Ok(object.as_seen().upcast())
}
