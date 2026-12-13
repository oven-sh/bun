//! Arguments and algorithms from JavaScript to `bun_crypto::web`, and its errors back. The messages are those of Node's lib/internal/webidl.js.

use core::fmt::{self, Display};

use bun_core::{EncodedSlice, RacyBytes, SensitiveBytes};
use bun_crypto::ec::NamedCurve;
use bun_crypto::web::{
    self, Algorithm, Cause, Dictionary, ErrorKind, HashAlgorithm, JsonWebKey, KeyFormat, KeyOps,
    KeyUsage, KeyUsages, NormalizedAlgorithm, Operation, Params,
};

use super::CryptoKey;
use crate::bindgen::{BufferSource, Error, JsHeap, JsLocal, JsScope, Result};
use crate::js_object::Enumerable;
use crate::virtual_machine::synthetic_allocation_limit;
use crate::{
    BuiltinName, DOMExceptionCode, ErrorCode, JSArray, JSArrayBuffer, JSArrayBufferView, JSObject,
    JSString, JSType, StringJsc as _, WrapperGuard,
};

#[cold]
fn dom_exception_with_cause<'a>(
    cx: &mut JsScope<'a>,
    code: DOMExceptionCode,
    message: &str,
    cause: Error<'a>,
) -> Error<'a> {
    let cause = match cause.into_value(cx) {
        Ok(cause) => cause,
        Err(termination) => return termination.into(),
    };
    let exception = (cx.heap).create_dom_exception(code, format_args!("{message}"));
    if let Some(exception) = exception.downcast::<JSObject>() {
        exception.define(&cx.heap, BuiltinName::cause, cause, Enumerable::No);
    }
    Error::from_value(exception)
}

#[cold]
fn to_js_error<'a>(cx: &mut JsScope<'a>, error: web::Error) -> Error<'a> {
    let (heap, message) = (&cx.heap, &*error.message);
    let with_code = |code, message: &str| heap.error_with_code(code, format_args!("{message}"));
    let code = match error.kind {
        ErrorKind::NotSupportedError => DOMExceptionCode::NotSupportedError,
        ErrorKind::SyntaxError => DOMExceptionCode::SyntaxError,
        ErrorKind::InvalidAccessError => DOMExceptionCode::InvalidAccessError,
        ErrorKind::DataError => DOMExceptionCode::DataError,
        ErrorKind::OperationError => DOMExceptionCode::OperationError,
        ErrorKind::InvalidArgValue => return with_code(ErrorCode::INVALID_ARG_VALUE, message),
    };
    let cause = match error.cause {
        None => return heap.dom_exception(code, format_args!("{message}")),
        Some(Cause::Library(error)) => cx.crypto_error(&error.queue, error.fallback),
        Some(Cause::OperationFailed(reason)) => {
            with_code(ErrorCode::CRYPTO_OPERATION_FAILED, reason)
        }
        Some(Cause::InvalidJwk(reason)) => with_code(ErrorCode::CRYPTO_INVALID_JWK, reason),
        Some(Cause::InvalidKeyData) => with_code(ErrorCode::INVALID_ARG_VALUE, "Invalid key data"),
    };
    dom_exception_with_cause(cx, code, message, cause)
}

pub(super) trait MapJsError<T> {
    fn map_js_err<'a>(self, cx: &mut JsScope<'a>) -> Result<'a, T>;
}

impl<T> MapJsError<T> for web::Result<T> {
    #[inline]
    fn map_js_err<'a>(self, cx: &mut JsScope<'a>) -> Result<'a, T> {
        self.map_err(|error| to_js_error(cx, error))
    }
}

/// What `try { .. } catch {}` leaves.
pub(super) fn catch_exception<'a, T>(
    cx: &mut JsScope<'a>,
    result: Result<'a, T>,
) -> Result<'a, Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(error) => Ok(error.into_value(cx).map(|_| None)?),
    }
}

#[derive(Clone, Copy)]
enum Origin {
    Method(&'static str),
    Normalizing,
    KeyObject,
    /// Nothing is inherited, as if it had been parsed in a realm of its own.
    ParsedJson,
}

#[derive(Clone, Copy)]
enum Context<'p> {
    Value,
    Argument(usize),
    PassedAlgorithm,
    Member(&'static str, &'p Self),
    Element(&'p Self, usize),
}

impl Display for Origin {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Method(name) => write!(f, "Failed to execute '{name}' on 'SubtleCrypto': "),
            Self::Normalizing => f.write_str("Failed to normalize algorithm: "),
            Self::KeyObject | Self::ParsedJson => Ok(()),
        }
    }
}

