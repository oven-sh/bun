//! The types of WebIDL that the arguments and the results have.

use core::fmt;

use bun_alloc::AllocError;
use bun_core::{EncodedSlice, WTFString, WTFStringImplExt as _};
use bun_webcrypto::ErrorKind::Operation;
use bun_webcrypto::{self as webcrypto, MAX_INPUT_LEN, Secret, TOO_LONG_PARAMETER_LEN, Usages};

use crate::bindgen::{BufferSource, Error, JsHeap, JsLocal, JsScope, Result};
pub(super) use crate::generated_bindgen::subtle_crypto::CryptoMember as Member;
use crate::generated_bindgen::subtle_crypto::KeyUsage;
use crate::js_array_buffer::{JSArrayBuffer, JSArrayBufferView};
use crate::webcore::webidl::{for_each_in_sequence, for_each_in_sequence_with};
use crate::{ErrorCode, JSArray, JSObject, JSType};

pub(super) const TOO_LARGE: &str = "Input data is too large";

/// Where a value is from, as an error of Node.js says it.
#[derive(Clone, Copy)]
pub(super) enum Place {
    Member(Member),
    Argument { method: &'static str, position: u8 },
}

impl fmt::Display for Place {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match *self {
            Self::Member(member) => {
                let member = name_of(member);
                write!(
                    f,
                    "Failed to normalize algorithm: {member} in passed algorithm"
                )
            }
            Self::Argument { method, position } => {
                let suffix = match position {
                    1 => "st",
                    2 => "nd",
                    3 => "rd",
                    _ => "th",
                };
                write!(
                    f,
                    "Failed to execute '{method}' on 'SubtleCrypto': {position}{suffix} argument"
                )
            }
        }
    }
}

impl Place {
    #[cold]
    pub(super) fn invalid_type<'a>(self, heap: &JsHeap<'a>, problem: &str) -> Error<'a> {
        heap.error_with_code(
            ErrorCode::ERR_INVALID_ARG_TYPE,
            format_args!("{self} {problem}"),
        )
    }
}

pub(super) fn name_of(member: Member) -> &'static str {
    let (_, [name]) = Member::SPELLINGS[member as usize];
    name
}

pub(super) trait Convert<'a>: Sized {
    /// What an error calls the type.
    const NAME: &'static str;
    fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>, place: Place) -> Result<'a, Self>;
}

pub(super) fn type_error<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    heap.type_error(format_args!("Type error"))
}

#[cold]
pub(super) fn invalid_this<'a>(heap: &JsHeap<'a>, class: &str) -> Error<'a> {
    let message = format_args!("Value of \"this\" must be of type {class}");
    heap.error_with_code(ErrorCode::ERR_INVALID_THIS, message)
}

impl<'a> Convert<'a> for WTFString {
    const NAME: &'static str = "DOMString";
    fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>, _: Place) -> Result<'a, Self> {
        Ok(value.to_wtf_string(cx)?)
    }
}

/// `[EnforceRange]`.
fn integer_up_to<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    place: Place,
    max: u32,
) -> Result<'a, u32> {
    let number = match value.as_int32() {
        Some(integer) => f64::from(integer),
        None => value.to_js().to_number(cx.global())?.trunc(),
    };
    if (0.0..=f64::from(max)).contains(&number) {
        return Ok(number as u32);
    }
    if !number.is_finite() {
        return Err(place.invalid_type(&cx.heap, "is not a finite number."));
    }
    let message = format_args!("{place} is outside the expected range of 0 to {max}.");
    Err(cx
        .heap
        .error_with_code(ErrorCode::OUT_OF_RANGE_TypeError, message))
}

