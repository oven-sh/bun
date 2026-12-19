//! lib/internal/validators.js of Node, and the errors about arguments of lib/internal/errors.js, for bodies that have a `JsScope`.
#![forbid(unsafe_code)]

use core::fmt::Display;
use core::ops::{RangeFrom, RangeInclusive};

use bun_core::EncodedSlice;

use crate::bindgen::{Callable, Error, JsLocal, JsScope, Result};
use crate::{ErrorCode, JSArray, JSGlobalObject, JSObject, JSString, JSValue, JsResult};

fn argument_or_property(name: &str) -> &'static str {
    if bun_core::strings::contains_char(name.as_bytes(), b'.') {
        "property"
    } else {
        "argument"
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

    /// `must_be` is like "of type string" or "an instance of Buffer".
    #[cold]
    pub fn invalid_arg_type(
        &mut self,
        name: &dyn Display,
        must_be: &str,
        value: JsLocal<'a>,
    ) -> Error<'a> {
        let name = name.to_string();
        let message = format!(
            "The \"{name}\" {} must be {must_be}",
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
        let describe = JSGlobalObject::inspect_for_out_of_range_message;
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
        (value.to_js().get_boolean())
            .ok_or_else(|| self.invalid_arg_type(name, "of type boolean", value))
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

    /// `None` for `undefined`.
    #[inline]
    fn validate_optional<T>(
        &mut self,
        value: JsLocal<'a>,
        name: &dyn Display,
        validate: impl FnOnce(&mut Self, JsLocal<'a>, &dyn Display) -> Result<'a, T>,
    ) -> Result<'a, Option<T>> {
        if value.is_undefined() {
            return Ok(None);
        }
        validate(self, value, name).map(Some)
    }

    #[inline]
    pub fn validate_optional_string(
        &mut self,
        value: JsLocal<'a>,
        name: &dyn Display,
    ) -> Result<'a, Option<JsLocal<'a, JSString>>> {
        self.validate_optional(value, name, Self::validate_string)
    }

    #[inline]
    pub fn validate_optional_function(
        &mut self,
        value: JsLocal<'a>,
        name: &dyn Display,
    ) -> Result<'a, Option<JsLocal<'a, Callable>>> {
        self.validate_optional(value, name, Self::validate_function)
    }

    #[inline]
    pub fn validate_optional_object(
        &mut self,
        value: JsLocal<'a>,
        name: &dyn Display,
    ) -> Result<'a, Option<JsLocal<'a, JSObject>>> {
        self.validate_optional(value, name, Self::validate_object)
    }

    #[inline]
    pub fn validate_optional_uint32(
        &mut self,
        value: JsLocal<'a>,
        name: &dyn Display,
    ) -> Result<'a, Option<u32>> {
        self.validate_optional(value, name, Self::validate_uint32)
    }
}
