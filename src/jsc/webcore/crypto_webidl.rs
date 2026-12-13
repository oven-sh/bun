//! Converts JavaScript values to `bun_crypto::web` and its errors back, with the messages of Node's lib/internal/webidl.js.

use core::fmt::{self, Display};

use bun_core::{EncodedSlice, RacyBytes, SensitiveBytes};
use bun_crypto::ec::NamedCurve;
use bun_crypto::web::{
    self, Algorithm, Cause, DictionaryType, ErrorKind, HashAlgorithm, JsonWebKey, KeyFormat,
    KeyOps, KeyUsage, KeyUsages, NormalizedAlgorithm, Operation, Params,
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
fn into_error<'a>(cx: &mut JsScope<'a>, error: web::Error) -> Error<'a> {
    let (heap, message) = (&cx.heap, &*error.message);
    let error_with_code =
        |code, message: &str| heap.error_with_code(code, format_args!("{message}"));
    let code = match error.kind {
        ErrorKind::NotSupportedError => DOMExceptionCode::NotSupportedError,
        ErrorKind::SyntaxError => DOMExceptionCode::SyntaxError,
        ErrorKind::InvalidAccessError => DOMExceptionCode::InvalidAccessError,
        ErrorKind::DataError => DOMExceptionCode::DataError,
        ErrorKind::OperationError => DOMExceptionCode::OperationError,
        ErrorKind::InvalidArgValue => {
            return error_with_code(ErrorCode::INVALID_ARG_VALUE, message);
        }
    };
    let cause = match error.cause {
        None => return heap.dom_exception(code, format_args!("{message}")),
        Some(Cause::Openssl(error)) => cx.crypto_error(&error.queue, error.default_message),
        Some(Cause::OperationFailed(reason)) => {
            error_with_code(ErrorCode::CRYPTO_OPERATION_FAILED, reason)
        }
        Some(Cause::InvalidJwk(reason)) => error_with_code(ErrorCode::CRYPTO_INVALID_JWK, reason),
        Some(Cause::InvalidKeyData) => {
            error_with_code(ErrorCode::INVALID_ARG_VALUE, "Invalid key data")
        }
    };
    dom_exception_with_cause(cx, code, message, cause)
}

pub(super) trait MapWebError<T> {
    fn map_web_err<'a>(self, cx: &mut JsScope<'a>) -> Result<'a, T>;
}

impl<T> MapWebError<T> for web::Result<T> {
    #[inline]
    fn map_web_err<'a>(self, cx: &mut JsScope<'a>) -> Result<'a, T> {
        self.map_err(|error| into_error(cx, error))
    }
}

/// `None` for a caught exception. A termination still propagates.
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
enum ValueSource {
    Method(&'static str),
    Normalization,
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

impl Display for ValueSource {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Method(name) => write!(f, "Failed to execute '{name}' on 'SubtleCrypto': "),
            Self::Normalization => f.write_str("Failed to normalize algorithm: "),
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
            Self::Member(key, parent) => write!(f, "{key} in {parent}"),
            Self::Element(parent, index) => write!(f, "{parent}[{index}]"),
        }
    }
}

#[derive(Clone, Copy)]
pub(super) struct IdlValue<'a, 'p> {
    pub(super) value: JsLocal<'a>,
    source: ValueSource,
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

pub(super) fn copy_sensitive_bytes<'a>(
    heap: &JsHeap<'a>,
    buffer: JsLocal<'a, BufferSource>,
) -> Result<'a, SensitiveBytes> {
    copy_bytes(heap, buffer).map(Into::into)
}