impl Display for Context<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Value => f.write_str("Value"),
            Self::Argument(index) => {
                let suffix = ["st", "nd", "rd"].get(*index).unwrap_or(&"th");
                write!(f, "{}{suffix} argument", index + 1)
            }
            Self::PassedAlgorithm => f.write_str("passed algorithm"),
            Self::Member(key, Self::Value) => f.write_str(key),
            Self::Member(key, of) => write!(f, "{key} in {of}"),
            Self::Element(of, index) => write!(f, "{of}[{index}]"),
        }
    }
}

/// A value, and where it is from.
#[derive(Clone, Copy)]
pub(super) struct IdlValue<'a, 'p> {
    pub(super) value: JsLocal<'a>,
    origin: Origin,
    context: Context<'p>,
}

#[derive(Clone, Copy)]
pub(super) enum AlgorithmIdentifier<'a> {
    Object(JsLocal<'a, JSObject>),
    Name(JsLocal<'a, JSString>),
}

pub(super) fn check_size<'a>(heap: &JsHeap<'a>, len: usize, name: &str) -> Result<'a, ()> {
    if len <= synthetic_allocation_limit().min(i32::MAX as usize) {
        return Ok(());
    }
    let code = DOMExceptionCode::OperationError;
    Err(heap.dom_exception(code, format_args!("{name} data is too large")))
}

pub(super) fn with_input_bytes<'a, R>(
    heap: &JsHeap<'a>,
    buffer: JsLocal<'a, BufferSource>,
    f: impl FnOnce(RacyBytes<'_>) -> R,
) -> Result<'a, R> {
    buffer.with_racy_bytes(heap, |bytes| {
        check_size(heap, bytes.len(), "Input")?;
        Ok(f(bytes))
    })
}

pub(super) fn copy_bytes<'a>(
    heap: &JsHeap<'a>,
    buffer: JsLocal<'a, BufferSource>,
) -> Result<'a, Vec<u8>> {
    Ok(with_input_bytes(heap, buffer, |it| it.try_to_vec())??)
}

pub(super) fn copy_sensitive<'a>(
    heap: &JsHeap<'a>,
    buffer: JsLocal<'a, BufferSource>,
) -> Result<'a, SensitiveBytes> {
    copy_bytes(heap, buffer).map(Into::into)
}

