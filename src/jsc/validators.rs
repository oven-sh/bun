//! lib/internal/validators.js of Node, and the errors about arguments of lib/internal/errors.js.
#![forbid(unsafe_code)]

use core::fmt::Display;
use core::ops::{RangeFrom, RangeInclusive};

use bun_core::EncodedSlice;

use crate::bindgen::{Callable, Error, JsHeap, JsLocal, JsScope, Result};
use crate::{ErrorCode, JSArray, JSGlobalObject, JSObject, JSString, JSValue, JsResult};

fn argument_or_property(name: &str) -> &'static str {
    if bun_core::strings::contains_char(name.as_bytes(), b'.') {
        "property"
    } else {
        "argument"
    }
}

impl<'a> JsHeap<'a> {
    /// Does not abort when `string` has the maximum length.
    #[cold]
    pub fn error_with_string(
        &self,
        code: ErrorCode,
        prefix: &str,
        string: JsLocal<'a, JSString>,
        suffix: &str,
    ) -> Error<'a> {
        let [prefix, suffix] = [prefix, suffix].map(|it| EncodedSlice::latin1(it.as_bytes()));
        match string.view(self) {
            Ok(string) => {
                self.error_with_code_of_parts(code, [prefix, string.to_encoded_slice(), suffix])
            }
            Err(error) => error,
        }
    }
}

impl<'a> JsScope<'a> {
    fn error_with_received(
        &mut self,
        code: ErrorCode,
        message: &str,
        value: JsLocal<'a>,
        describe: fn(&JSGlobalObject, JSValue) -> JsResult<bun_core::String>,
    ) -> Error<'a> {
        match describe(self.global(), value.to_js()) {
            Ok(received) => self.heap.error_with_code_of_parts(
                code,
                [
                    EncodedSlice::latin1(message.as_bytes()),
                    EncodedSlice::latin1(b". Received "),
                    received.to_encoded_slice(),
                ],
            ),
            Err(error) => error.into(),
        }
    }

    /// Appends `value` to `message`, formatted like `%s` in `util.format()`.
    #[cold]
    pub fn error_with_value(
        &mut self,
        code: ErrorCode,
        message: &str,
        value: JsLocal<'a>,
    ) -> Error<'a> {
        if let Some(text) = value.as_string() {
            return self.heap.error_with_string(code, message, text, "");
        }
        let message = EncodedSlice::latin1(message.as_bytes());
        match JSGlobalObject::inspect_for_error_message(self.global(), value.to_js()) {
            Ok(text) => {
                (self.heap).error_with_code_of_parts(code, [message, text.to_encoded_slice()])
            }
            Err(error) => error.into(),
        }
    }

    /// `expected` is what follows "must be", like "of type string" or "an instance of Buffer".
    #[cold]
    pub fn invalid_arg_type(
        &mut self,
        name: &dyn Display,
        expected: &str,
        value: JsLocal<'a>,
    ) -> Error<'a> {
        let name = name.to_string();
        let message = format!(
            "The \"{name}\" {} must be {expected}",
            argument_or_property(&name)
        );
        let describe = JSGlobalObject::determine_specific_type;
        self.error_with_received(ErrorCode::INVALID_ARG_TYPE, &message, value, describe)
    }

    #[cold]
    pub fn invalid_arg_value(&mut self, name: &dyn Display, value: JsLocal<'a>) -> Error<'a> {
        self.invalid_arg_value_with_reason(name, value, &"is invalid")
    }

    #[cold]
    pub fn invalid_arg_value_with_reason(
        &mut self,
        name: &dyn Display,
        value: JsLocal<'a>,
        reason: &dyn Display,
    ) -> Error<'a> {
        let name = name.to_string();
        let message = format!("The {} '{name}' {reason}", argument_or_property(&name));
        let describe = JSGlobalObject::inspect_for_error_message;
        self.error_with_received(ErrorCode::INVALID_ARG_VALUE, &message, value, describe)
    }

    #[cold]
    pub fn out_of_range(
        &mut self,
        name: &dyn Display,
        range: &dyn Display,
        value: JsLocal<'a>,
    ) -> Error<'a> {
        let message = format!("The value of \"{name}\" is out of range. It must be {range}");
        let describe = JSGlobalObject::inspect_for_out_of_range;
        self.error_with_received(ErrorCode::OUT_OF_RANGE, &message, value, describe)
    }

    #[inline]
    pub fn validate_string(
        &mut self,
        value: JsLocal<'a>,
        name: &dyn Display,
    ) -> Result<'a, JsLocal<'a, JSString>> {
        (value.as_string()).ok_or_else(|| self.invalid_arg_type(name, "of type string", value))
    }

    #[inline]
    pub fn validate_function(
        &mut self,
        value: JsLocal<'a>,
        name: &dyn Display,
    ) -> Result<'a, JsLocal<'a, Callable>> {
        (value.as_callable()).ok_or_else(|| self.invalid_arg_type(name, "of type function", value))
    }

    #[inline]
    pub fn validate_boolean(&mut self, value: JsLocal<'a>, name: &dyn Display) -> Result<'a, bool> {
        if !value.to_js().is_boolean() {
            return Err(self.invalid_arg_type(name, "of type boolean", value));
        }
        Ok(value.to_js().as_boolean())
    }

    /// Neither an array nor a function.
    pub fn validate_object(
        &mut self,
        value: JsLocal<'a>,
        name: &dyn Display,
    ) -> Result<'a, JsLocal<'a, JSObject>> {
        let is_array = JSArray::is_array(self.global(), value.to_js())?;
        match value.as_non_callable_object() {
            Some(object) if !is_array => Ok(object),
            _ => Err(self.invalid_arg_type(name, "of type object", value)),
        }
    }

    /// The bounds are safe integers.
    pub fn validate_integer(
        &mut self,
        value: JsLocal<'a>,
        name: &dyn Display,
        range: RangeInclusive<i64>,
    ) -> Result<'a, i64> {
        let Some(number) = value.to_js().get_number() else {
            return Err(self.invalid_arg_type(name, "of type number", value));
        };
        // The fraction of NaN and of the infinities is NaN.
        if number.fract() != 0.0 {
            return Err(self.out_of_range(name, &"an integer", value));
        }
        if !range.contains(&(number as i64)) {
            let (min, max) = range.into_inner();
            return Err(self.out_of_range(name, &format_args!(">= {min} && <= {max}"), value));
        }
        Ok(number as i64)
    }

    #[inline]
    pub fn validate_int32(
        &mut self,
        value: JsLocal<'a>,
        name: &dyn Display,
        range: RangeFrom<i32>,
    ) -> Result<'a, i32> {
        let range = range.start.into()..=i32::MAX.into();
        Ok(self.validate_integer(value, name, range)? as i32)
    }

    #[inline]
    pub fn validate_uint32(&mut self, value: JsLocal<'a>, name: &dyn Display) -> Result<'a, u32> {
        Ok(self.validate_integer(value, name, 0..=u32::MAX.into())? as u32)
    }
}