macro_rules! integers {
    ($($integer:ty = $name:literal,)+) => {$(
        impl<'a> Convert<'a> for $integer {
            const NAME: &'static str = $name;
            fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>, place: Place) -> Result<'a, Self> {
                Ok(integer_up_to(cx, value, place, Self::MAX as u32)? as Self)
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
pub(super) enum Buffer<'a> {
    Fixed(JsLocal<'a, BufferSource>),
    /// Of a resizable one.
    Snapshot(Secret),
}

/// An `ArrayBuffer` or a view, of any kind.
pub(super) struct AnyBuffer<'a> {
    source: JsLocal<'a, BufferSource>,
    pub(super) is_view: bool,
    pub(super) is_resizable: bool,
    pub(super) is_shared: bool,
}

impl<'a> AnyBuffer<'a> {
    pub(super) fn of(value: JsLocal<'a>) -> Option<Self> {
        if let Some(it) = value.downcast::<JSArrayBufferView>() {
            return Some(Self {
                source: it.upcast(),
                is_view: true,
                is_resizable: it.is_resizable(),
                is_shared: it.is_shared(),
            });
        }
        value.downcast::<JSArrayBuffer>().map(|it| Self {
            source: it.upcast(),
            is_view: false,
            is_resizable: it.max_byte_length().is_some(),
            is_shared: it.is_shared(),
        })
    }
}

/// How much of a buffer is copied.
#[derive(Clone, Copy)]
pub(super) enum Extent {
    All,
    /// For parameters that are only checked.
    Prefix,
}

impl<'a> Buffer<'a> {
    pub(super) fn len(&self) -> usize {
        match self {
            Self::Fixed(source) => source.current_byte_length(),
            Self::Snapshot(bytes) => bytes.len(),
        }
    }

    pub(super) fn check_len(&self) -> webcrypto::Result<()> {
        Operation.unless(self.len() <= MAX_INPUT_LEN, TOO_LARGE)
    }

    /// Not for what reads a byte twice: the buffer can be mapped, or filled by a pending read.
    pub(super) fn with_bytes<R>(&self, heap: &JsHeap<'a>, f: impl FnOnce(&[u8]) -> R) -> R {
        match self {
            Self::Fixed(source) => source.with_bytes(heap, f),
            Self::Snapshot(bytes) => f(bytes),
        }
    }

    pub(super) fn copy(self, extent: Extent) -> webcrypto::Result<Vec<u8>> {
        let (mut bytes, all) = (Vec::new(), self.len());
        let len = match extent {
            Extent::All => all,
            Extent::Prefix => all.min(TOO_LONG_PARAMETER_LEN),
        };
        Operation.unless(
            all <= MAX_INPUT_LEN && bytes.try_reserve_exact(len).is_ok(),
            TOO_LARGE,
        )?;
        match self {
            Self::Fixed(source) => source.append_bytes_to(&mut bytes, len),
            Self::Snapshot(snapshot) => bytes.extend_from_slice(&snapshot[..len]),
        }
        Ok(bytes)
    }
}

impl<'a> Convert<'a> for Buffer<'a> {
    const NAME: &'static str = "(ArrayBufferView or ArrayBuffer)";

    fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>, place: Place) -> Result<'a, Self> {
        let problem = match AnyBuffer::of(value) {
            // A getter that runs later can resize it.
            Some(it) if !it.is_shared && it.is_resizable => {
                let snapshot = it.source.with_bytes(&cx.heap, Secret::try_copy);
                return Ok(Self::Snapshot(snapshot.ok_or(AllocError)?));
            }
            Some(it) if !it.is_shared => return Ok(Self::Fixed(it.source)),
            Some(it) if it.is_view => "is a view on a SharedArrayBuffer, which is not allowed.",
            _ => "is not instance of ArrayBuffer, Buffer, TypedArray, or DataView.",
        };
        Err(place.invalid_type(&cx.heap, problem))
    }
}

pub(super) struct BigInteger<'a>(pub(super) Buffer<'a>);

impl<'a> Convert<'a> for BigInteger<'a> {
    const NAME: &'static str = Buffer::NAME;

    fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>, place: Place) -> Result<'a, Self> {
        if value.to_js().js_type() != JSType::Uint8Array {
            return Err(place.invalid_type(&cx.heap, "is not an Uint8Array object."));
        }
        Buffer::convert(cx, value, place).map(Self)
    }
}