impl<'a> IdlValue<'a, '_> {
    pub(super) fn for_key_object(value: JsLocal<'a>) -> Self {
        let (origin, context) = (Origin::KeyObject, Context::Value);
        Self {
            value,
            origin,
            context,
        }
    }

    fn is_parsed_json(self) -> bool {
        matches!(self.origin, Origin::ParsedJson)
    }

    #[cold]
    fn error_with_code(
        self,
        heap: &JsHeap<'a>,
        code: ErrorCode,
        reason: &dyn Display,
    ) -> Error<'a> {
        let (origin, context) = (self.origin, self.context);
        heap.error_with_code(code, format_args!("{origin}{context} {reason}"))
    }

    #[cold]
    fn error(self, heap: &JsHeap<'a>, reason: &str) -> Error<'a> {
        self.error_with_code(heap, ErrorCode::INVALID_ARG_TYPE, &reason)
    }

    pub(super) fn boolean(self) -> bool {
        self.value.to_boolean()
    }

    pub(super) fn string(self, cx: &mut JsScope<'a>) -> Result<'a, JsLocal<'a, JSString>> {
        if let Some(string) = self.value.as_string() {
            return Ok(string);
        }
        if self.value.to_js().is_symbol() {
            return Err(self.error(&cx.heap, "is a Symbol and cannot be converted to a string."));
        }
        if self.is_parsed_json() && self.value.to_js().is_object() {
            let message = format_args!("Cannot convert object to primitive value");
            return Err(cx.heap.type_error(message));
        }
        Ok(self.value.to_string(cx)?)
    }

    fn owned_string(self, cx: &mut JsScope<'a>) -> Result<'a, bun_core::String> {
        let string = self.string(cx)?.to_js();
        Ok(bun_core::String::from_js(string, cx.global())?)
    }

    /// With `[EnforceRange]`.
    fn unsigned(self, cx: &mut JsScope<'a>, max: u32) -> Result<'a, u32> {
        let value = self.value.to_js();
        if value.is_big_int() {
            return Err(self.error(&cx.heap, "is a BigInt and cannot be converted to a number."));
        }
        if value.is_symbol() {
            return Err(self.error(&cx.heap, "is a Symbol and cannot be converted to a number."));
        }
        let number = value.to_number(cx.global())?.trunc();
        if (0.0..=f64::from(max)).contains(&number) {
            return Ok(number as u32);
        }
        if !number.is_finite() {
            return Err(self.error(&cx.heap, "is not a finite number."));
        }
        let (origin, context, heap) = (self.origin, self.context, &cx.heap);
        // Node's is a `TypeError`, and `ErrorCode::OUT_OF_RANGE` makes a `RangeError`.
        Err(heap.type_error_with(
            format_args!("{origin}{context} is outside the expected range of 0 to {max}."),
            [(
                heap.create_latin1_atom_string(b"code"),
                heap.create_latin1_string(b"ERR_OUT_OF_RANGE").as_value(),
            )],
        ))
    }

    pub(super) fn unsigned_long(self, cx: &mut JsScope<'a>) -> Result<'a, u32> {
        self.unsigned(cx, u32::MAX)
    }

    fn unsigned_short(self, cx: &mut JsScope<'a>) -> Result<'a, u16> {
        Ok(self.unsigned(cx, u16::MAX.into())? as u16)
    }

    fn octet(self, cx: &mut JsScope<'a>) -> Result<'a, u8> {
        Ok(self.unsigned(cx, u8::MAX.into())? as u8)
    }

    fn enumeration<T>(
        self,
        cx: &mut JsScope<'a>,
        name: &str,
        from_name: fn(&bun_core::String) -> Option<T>,
    ) -> Result<'a, T> {
        let text = self.string(cx)?.view(&cx.heap)?;
        from_name(&text).ok_or_else(|| {
            let prefix = format!("{}{} '", self.origin, self.context);
            let suffix = format!("' is not a valid enum value of type {name}.");
            cx.heap.error_with_code_of_parts(
                ErrorCode::INVALID_ARG_VALUE,
                [
                    EncodedSlice::latin1(prefix.as_bytes()),
                    text.to_encoded_slice(),
                    EncodedSlice::latin1(suffix.as_bytes()),
                ],
            )
        })
    }

    pub(super) fn format(self, cx: &mut JsScope<'a>) -> Result<'a, KeyFormat> {
        self.enumeration(cx, "KeyFormat", KeyFormat::from_name)
    }

    fn sequence(
        self,
        cx: &mut JsScope<'a>,
        each: &mut dyn FnMut(&mut JsScope<'a>, IdlValue<'a, '_>) -> Result<'a, ()>,
    ) -> Result<'a, ()> {
        /// A sparse array is as long as it likes, and an iterator does not have to end.
        const MAX_ELEMENTS: usize = 1 << 16;
        let mut element = |cx: &mut JsScope<'a>, value, index| {
            if index == MAX_ELEMENTS {
                return Err(self.error(&cx.heap, "has too many elements."));
            }
            let (origin, context) = (self.origin, Context::Element(&self.context, index));
            let element = IdlValue {
                value,
                origin,
                context,
            };
            each(cx, element)
        };
        if self.is_parsed_json() {
            if let Some(array) = self.value.downcast::<JSArray>() {
                for index in 0..array.length() {
                    let value = JSObject::get_index(array.to_js(), cx.global(), index)?;
                    let value = JsLocal::new(&cx.heap, value);
                    element(cx, value, index as usize)?;
                }
                return Ok(());
            }
        } else if let Some(object) = self.value.downcast::<JSObject>()
            && let Some(method) = object.get(cx, BuiltinName::iterator)?.as_callable()
        {
            let mut index = 0;
            return Ok(object.try_for_each_with(cx, method, |cx, value| {
                element(cx, value, index).map_err(|error| error.into_js_error(cx.global()))?;
                index += 1;
                Ok(())
            })?);
        }
        Err(self.error(&cx.heap, "cannot be converted to sequence."))
    }

    pub(super) fn usages(self, cx: &mut JsScope<'a>) -> Result<'a, KeyUsages> {
        let mut usages = KeyUsages::empty();
        self.sequence(cx, &mut |cx, usage| {
            usages |= usage.enumeration(cx, "KeyUsage", KeyUsage::from_name)?;
            Ok(())
        })?;
        Ok(usages)
    }

    pub(super) fn key(self, heap: &JsHeap<'a>) -> Result<'a, WrapperGuard<'a, CryptoKey>> {
        (self.value.as_class_ref()).ok_or_else(|| self.error(heap, "is not of type CryptoKey."))
    }

    pub(super) fn is_buffer_source(self) -> bool {
        self.value.downcast::<JSArrayBufferView>().is_some()
            || (self.value.downcast::<JSArrayBuffer>()).is_some_and(|it| !it.is_shared())
    }

    /// Neither shared nor resizable.
    pub(super) fn buffer_source(self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, BufferSource>> {
        let (buffer, is_resizable) = if let Some(view) = self.value.downcast::<JSArrayBufferView>()
        {
            if view.is_shared() {
                let reason = "is a view on a SharedArrayBuffer, which is not allowed.";
                return Err(self.error(heap, reason));
            }
            (view.upcast(), view.is_resizable())
        } else if let Some(buffer) = self.value.downcast::<JSArrayBuffer>()
            && !buffer.is_shared()
        {
            (buffer.upcast(), buffer.max_byte_length().is_some())
        } else {
            let reason = "is not instance of ArrayBuffer, Buffer, TypedArray, or DataView.";
            return Err(self.error(heap, reason));
        };
        if is_resizable {
            let reason = "is backed by a resizable ArrayBuffer, which is not allowed.";
            return Err(self.error(heap, reason));
        }
        Ok(buffer)
    }

    fn uint8_array(self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, BufferSource>> {
        match self.value.to_js().js_type() {
            JSType::Uint8Array => self.buffer_source(heap),
            _ => Err(self.error(heap, "is not an Uint8Array object.")),
        }
    }

    pub(super) fn algorithm(self, cx: &mut JsScope<'a>) -> Result<'a, AlgorithmIdentifier<'a>> {
        match self.value.downcast() {
            Some(object) => Ok(AlgorithmIdentifier::Object(object)),
            None => self.string(cx).map(AlgorithmIdentifier::Name),
        }
    }

    fn member(
        &self,
        cx: &mut JsScope<'a>,
        key: &'static str,
    ) -> Result<'a, Option<IdlValue<'a, '_>>> {
        let value = match self.value.downcast::<JSObject>() {
            None => None,
            Some(object) if self.is_parsed_json() => {
                object.get_own(cx, EncodedSlice::latin1(key.as_bytes()))?
            }
            Some(object) => Some(object.get_named(cx, key)?),
        };
        Ok(value.filter(|it| !it.is_undefined()).map(|value| IdlValue {
            value,
            origin: self.origin,
            context: Context::Member(key, &self.context),
        }))
    }

    #[cold]
    fn missing_member(self, heap: &JsHeap<'a>, dictionary: Dictionary, key: &str) -> Error<'a> {
        let name = dictionary.name();
        self.error_with_code(
            heap,
            ErrorCode::MISSING_OPTION,
            &format_args!(
                "cannot be converted to '{name}' because '{key}' is required in '{name}'."
            ),
        )
    }

    fn check_dictionary(self, heap: &JsHeap<'a>) -> Result<'a, ()> {
        if self.value.is_undefined_or_null() || self.value.to_js().is_object() {
            return Ok(());
        }
        Err(self.error(heap, "cannot be converted to a dictionary"))
    }

    fn string_member(
        &self,
        cx: &mut JsScope<'a>,
        key: &'static str,
    ) -> Result<'a, Option<bun_core::String>> {
        (self.member(cx, key)?.map(|it| it.owned_string(cx))).transpose()
    }

    pub(super) fn json_web_key(self, cx: &mut JsScope<'a>) -> Result<'a, JsonWebKey> {
        self.check_dictionary(&cx.heap)?;
        Ok(JsonWebKey {
            alg: self.string_member(cx, "alg")?,
            crv: self.string_member(cx, "crv")?,
            d: self.string_member(cx, "d")?,
            dp: self.string_member(cx, "dp")?,
            dq: self.string_member(cx, "dq")?,
            e: self.string_member(cx, "e")?,
            ext: self.member(cx, "ext")?.map(IdlValue::boolean),
            k: self.string_member(cx, "k")?,
            key_ops: match self.member(cx, "key_ops")? {
                None => None,
                Some(operations) => {
                    let mut all = KeyOps::default();
                    operations.sequence(cx, &mut |cx, name| {
                        all.add(name.string(cx)?.as_value().to_wtf_string(cx)?);
                        Ok(())
                    })?;
                    Some(all)
                }
            },
            kty: self.string_member(cx, "kty")?,
            n: self.string_member(cx, "n")?,
            has_oth: match self.member(cx, "oth")? {
                None => false,
                Some(primes) => {
                    primes.sequence(cx, &mut |cx, prime| {
                        prime.check_dictionary(&cx.heap)?;
                        for key in ["d", "r", "t"] {
                            prime.string_member(cx, key)?;
                        }
                        Ok(())
                    })?;
                    true
                }
            },
            p: self.string_member(cx, "p")?,
            r#priv: self.string_member(cx, "priv")?,
            r#pub: self.string_member(cx, "pub")?,
            q: self.string_member(cx, "q")?,
            qi: self.string_member(cx, "qi")?,
            r#use: self.string_member(cx, "use")?,
            x: self.string_member(cx, "x")?,
            y: self.string_member(cx, "y")?,
        })
    }
}

/// https://w3c.github.io/webcrypto/#concept-parse-a-jwk
pub(super) fn parse_jwk<'a>(cx: &mut JsScope<'a>, utf8: &[u8]) -> Result<'a, JsonWebKey> {
    const MESSAGE: &str = "Invalid wrapped JWK key";
    fn parse<'a>(cx: &mut JsScope<'a>, utf8: &[u8]) -> Result<'a, JsonWebKey> {
        if !bun_core::strings::is_valid_utf8(utf8) {
            let message = format_args!("The encoded data was not valid for encoding utf-8");
            let code = ErrorCode::ENCODING_INVALID_ENCODED_DATA;
            return Err(cx.heap.error_with_code(code, message));
        }
        let json = bun_core::StringView::from_bytes(bun_core::strings::without_utf8_bom(utf8));
        let value = json.to_js_by_parse_json(cx.global());
        let value = value.map(|it| JsLocal::new(&cx.heap, it));
        // The message of the parser quotes the text.
        let Some(value) = catch_exception(cx, value.map_err(Error::from))? else {
            return Err(cx.heap.syntax_error(format_args!("Failed to parse JSON")));
        };
        IdlValue {
            value,
            origin: Origin::ParsedJson,
            context: Context::Value,
        }
        .json_web_key(cx)
    }
    let code = DOMExceptionCode::DataError;
    match parse(cx, utf8) {
        Ok(jwk) if jwk.kty.is_some() => Ok(jwk),
        Ok(_) => Err(cx.heap.dom_exception(code, format_args!("{MESSAGE}"))),
        Err(cause) => Err(dom_exception_with_cause(cx, code, MESSAGE, cause)),
    }
}

/// The arguments of a method of `SubtleCrypto`, from left to right.
pub(super) struct Arguments<'a> {
    method: &'static str,
    args: &'a [JsLocal<'a>],
    index: usize,
}

impl<'a> Arguments<'a> {
    pub(super) fn new(
        heap: &JsHeap<'a>,
        method: &'static str,
        args: &'a [JsLocal<'a>],
        required: usize,
    ) -> Result<'a, Self> {
        if args.len() >= required {
            return Ok(Self {
                method,
                args,
                index: 0,
            });
        }
        let (origin, present) = (Origin::Method(method), args.len());
        Err(heap.error_with_code(
            ErrorCode::MISSING_ARGS,
            format_args!("{origin}{required} arguments required, but only {present} present."),
        ))
    }

    pub(super) fn next(&mut self) -> IdlValue<'a, 'static> {
        let index = self.index;
        self.index += 1;
        IdlValue {
            value: (self.args.get(index).copied()).unwrap_or(JsLocal::UNDEFINED),
            origin: Origin::Method(self.method),
            context: Context::Argument(index),
        }
    }
}