impl<'a> IdlValue<'a, '_> {
    pub(super) fn for_key_object(value: JsLocal<'a>) -> Self {
        let (source, context) = (ValueSource::KeyObject, Context::Value);
        Self {
            value,
            source,
            context,
        }
    }

    fn is_parsed_json(self) -> bool {
        matches!(self.source, ValueSource::ParsedJson)
    }

    #[cold]
    fn error_with_code(
        self,
        heap: &JsHeap<'a>,
        code: ErrorCode,
        reason: &dyn Display,
    ) -> Error<'a> {
        let (source, context) = (self.source, self.context);
        heap.error_with_code(code, format_args!("{source}{context} {reason}"))
    }

    #[cold]
    fn invalid_arg_type(self, heap: &JsHeap<'a>, reason: &str) -> Error<'a> {
        self.error_with_code(heap, ErrorCode::INVALID_ARG_TYPE, &reason)
    }

    pub(super) fn to_boolean(self) -> bool {
        self.value.to_boolean()
    }

    pub(super) fn to_dom_string(self, cx: &mut JsScope<'a>) -> Result<'a, JsLocal<'a, JSString>> {
        if let Some(string) = self.value.as_string() {
            return Ok(string);
        }
        if self.value.to_js().is_symbol() {
            return Err(
                self.invalid_arg_type(&cx.heap, "is a Symbol and cannot be converted to a string.")
            );
        }
        if self.is_parsed_json() && self.value.to_js().is_object() {
            let message = format_args!("Cannot convert object to primitive value");
            return Err(cx.heap.type_error(message));
        }
        Ok(self.value.to_string(cx)?)
    }

    fn to_owned_string(self, cx: &mut JsScope<'a>) -> Result<'a, bun_core::String> {
        let string = self.to_dom_string(cx)?.to_js();
        Ok(bun_core::String::from_js(string, cx.global())?)
    }

    /// With `[EnforceRange]`.
    fn convert_to_int(self, cx: &mut JsScope<'a>, max: u32) -> Result<'a, u32> {
        let value = self.value.to_js();
        if value.is_big_int() {
            return Err(
                self.invalid_arg_type(&cx.heap, "is a BigInt and cannot be converted to a number.")
            );
        }
        if value.is_symbol() {
            return Err(
                self.invalid_arg_type(&cx.heap, "is a Symbol and cannot be converted to a number.")
            );
        }
        let number = value.to_number(cx.global())?.trunc();
        if (0.0..=f64::from(max)).contains(&number) {
            return Ok(number as u32);
        }
        if !number.is_finite() {
            return Err(self.invalid_arg_type(&cx.heap, "is not a finite number."));
        }
        let (source, context, heap) = (self.source, self.context, &cx.heap);
        // Node's is a `TypeError`, and `ErrorCode::OUT_OF_RANGE` makes a `RangeError`.
        Err(heap.type_error_with(
            format_args!("{source}{context} is outside the expected range of 0 to {max}."),
            [(
                heap.create_latin1_atom_string(b"code"),
                heap.create_latin1_string(b"ERR_OUT_OF_RANGE").as_value(),
            )],
        ))
    }

    pub(super) fn to_unsigned_long(self, cx: &mut JsScope<'a>) -> Result<'a, u32> {
        self.convert_to_int(cx, u32::MAX)
    }

    fn to_unsigned_short(self, cx: &mut JsScope<'a>) -> Result<'a, u16> {
        Ok(self.convert_to_int(cx, u16::MAX.into())? as u16)
    }

    fn to_octet(self, cx: &mut JsScope<'a>) -> Result<'a, u8> {
        Ok(self.convert_to_int(cx, u8::MAX.into())? as u8)
    }

    fn to_enumeration<T>(
        self,
        cx: &mut JsScope<'a>,
        name: &str,
        from_name: fn(&bun_core::String) -> Option<T>,
    ) -> Result<'a, T> {
        let text = self.to_dom_string(cx)?.view(&cx.heap)?;
        from_name(&text).ok_or_else(|| {
            let prefix = format!("{}{} '", self.source, self.context);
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

    pub(super) fn to_key_format(self, cx: &mut JsScope<'a>) -> Result<'a, KeyFormat> {
        self.to_enumeration(cx, "KeyFormat", KeyFormat::from_name)
    }

    fn for_each_element(
        self,
        cx: &mut JsScope<'a>,
        f: &mut dyn FnMut(&mut JsScope<'a>, IdlValue<'a, '_>) -> Result<'a, ()>,
    ) -> Result<'a, ()> {
        /// A sparse array can have any length, and an iterator may never end.
        const MAX_ELEMENTS: usize = 1 << 16;
        let mut visit = |cx: &mut JsScope<'a>, value, index| {
            if index == MAX_ELEMENTS {
                return Err(self.invalid_arg_type(&cx.heap, "has too many elements."));
            }
            let (source, context) = (self.source, Context::Element(&self.context, index));
            let element = IdlValue {
                value,
                source,
                context,
            };
            f(cx, element)
        };
        if self.is_parsed_json() {
            if let Some(array) = self.value.downcast::<JSArray>() {
                for index in 0..array.length() {
                    let value = JSObject::get_index(array.to_js(), cx.global(), index)?;
                    let value = JsLocal::new(&cx.heap, value);
                    visit(cx, value, index as usize)?;
                }
                return Ok(());
            }
        } else if let Some(object) = self.value.downcast::<JSObject>()
            && let Some(method) = object.get(cx, BuiltinName::iterator)?.as_callable()
        {
            let mut index = 0;
            return Ok(object.try_for_each_with(cx, method, |cx, value| {
                visit(cx, value, index).map_err(|error| error.into_js_error(cx.global()))?;
                index += 1;
                Ok(())
            })?);
        }
        Err(self.invalid_arg_type(&cx.heap, "cannot be converted to sequence."))
    }

    pub(super) fn to_key_usages(self, cx: &mut JsScope<'a>) -> Result<'a, KeyUsages> {
        let mut usages = KeyUsages::empty();
        self.for_each_element(cx, &mut |cx, usage| {
            usages |= usage.to_enumeration(cx, "KeyUsage", KeyUsage::from_name)?;
            Ok(())
        })?;
        Ok(usages)
    }

    pub(super) fn to_crypto_key(
        self,
        heap: &JsHeap<'a>,
    ) -> Result<'a, WrapperGuard<'a, CryptoKey>> {
        (self.value.as_class_ref())
            .ok_or_else(|| self.invalid_arg_type(heap, "is not of type CryptoKey."))
    }

    pub(super) fn is_buffer_source(self) -> bool {
        self.value.downcast::<JSArrayBufferView>().is_some()
            || (self.value.downcast::<JSArrayBuffer>()).is_some_and(|it| !it.is_shared())
    }

    /// Neither shared nor resizable.
    pub(super) fn to_buffer_source(
        self,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, BufferSource>> {
        let (buffer, is_resizable) = if let Some(view) = self.value.downcast::<JSArrayBufferView>()
        {
            if view.is_shared() {
                let reason = "is a view on a SharedArrayBuffer, which is not allowed.";
                return Err(self.invalid_arg_type(heap, reason));
            }
            (view.upcast(), view.is_resizable())
        } else if let Some(buffer) = self.value.downcast::<JSArrayBuffer>()
            && !buffer.is_shared()
        {
            (buffer.upcast(), buffer.max_byte_length().is_some())
        } else {
            let reason = "is not instance of ArrayBuffer, Buffer, TypedArray, or DataView.";
            return Err(self.invalid_arg_type(heap, reason));
        };
        if is_resizable {
            let reason = "is backed by a resizable ArrayBuffer, which is not allowed.";
            return Err(self.invalid_arg_type(heap, reason));
        }
        Ok(buffer)
    }

    fn to_uint8_array(self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, BufferSource>> {
        match self.value.to_js().js_type() {
            JSType::Uint8Array => self.to_buffer_source(heap),
            _ => Err(self.invalid_arg_type(heap, "is not an Uint8Array object.")),
        }
    }

    pub(super) fn to_algorithm_identifier(
        self,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, AlgorithmIdentifier<'a>> {
        match self.value.downcast() {
            Some(object) => Ok(AlgorithmIdentifier::Object(object)),
            None => self.to_dom_string(cx).map(AlgorithmIdentifier::Name),
        }
    }

    fn get_member(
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
            source: self.source,
            context: Context::Member(key, &self.context),
        }))
    }

    #[cold]
    fn missing_member(
        self,
        heap: &JsHeap<'a>,
        dictionary_type: DictionaryType,
        key: &str,
    ) -> Error<'a> {
        let name = dictionary_type.name();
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
        Err(self.invalid_arg_type(heap, "cannot be converted to a dictionary"))
    }

    fn get_string_member(
        &self,
        cx: &mut JsScope<'a>,
        key: &'static str,
    ) -> Result<'a, Option<bun_core::String>> {
        (self.get_member(cx, key)?.map(|it| it.to_owned_string(cx))).transpose()
    }

    pub(super) fn to_json_web_key(self, cx: &mut JsScope<'a>) -> Result<'a, JsonWebKey> {
        self.check_dictionary(&cx.heap)?;
        Ok(JsonWebKey {
            alg: self.get_string_member(cx, "alg")?,
            crv: self.get_string_member(cx, "crv")?,
            d: self.get_string_member(cx, "d")?,
            dp: self.get_string_member(cx, "dp")?,
            dq: self.get_string_member(cx, "dq")?,
            e: self.get_string_member(cx, "e")?,
            ext: self.get_member(cx, "ext")?.map(IdlValue::to_boolean),
            k: self.get_string_member(cx, "k")?,
            key_ops: match self.get_member(cx, "key_ops")? {
                None => None,
                Some(value) => {
                    let mut key_ops = KeyOps::default();
                    value.for_each_element(cx, &mut |cx, name| {
                        key_ops.add(name.to_dom_string(cx)?.as_value().to_wtf_string(cx)?);
                        Ok(())
                    })?;
                    Some(key_ops)
                }
            },
            kty: self.get_string_member(cx, "kty")?,
            n: self.get_string_member(cx, "n")?,
            has_oth: match self.get_member(cx, "oth")? {
                None => false,
                Some(primes) => {
                    primes.for_each_element(cx, &mut |cx, prime| {
                        prime.check_dictionary(&cx.heap)?;
                        for key in ["d", "r", "t"] {
                            prime.get_string_member(cx, key)?;
                        }
                        Ok(())
                    })?;
                    true
                }
            },
            p: self.get_string_member(cx, "p")?,
            r#priv: self.get_string_member(cx, "priv")?,
            r#pub: self.get_string_member(cx, "pub")?,
            q: self.get_string_member(cx, "q")?,
            qi: self.get_string_member(cx, "qi")?,
            r#use: self.get_string_member(cx, "use")?,
            x: self.get_string_member(cx, "x")?,
            y: self.get_string_member(cx, "y")?,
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
        // The parser's own message would quote key material.
        let Some(value) = catch_exception(cx, value.map_err(Error::from))? else {
            return Err(cx.heap.syntax_error(format_args!("Failed to parse JSON")));
        };
        IdlValue {
            value,
            source: ValueSource::ParsedJson,
            context: Context::Value,
        }
        .to_json_web_key(cx)
    }
    let code = DOMExceptionCode::DataError;
    match parse(cx, utf8) {
        Ok(jwk) if jwk.kty.is_some() => Ok(jwk),
        Ok(_) => Err(cx.heap.dom_exception(code, format_args!("{MESSAGE}"))),
        Err(cause) => Err(dom_exception_with_cause(cx, code, MESSAGE, cause)),
    }
}

/// The arguments of a method of `SubtleCrypto`, from left to right.
pub(super) struct ArgumentReader<'a> {
    method: &'static str,
    args: &'a [JsLocal<'a>],
    index: usize,
}

impl<'a> ArgumentReader<'a> {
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
        let (source, present) = (ValueSource::Method(method), args.len());
        Err(heap.error_with_code(
            ErrorCode::MISSING_ARGS,
            format_args!("{source}{required} arguments required, but only {present} present."),
        ))
    }

    pub(super) fn next(&mut self) -> IdlValue<'a, 'static> {
        let index = self.index;
        self.index += 1;
        IdlValue {
            value: (self.args.get(index).copied()).unwrap_or(JsLocal::UNDEFINED),
            source: ValueSource::Method(self.method),
            context: Context::Argument(index),
        }
    }
}

// https://w3c.github.io/webcrypto/#algorithm-normalization

struct IdlDictionary<'a> {
    value: IdlValue<'a, 'static>,
    dictionary_type: DictionaryType,
}

impl<'a> IdlDictionary<'a> {
    fn optional_member(
        &self,
        cx: &mut JsScope<'a>,
        key: &'static str,
    ) -> Result<'a, Option<IdlValue<'a, '_>>> {
        self.value.get_member(cx, key)
    }

    fn required_member(
        &self,
        cx: &mut JsScope<'a>,
        key: &'static str,
    ) -> Result<'a, IdlValue<'a, '_>> {
        (self.value.get_member(cx, key)?).ok_or_else(|| {
            self.value
                .missing_member(&cx.heap, self.dictionary_type, key)
        })
    }

    fn required_buffer_source(
        &self,
        cx: &mut JsScope<'a>,
        key: &'static str,
    ) -> Result<'a, JsLocal<'a, BufferSource>> {
        self.required_member(cx, key)?.to_buffer_source(&cx.heap)
    }

    fn optional_buffer_source(
        &self,
        cx: &mut JsScope<'a>,
        key: &'static str,
    ) -> Result<'a, Option<JsLocal<'a, BufferSource>>> {
        (self
            .optional_member(cx, key)?
            .map(|it| it.to_buffer_source(&cx.heap)))
        .transpose()
    }

    fn hash(&self, cx: &mut JsScope<'a>) -> Result<'a, AlgorithmIdentifier<'a>> {
        self.required_member(cx, "hash")?
            .to_algorithm_identifier(cx)
    }

    /// All members are read before a hash is normalized. That can run script, so buffers are copied last.
    fn to_params(&self, cx: &mut JsScope<'a>) -> Result<'a, Params> {
        let copy_optional = |heap: &JsHeap<'a>, buffer: Option<JsLocal<'a, BufferSource>>| {
            buffer.map_or_else(|| Ok(Vec::new()), |buffer| copy_bytes(heap, buffer))
        };
        Ok(match self.dictionary_type {
            DictionaryType::Algorithm => Params::None,
            DictionaryType::RsaHashedKeyGenParams => {
                let modulus_length = self
                    .required_member(cx, "modulusLength")?
                    .to_unsigned_long(cx)?;
                let exponent =
                    (self.required_member(cx, "publicExponent")?).to_uint8_array(&cx.heap)?;
                Params::RsaKeyGen {
                    hash: self.hash(cx)?.normalize_hash(cx)?,
                    modulus_length,
                    public_exponent: copy_bytes(&cx.heap, exponent)?,
                }
            }
            DictionaryType::RsaHashedImportParams | DictionaryType::EcdsaParams => {
                Params::Hash(self.hash(cx)?.normalize_hash(cx)?)
            }
            DictionaryType::RsaPssParams => Params::RsaPss {
                salt_length: self
                    .required_member(cx, "saltLength")?
                    .to_unsigned_long(cx)?,
            },
            DictionaryType::RsaOaepParams => {
                let label = self.optional_buffer_source(cx, "label")?;
                Params::RsaOaep {
                    label: copy_optional(&cx.heap, label)?,
                }
            }
            DictionaryType::EcKeyGenParams | DictionaryType::EcKeyImportParams => {
                let name = self.required_member(cx, "namedCurve")?.to_dom_string(cx)?;
                Params::NamedCurve(NamedCurve::from_name(
                    name.view(&cx.heap)?.to_encoded_slice(),
                ))
            }
            DictionaryType::EcdhKeyDeriveParams => {
                let key = self
                    .required_member(cx, "public")?
                    .to_crypto_key(&cx.heap)?;
                Params::PublicKey(web::CryptoKey::clone(&key))
            }
            DictionaryType::AesKeyGenParams | DictionaryType::AesDerivedKeyParams => {
                Params::AesLength(self.required_member(cx, "length")?.to_unsigned_short(cx)?)
            }
            DictionaryType::AesCtrParams => {
                let counter = self.required_buffer_source(cx, "counter")?;
                Params::AesCtr {
                    length: self.required_member(cx, "length")?.to_octet(cx)?,
                    counter: copy_bytes(&cx.heap, counter)?,
                }
            }
            DictionaryType::AesCbcParams | DictionaryType::AesCfbParams => {
                let iv = self.required_buffer_source(cx, "iv")?;
                Params::Iv(copy_bytes(&cx.heap, iv)?)
            }
            DictionaryType::AeadParams => {
                let additional_data = self.optional_buffer_source(cx, "additionalData")?;
                let iv = self.required_buffer_source(cx, "iv")?;
                let tag_length = self.optional_member(cx, "tagLength")?;
                Params::Aead {
                    tag_length: tag_length.map(|it| it.to_octet(cx)).transpose()?,
                    additional_data: copy_optional(&cx.heap, additional_data)?,
                    iv: copy_bytes(&cx.heap, iv)?,
                }
            }
            DictionaryType::HmacKeyGenParams | DictionaryType::HmacImportParams => {
                let hash = self.hash(cx)?;
                let length = self.optional_member(cx, "length")?;
                let length = length.map(|it| it.to_unsigned_long(cx)).transpose()?;
                let hash = hash.normalize_hash(cx)?;
                match self.dictionary_type {
                    DictionaryType::HmacKeyGenParams => Params::HmacKeyGen { hash, length },
                    _ => Params::HmacImport { hash, length },
                }
            }
            DictionaryType::HkdfParams => {
                let hash = self.hash(cx)?;
                let (info, salt) = (
                    self.required_buffer_source(cx, "info")?,
                    self.required_buffer_source(cx, "salt")?,
                );
                Params::Hkdf {
                    hash: hash.normalize_hash(cx)?,
                    info: copy_bytes(&cx.heap, info)?,
                    salt: copy_bytes(&cx.heap, salt)?,
                }
            }
            DictionaryType::Pbkdf2Params => {
                let hash = self.hash(cx)?;
                let iterations = self
                    .required_member(cx, "iterations")?
                    .to_unsigned_long(cx)?;
                let salt = self.required_buffer_source(cx, "salt")?;
                Params::Pbkdf2 {
                    hash: hash.normalize_hash(cx)?,
                    iterations,
                    salt: copy_bytes(&cx.heap, salt)?,
                }
            }
            DictionaryType::ContextParams => {
                let context = self.optional_buffer_source(cx, "context")?;
                Params::Context(copy_optional(&cx.heap, context)?)
            }
        })
    }
}

impl<'a> AlgorithmIdentifier<'a> {
    fn to_dictionary(self, dictionary_type: DictionaryType) -> IdlDictionary<'a> {
        let value = IdlValue {
            value: match self {
                Self::Object(object) => object.as_value(),
                Self::Name(_) => JsLocal::UNDEFINED,
            },
            source: ValueSource::Normalization,
            context: Context::PassedAlgorithm,
        };
        IdlDictionary {
            value,
            dictionary_type,
        }
    }

    fn name(self, cx: &mut JsScope<'a>) -> Result<'a, JsLocal<'a, JSString>> {
        match self {
            Self::Name(name) => Ok(name),
            Self::Object(_) => {
                let dictionary = self.to_dictionary(DictionaryType::Algorithm);
                dictionary.required_member(cx, "name")?.to_dom_string(cx)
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
        self.try_normalize_hash(cx)?.map_web_err(cx)
    }

    fn try_normalize(
        self,
        cx: &mut JsScope<'a>,
        operation: Operation,
    ) -> Result<'a, web::Result<NormalizedAlgorithm>> {
        let name = self.name(cx)?;
        match name.lookup(&cx.heap, |name| Algorithm::lookup(name, operation))? {
            Ok((algorithm, dictionary_type)) => {
                let params = self.to_dictionary(dictionary_type).to_params(cx)?;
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
        self.try_normalize(cx, operation)?.map_web_err(cx)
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