impl<'a> BigInteger<'a> {
    pub(super) fn to_u32(&self, heap: &JsHeap<'a>) -> Option<u32> {
        let append = |number: u32, &byte: &u8| Some(number.checked_mul(256)? | u32::from(byte));
        self.0.with_bytes(heap, |it| it.iter().try_fold(0, append))
    }
}

#[derive(Clone, Copy)]
pub(super) struct Dictionary<'a> {
    /// `None` for `undefined` and `null`.
    object: Option<JsLocal<'a, JSObject>>,
    name: &'static str,
    origin: Origin,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Origin {
    Argument,
    /// Decrypted JSON, which no script may see.
    Parsed,
}

impl Origin {
    /// What has been parsed loses its prototype before it is read.
    pub(super) fn admit<'a>(self, heap: &JsHeap<'a>, value: JsLocal<'a>) -> JsLocal<'a> {
        if let (Self::Parsed, Some(object)) = (self, value.downcast()) {
            heap.clear_prototype_of_parsed_json(object);
        }
        value
    }
}

impl<'a> Dictionary<'a> {
    pub(super) fn new(object: JsLocal<'a, JSObject>, name: &'static str) -> Self {
        Self {
            object: Some(object),
            name,
            origin: Origin::Argument,
        }
    }

    pub(super) fn convert(
        heap: &JsHeap<'a>,
        value: JsLocal<'a>,
        name: &'static str,
        origin: Origin,
    ) -> Result<'a, Self> {
        match value.downcast() {
            None if !value.is_undefined_or_null() => Err(type_error(heap)),
            object => Ok(Self {
                object,
                name,
                origin,
            }),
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
        let value = object.get_by_impl(cx, &name)?;
        Ok((!value.is_undefined()).then(|| self.origin.admit(&cx.heap, value)))
    }

    pub(super) fn optional<T: Convert<'a>>(
        self,
        cx: &mut JsScope<'a>,
        member: Member,
    ) -> Result<'a, Option<T>> {
        self.get(cx, member)?
            .map(|it| T::convert(cx, it, Place::Member(member)))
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

    #[cold]
    fn missing(self, heap: &JsHeap<'a>, member: Member, expected: &str) -> Error<'a> {
        let (name, member) = (self.name, name_of(member));
        let message = format_args!(
            "Member {name}.{member} is required and must be an instance of {expected}"
        );
        heap.error_with_code(ErrorCode::ERR_MISSING_OPTION, message)
    }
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

pub(super) fn each_usage() -> impl Iterator<Item = (Usages, KeyUsage, &'static str)> {
    (KeyUsage::SPELLINGS.iter()).map(|&(usage, [name])| (bit_of(usage), usage, name))
}

pub(super) fn usage_named(name: EncodedSlice<'_>) -> Option<Usages> {
    each_usage().find_map(|(bit, _, it)| name.eq_ascii(it.as_bytes()).then_some(bit))
}

/// `sequence<KeyUsage>`, as an argument of `SubtleCrypto`.
pub(super) fn usages<'a>(
    cx: &mut JsScope<'a>,
    sequence: JsLocal<'a>,
    place: Place,
) -> Result<'a, Usages> {
    let object = sequence.downcast::<JSObject>();
    let method = object.map(|it| it.iterator_property(cx)).transpose()?;
    let Some((object, method)) = object.zip(method.flatten()) else {
        return Err(place.invalid_type(&cx.heap, "cannot be converted to sequence."));
    };
    let method = method.as_callable().ok_or_else(|| {
        cx.heap
            .type_error(format_args!("Symbol.iterator property should be callable"))
    })?;
    let mut usages = Usages::empty();
    for_each_in_sequence_with(cx, object, method, size_of::<u32>(), |cx, item| {
        let usage = usage_named(item.to_wtf_string(cx)?.to_encoded_slice());
        usages |= usage.ok_or_else(|| type_error(&cx.heap))?;
        Ok(())
    })?;
    Ok(usages)
}

/// `sequence<KeyUsage>` for `toCryptoKey`, which takes only strings.
pub(super) fn strict_usages<'a>(cx: &mut JsScope<'a>, sequence: JsLocal<'a>) -> Result<'a, Usages> {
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