// https://w3c.github.io/webcrypto/#algorithm-normalization

struct IdlDictionary<'a> {
    value: IdlValue<'a, 'static>,
    dictionary: Dictionary,
}

impl<'a> IdlDictionary<'a> {
    fn optional(
        &self,
        cx: &mut JsScope<'a>,
        key: &'static str,
    ) -> Result<'a, Option<IdlValue<'a, '_>>> {
        self.value.member(cx, key)
    }

    fn required(&self, cx: &mut JsScope<'a>, key: &'static str) -> Result<'a, IdlValue<'a, '_>> {
        (self.value.member(cx, key)?)
            .ok_or_else(|| self.value.missing_member(&cx.heap, self.dictionary, key))
    }

    fn buffer_source(
        &self,
        cx: &mut JsScope<'a>,
        key: &'static str,
    ) -> Result<'a, JsLocal<'a, BufferSource>> {
        self.required(cx, key)?.buffer_source(&cx.heap)
    }

    fn optional_buffer_source(
        &self,
        cx: &mut JsScope<'a>,
        key: &'static str,
    ) -> Result<'a, Option<JsLocal<'a, BufferSource>>> {
        (self.optional(cx, key)?.map(|it| it.buffer_source(&cx.heap))).transpose()
    }

    fn hash(&self, cx: &mut JsScope<'a>) -> Result<'a, AlgorithmIdentifier<'a>> {
        self.required(cx, "hash")?.algorithm(cx)
    }

    /// All members are read before a hash is normalized. That can run script, so buffers are copied last.
    fn to_params(&self, cx: &mut JsScope<'a>) -> Result<'a, Params> {
        let copy_optional = |heap: &JsHeap<'a>, buffer: Option<JsLocal<'a, BufferSource>>| {
            buffer.map_or_else(|| Ok(Vec::new()), |buffer| copy_bytes(heap, buffer))
        };
        Ok(match self.dictionary {
            Dictionary::Algorithm => Params::None,
            Dictionary::RsaHashedKeyGenParams => {
                let modulus_length = self.required(cx, "modulusLength")?.unsigned_long(cx)?;
                let exponent = (self.required(cx, "publicExponent")?).uint8_array(&cx.heap)?;
                Params::RsaKeyGen {
                    hash: self.hash(cx)?.normalize_hash(cx)?,
                    modulus_length,
                    public_exponent: copy_bytes(&cx.heap, exponent)?,
                }
            }
            Dictionary::RsaHashedImportParams | Dictionary::EcdsaParams => {
                Params::Hash(self.hash(cx)?.normalize_hash(cx)?)
            }
            Dictionary::RsaPssParams => Params::RsaPss {
                salt_length: self.required(cx, "saltLength")?.unsigned_long(cx)?,
            },
            Dictionary::RsaOaepParams => {
                let label = self.optional_buffer_source(cx, "label")?;
                Params::RsaOaep {
                    label: copy_optional(&cx.heap, label)?,
                }
            }
            Dictionary::EcKeyGenParams | Dictionary::EcKeyImportParams => {
                let name = self.required(cx, "namedCurve")?.string(cx)?;
                Params::NamedCurve(NamedCurve::from_name(
                    name.view(&cx.heap)?.to_encoded_slice(),
                ))
            }
            Dictionary::EcdhKeyDeriveParams => {
                let key = self.required(cx, "public")?.key(&cx.heap)?;
                Params::PublicKey(web::CryptoKey::clone(&key))
            }
            Dictionary::AesKeyGenParams | Dictionary::AesDerivedKeyParams => {
                Params::AesLength(self.required(cx, "length")?.unsigned_short(cx)?)
            }
            Dictionary::AesCtrParams => {
                let counter = self.buffer_source(cx, "counter")?;
                Params::AesCtr {
                    length: self.required(cx, "length")?.octet(cx)?,
                    counter: copy_bytes(&cx.heap, counter)?,
                }
            }
            Dictionary::AesCbcParams | Dictionary::AesCfbParams => {
                let iv = self.buffer_source(cx, "iv")?;
                Params::Iv(copy_bytes(&cx.heap, iv)?)
            }
            Dictionary::AeadParams => {
                let additional_data = self.optional_buffer_source(cx, "additionalData")?;
                let iv = self.buffer_source(cx, "iv")?;
                let tag_length = self.optional(cx, "tagLength")?;
                Params::Aead {
                    tag_length: tag_length.map(|it| it.octet(cx)).transpose()?,
                    additional_data: copy_optional(&cx.heap, additional_data)?,
                    iv: copy_bytes(&cx.heap, iv)?,
                }
            }
            Dictionary::HmacKeyGenParams | Dictionary::HmacImportParams => {
                let hash = self.hash(cx)?;
                let length = self.optional(cx, "length")?;
                let length = length.map(|it| it.unsigned_long(cx)).transpose()?;
                let hash = hash.normalize_hash(cx)?;
                match self.dictionary {
                    Dictionary::HmacKeyGenParams => Params::HmacKeyGen { hash, length },
                    _ => Params::HmacImport { hash, length },
                }
            }
            Dictionary::HkdfParams => {
                let hash = self.hash(cx)?;
                let (info, salt) = (
                    self.buffer_source(cx, "info")?,
                    self.buffer_source(cx, "salt")?,
                );
                Params::Hkdf {
                    hash: hash.normalize_hash(cx)?,
                    info: copy_bytes(&cx.heap, info)?,
                    salt: copy_bytes(&cx.heap, salt)?,
                }
            }
            Dictionary::Pbkdf2Params => {
                let hash = self.hash(cx)?;
                let iterations = self.required(cx, "iterations")?.unsigned_long(cx)?;
                let salt = self.buffer_source(cx, "salt")?;
                Params::Pbkdf2 {
                    hash: hash.normalize_hash(cx)?,
                    iterations,
                    salt: copy_bytes(&cx.heap, salt)?,
                }
            }
            Dictionary::ContextParams => {
                let context = self.optional_buffer_source(cx, "context")?;
                Params::Context(copy_optional(&cx.heap, context)?)
            }
        })
    }
}

