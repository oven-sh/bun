use core::fmt;
use core::ops::RangeInclusive;

use bun_jsc::{self as jsc, JSGlobalObject, JSValue, JsError, JsResult};

#[cold]
pub(crate) fn throw_err_invalid_arg_value(
    global_this: &JSGlobalObject,
    args: fmt::Arguments<'_>,
) -> JsError {
    global_this
        .err(jsc::ErrorCode::INVALID_ARG_VALUE, args)
        .throw()
}

#[cold]
pub(crate) fn throw_err_invalid_arg_type_with_message(
    global_this: &JSGlobalObject,
    args: fmt::Arguments<'_>,
) -> JsError {
    global_this
        .err(jsc::ErrorCode::INVALID_ARG_TYPE, args)
        .throw()
}

// Callers pass the
// already-formatted name as anything `Display`-able (e.g. `&str` or
// `format_args!(...)`) and we embed it via `{}`.
#[cold]
pub(crate) fn throw_err_invalid_arg_type(
    global_this: &JSGlobalObject,
    name: impl fmt::Display,
    expected_type: &str,
    value: JSValue,
) -> JsError {
    let actual_type = value.type_name(global_this);
    throw_err_invalid_arg_type_with_message(
        global_this,
        format_args!(
            "The \"{}\" property must be of type {}, got {}",
            name, expected_type, actual_type
        ),
    )
}

#[cold]
fn throw_range_error(global_this: &JSGlobalObject, args: fmt::Arguments<'_>) -> JsError {
    global_this.err(jsc::ErrorCode::OUT_OF_RANGE, args).throw()
}

#[inline]
fn throw_range_error_msg(
    global_this: &JSGlobalObject,
    value: f64,
    name: &str,
    msg: &[u8],
) -> JsError {
    global_this.throw_range_error(
        bun_core::fmt::NodeNumber(value),
        jsc::RangeErrorOptions {
            field_name: name.as_bytes(),
            msg,
            ..Default::default()
        },
    )
}

pub(crate) fn validate_integer(
    global_this: &JSGlobalObject,
    value: JSValue,
    name: &str,
    range: RangeInclusive<i64>,
) -> JsResult<i64> {
    if !value.is_number() {
        return Err(global_this.throw_invalid_argument_type_value(name, "number", value));
    }

    if !value.is_integer() {
        return Err(throw_range_error_msg(
            global_this,
            value.as_number(),
            name,
            b"an integer",
        ));
    }

    let (min, max) = range.into_inner();
    debug_assert!(
        min >= jsc::MIN_SAFE_INTEGER,
        "min must be greater than or equal to jsc::MIN_SAFE_INTEGER"
    );
    debug_assert!(
        max <= jsc::MAX_SAFE_INTEGER,
        "max must be less than or equal to jsc::MAX_SAFE_INTEGER"
    );

    let (min, max) = (min as f64, max as f64);

    let num = value.as_number();

    if num < min || num > max {
        let range = format!(">= {min} && <= {max}");
        return Err(throw_range_error_msg(
            global_this,
            num,
            name,
            range.as_bytes(),
        ));
    }

    Ok(num as i64)
}

pub(crate) fn validate_int32(
    global_this: &JSGlobalObject,
    value: JSValue,
    name: impl fmt::Display + Copy,
    range: RangeInclusive<i32>,
) -> JsResult<i32> {
    let (min, max) = range.into_inner();
    if !value.is_number() {
        return Err(throw_err_invalid_arg_type(
            global_this,
            name,
            "number",
            value,
        ));
    }
    let num = value.as_number();
    // Number.isInteger semantics like Node's validateInt32: -0 and integral doubles
    // outside the int52 range are integers; the range check below rejects out-of-range.
    if !num.is_finite() || num.fract() != 0.0 {
        let mut formatter = jsc::ConsoleObject::Formatter::new(global_this);
        return Err(throw_range_error(
            global_this,
            format_args!(
                "The value of \"{}\" is out of range. It must be an integer. Received {}",
                name,
                value.to_fmt(&mut formatter)
            ),
        ));
    }
    // Use floating point comparison here to ensure values out of i32 range get caught instead of clamp/truncated.
    if num < (min as f64) || num > (max as f64) {
        let mut formatter = jsc::ConsoleObject::Formatter::new(global_this);
        return Err(throw_range_error(
            global_this,
            format_args!(
                "The value of \"{}\" is out of range. It must be >= {} && <= {}. Received {}",
                name,
                min,
                max,
                value.to_fmt(&mut formatter)
            ),
        ));
    }
    Ok(num as i32)
}

