//! `generatePrime()` and `checkPrime()`.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_boringssl_sys::{BigNum, ClearErrorOnReturn};
use bun_core::SensitiveBytes;
use bun_crypto::error::Errors;
use bun_crypto::prime;
use bun_jsc::bindgen::{JsLocal, JsScope, Result, to_js};
use bun_jsc::{ErrorCode, JSBigInt, JSValue};

use super::arguments::{
    as_buffer, error, library_error, member, operation_failed, optional_object,
    options_and_callback,
};
use super::key_object::create_big_int;
use super::task::{Answer, Task};

const NOT_GENERATED: &str = "could not generate prime";

/// `None` if BoringSSL refuses that many bytes. The error queue says so.
fn number<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>, name: &str) -> Result<'a, Option<BigNum>> {
    if let Some(buffer) = as_buffer(value) {
        return Ok(buffer.with_racy_bytes(&cx.heap, |it| BigNum::from_be_bytes(it)));
    }
    let Some(big_int) = value.downcast::<JSBigInt>() else {
        let expected =
            "of type bigint or an instance of ArrayBuffer, TypedArray, Buffer, or DataView";
        return Err(cx.invalid_arg_type(&name, expected, value));
    };
    if big_int.is_negative() {
        return Err(cx.out_of_range(&name, &">= 0", value));
    }
    let len = big_int.digits().len() * size_of::<u64>();
    let mut bytes = SensitiveBytes::try_with_capacity(len)?;
    bytes.append_with(len, |mut to| {
        big_int.digits().for_each(|it| to.append(&it.to_le_bytes()));
    });
    bytes.reverse();
    Ok(BigNum::from_be_bytes(&bytes[..]))
}

struct Check {
    candidate: BigNum,
    checks: i32,
}

impl Check {
    fn candidate<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, BigNum> {
        let _clear = ClearErrorOnReturn::enter();
        number(cx, value, "candidate")?.ok_or_else(|| library_error(cx, "BignumPointer"))
    }

    fn new<'a>(cx: &mut JsScope<'a>, candidate: BigNum, options: JsLocal<'a>) -> Result<'a, Self> {
        let options = optional_object(cx, options)?;
        let checks = member(cx, options, "checks")?;
        let checks = match checks.is_undefined() {
            true => 0,
            false => cx.validate_int32(checks, &"options.checks", 0)?,
        };
        Ok(Self { candidate, checks })
    }
}

impl Task for Check {
    type Outcome = Option<bool>;
    const NO_ERROR: JSValue = JSValue::UNDEFINED;

    fn run(self, go_on: &dyn Fn() -> bool) -> Option<bool> {
        prime::check(&self.candidate, self.checks, go_on)
    }

    fn to_js<'a>(outcome: Option<bool>, cx: &mut JsScope<'a>) -> Result<'a, Answer<'a>> {
        let heap = &cx.heap;
        match outcome {
            Some(is_prime) => Ok(to_js::bool(heap, is_prime)?.into()),
            None => Err(operation_failed(heap, "could not check prime")),
        }
    }
}

pub(crate) fn check_prime<'a>(
    cx: &mut JsScope<'a>,
    candidate: JsLocal<'a>,
    options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, ()> {
    let candidate = Check::candidate(cx, candidate)?;
    let (options, callback) = options_and_callback(options, callback);
    let callback = cx.validate_function(callback, &"callback")?;
    Check::new(cx, candidate, options)?.schedule(cx, callback);
    Ok(())
}

pub(crate) fn check_prime_sync<'a>(
    cx: &mut JsScope<'a>,
    candidate: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    let candidate = Check::candidate(cx, candidate)?;
    Ok(Check::new(cx, candidate, options)?.run_now(cx)?.0)
}

struct Generate {
    bits: i32,
    is_safe: bool,
    as_big_int: bool,
    add: Option<BigNum>,
    rem: Option<BigNum>,
}

impl Generate {
    fn new<'a>(cx: &mut JsScope<'a>, bits: i32, options: JsLocal<'a>) -> Result<'a, Self> {
        let options = optional_object(cx, options)?;
        let (safe, bigint) = (member(cx, options, "safe")?, member(cx, options, "bigint")?);
        let (add, rem) = (member(cx, options, "add")?, member(cx, options, "rem")?);
        let mut flag = |value: JsLocal<'a>, name: &str| match value.is_undefined() {
            true => Ok(false),
            false => cx.validate_boolean(value, &name),
        };
        let (is_safe, as_big_int) = (flag(safe, "options.safe")?, flag(bigint, "options.bigint")?);
        let _clear = ClearErrorOnReturn::enter();
        let mut number = |value: JsLocal<'a>, name| match value.is_undefined() {
            true => Ok(None),
            false => (number(cx, value, name)?.map(Some))
                .ok_or_else(|| operation_failed(&cx.heap, NOT_GENERATED)),
        };
        let (add, rem) = (number(add, "options.add")?, number(rem, "options.rem")?);
        match (&add, &rem) {
            (Some(add), _) if add.num_bits() > bits as u32 => Err(error(
                &cx.heap,
                ErrorCode::OUT_OF_RANGE,
                "invalid options.add",
            )),
            (Some(add), Some(rem)) if add.compare(rem).is_le() => Err(error(
                &cx.heap,
                ErrorCode::OUT_OF_RANGE,
                "invalid options.rem",
            )),
            _ => Ok(Self {
                bits,
                is_safe,
                as_big_int,
                add,
                rem,
            }),
        }
    }
}

impl Task for Generate {
    type Outcome = core::result::Result<(BigNum, bool), Errors>;
    const NO_ERROR: JSValue = JSValue::UNDEFINED;

    fn run(self, go_on: &dyn Fn() -> bool) -> Self::Outcome {
        let (add, rem) = (self.add.as_deref(), self.rem.as_deref());
        let prime = prime::generate(self.bits, self.is_safe, add, rem, go_on);
        Ok((prime.ok_or_else(Errors::take)?, self.as_big_int))
    }

    fn to_js<'a>(outcome: Self::Outcome, cx: &mut JsScope<'a>) -> Result<'a, Answer<'a>> {
        let heap = &cx.heap;
        match outcome {
            Ok((prime, true)) => (create_big_int(heap, &prime).map(Answer::from))
                .ok_or_else(|| operation_failed(heap, NOT_GENERATED)),
            Ok((prime, false)) => {
                let bytes = prime.to_be_bytes().ok_or(AllocError)?;
                Ok(heap.create_array_buffer_from_vec(bytes.into_vec())?.into())
            }
            Err(errors) if errors.is_empty() => Err(operation_failed(heap, NOT_GENERATED)),
            Err(errors) => Err(cx.crypto_error(&errors, NOT_GENERATED)),
        }
    }
}

pub(crate) fn generate_prime<'a>(
    cx: &mut JsScope<'a>,
    size: JsLocal<'a>,
    options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, ()> {
    let bits = cx.validate_int32(size, &"size", 1)?;
    let (options, callback) = options_and_callback(options, callback);
    let callback = cx.validate_function(callback, &"callback")?;
    Generate::new(cx, bits, options)?.schedule(cx, callback);
    Ok(())
}

pub(crate) fn generate_prime_sync<'a>(
    cx: &mut JsScope<'a>,
    size: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    let bits = cx.validate_int32(size, &"size", 1)?;
    Ok(Generate::new(cx, bits, options)?.run_now(cx)?.0)
}
