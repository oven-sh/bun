//! lib/internal/validators.js of Node, and the errors about arguments of lib/internal/errors.js.
#![forbid(unsafe_code)]

use core::fmt::Display;
use core::ops::RangeInclusive;

use bun_core::EncodedSlice;

use crate::bindgen::{Callable, Error, JsLocal, JsScope, Result};
use crate::{ErrorCode, JSGlobalObject, JSObject, JSString, JSValue, JsResult};

fn kind_of(name: &str) -> &'static str {
    match bun_core::strings::contains_char(name.as_bytes(), b'.') {
        true => "property",
        false => "argument",
    }
}

impl<'a> JsScope<'a> {
    fn error_about(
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

    /// A message that ends in `%s`.
    #[cold]
    pub fn error_ending_in(
        &mut self,
        code: ErrorCode,
        message: &str,
        value: JsLocal<'a>,
    ) -> Error<'a> {
        let message = EncodedSlice::latin1(message.as_bytes());
        if let Some(text) = value.as_string() {
            return match text.view(&self.heap) {
                Ok(text) => {
                    (self.heap).error_with_code_of_parts(code, [message, text.to_encoded_slice()])
                }
                Err(error) => error,
            };
        }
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
        let message = format!("The \"{name}\" {} must be {expected}", kind_of(&name));
        let describe = JSGlobalObject::determine_specific_type;
        self.error_about(ErrorCode::INVALID_ARG_TYPE, &message, value, describe)
    }

    #[cold]
    pub fn invalid_arg_value(&mut self, name: &dyn Display, value: JsLocal<'a>) -> Error<'a> {
        self.invalid_arg_value_because(name, value, &"is invalid")
    }

    #[cold]
    pub fn invalid_arg_value_because(
        &mut self,
        name: &dyn Display,
        value: JsLocal<'a>,
        reason: &dyn Display,
    ) -> Error<'a> {
        let name = name.to_string();
        let message = format!("The {} '{name}' {reason}", kind_of(&name));
        let describe = JSGlobalObject::inspect_for_error_message;
        self.error_about(ErrorCode::INVALID_ARG_VALUE, &message, value, describe)
    }

    #[cold]
    pub fn out_of_range(
        &mut self,
        name: &dyn Display,
        range: &dyn Display,
        value: JsLocal<'a>,
    ) -> Error<'a> {
        let message = format!("The value of \"{name}\" is out of range. It must be {range}");
        let describe = JSGlobalObject::describe_out_of_range;
        self.error_about(ErrorCode::OUT_OF_RANGE, &message, value, describe)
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
        match value.to_js().is_boolean() {
            true => Ok(!value.is_false()),
            false => Err(self.invalid_arg_type(name, "of type boolean", value)),
        }
    }

    /// Neither an array nor a function.
    pub fn validate_object(
        &mut self,
        value: JsLocal<'a>,
        name: &dyn Display,
    ) -> Result<'a, JsLocal<'a, JSObject>> {
        let is_array = self.is_array(value)?;
        match value.downcast() {
            Some(object) if !is_array && value.as_callable().is_none() => Ok(object),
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
        min: i32,
    ) -> Result<'a, i32> {
        let range = min.into()..=i32::MAX.into();
        Ok(self.validate_integer(value, name, range)? as i32)
    }

    #[inline]
    pub fn validate_uint32(&mut self, value: JsLocal<'a>, name: &dyn Display) -> Result<'a, u32> {
        Ok(self.validate_integer(value, name, 0..=u32::MAX.into())? as u32)
    }
}