pub(crate) fn validate_uint32(
    global_this: &JSGlobalObject,
    value: JSValue,
    name: impl fmt::Display + Copy,
    greater_than_zero: bool,
) -> JsResult<u32> {
    if !value.is_number() {
        return Err(throw_err_invalid_arg_type(
            global_this,
            name,
            "number",
            value,
        ));
    }
    let num = value.as_number();
    if !num.is_finite() || num.fract() != 0.0 {
        let mut formatter = jsc::ConsoleObject::Formatter::new(global_this);
        return Err(throw_range_error(
            global_this,
            format_args!(
                "The value of \"{}\" is out of range. It must be an integer. Received {}",
                name,
                value.to_fmt(&mut formatter)
            ),
        ));
    }
    let min: f64 = if greater_than_zero { 1.0 } else { 0.0 };
    let max: f64 = f64::from(u32::MAX);
    if num < min || num > max {
        let mut formatter = jsc::ConsoleObject::Formatter::new(global_this);
        return Err(throw_range_error(
            global_this,
            format_args!(
                "The value of \"{}\" is out of range. It must be >= {} && <= {}. Received {}",
                name,
                min,
                max,
                value.to_fmt(&mut formatter)
            ),
        ));
    }
    Ok(num as u32)
}

pub(crate) fn validate_string(
    global_this: &JSGlobalObject,
    value: JSValue,
    name: impl fmt::Display,
) -> JsResult<()> {
    if !value.is_string() {
        return Err(throw_err_invalid_arg_type(
            global_this,
            name,
            "string",
            value,
        ));
    }
    Ok(())
}

pub(crate) fn validate_boolean(
    global_this: &JSGlobalObject,
    value: JSValue,
    name: impl fmt::Display,
) -> JsResult<bool> {
    if !value.is_boolean() {
        return Err(throw_err_invalid_arg_type(
            global_this,
            name,
            "boolean",
            value,
        ));
    }
    Ok(value.as_boolean())
}

bitflags::bitflags! {
    #[derive(Clone, Copy, Default, PartialEq, Eq)]
    pub(crate) struct ValidateObjectOptions: u8 {
        const ALLOW_NULLABLE = 1 << 0;
        const ALLOW_ARRAY    = 1 << 1;
        const ALLOW_FUNCTION = 1 << 2;
    }
}

impl ValidateObjectOptions {
    #[inline]
    fn allow_nullable(self) -> bool {
        self.contains(Self::ALLOW_NULLABLE)
    }
    #[inline]
    fn allow_array(self) -> bool {
        self.contains(Self::ALLOW_ARRAY)
    }
    #[inline]
    fn allow_function(self) -> bool {
        self.contains(Self::ALLOW_FUNCTION)
    }
}

pub(crate) fn validate_object(
    global_this: &JSGlobalObject,
    value: JSValue,
    name: impl fmt::Display + Copy,
    options: ValidateObjectOptions,
) -> JsResult<()> {
    if !options.allow_nullable() && !options.allow_array() && !options.allow_function() {
        if value.is_null() || value.js_type().is_array() {
            return Err(throw_err_invalid_arg_type(
                global_this,
                name,
                "object",
                value,
            ));
        }

        if !value.is_object() {
            return Err(throw_err_invalid_arg_type(
                global_this,
                name,
                "object",
                value,
            ));
        }
    } else {
        if !options.allow_nullable() && value.is_null() {
            return Err(throw_err_invalid_arg_type(
                global_this,
                name,
                "object",
                value,
            ));
        }

        if !options.allow_array() && value.js_type().is_array() {
            return Err(throw_err_invalid_arg_type(
                global_this,
                name,
                "object",
                value,
            ));
        }

        if !value.is_object() && (!options.allow_function() || !value.js_type().is_function()) {
            return Err(throw_err_invalid_arg_type(
                global_this,
                name,
                "object",
                value,
            ));
        }
    }
    Ok(())
}

pub(crate) fn validate_function(
    global: &JSGlobalObject,
    name: &str,
    value: JSValue,
) -> JsResult<JSValue> {
    if !value.is_function() {
        return Err(global.throw_invalid_argument_type_value(name, "function", value));
    }
    Ok(value)
}