impl<'a> AlgorithmIdentifier<'a> {
    fn to_dictionary(self, dictionary: Dictionary) -> IdlDictionary<'a> {
        let value = IdlValue {
            value: match self {
                Self::Object(object) => object.as_value(),
                Self::Name(_) => JsLocal::UNDEFINED,
            },
            origin: Origin::Normalizing,
            context: Context::PassedAlgorithm,
        };
        IdlDictionary { value, dictionary }
    }

    fn name(self, cx: &mut JsScope<'a>) -> Result<'a, JsLocal<'a, JSString>> {
        match self {
            Self::Name(name) => Ok(name),
            Self::Object(_) => {
                let members = self.to_dictionary(Dictionary::Algorithm);
                members.required(cx, "name")?.string(cx)
            }
        }
    }

    pub(super) fn try_normalize_hash(
        self,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, web::Result<HashAlgorithm>> {
        self.name(cx)?.lookup(&cx.heap, HashAlgorithm::from_name)
    }

    pub(super) fn normalize_hash(self, cx: &mut JsScope<'a>) -> Result<'a, HashAlgorithm> {
        self.try_normalize_hash(cx)?.map_js_err(cx)
    }

    fn try_normalize(
        self,
        cx: &mut JsScope<'a>,
        operation: Operation,
    ) -> Result<'a, web::Result<NormalizedAlgorithm>> {
        let name = self.name(cx)?;
        match name.lookup(&cx.heap, |name| Algorithm::from_name(name, operation))? {
            Ok((algorithm, dictionary)) => {
                let params = self.to_dictionary(dictionary).to_params(cx)?;
                Ok(Ok(NormalizedAlgorithm { algorithm, params }))
            }
            Err(error) => Ok(Err(error)),
        }
    }

    pub(super) fn normalize(
        self,
        cx: &mut JsScope<'a>,
        operation: Operation,
    ) -> Result<'a, NormalizedAlgorithm> {
        self.try_normalize(cx, operation)?.map_js_err(cx)
    }

    /// `None` where [`normalize`](Self::normalize) throws.
    pub(super) fn normalize_or_none(
        self,
        cx: &mut JsScope<'a>,
        operation: Operation,
    ) -> Result<'a, Option<NormalizedAlgorithm>> {
        let normalized = self.try_normalize(cx, operation);
        Ok(catch_exception(cx, normalized)?.and_then(|it| it.ok()))
    }
}
