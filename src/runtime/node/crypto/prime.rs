//! `generatePrime()` and `checkPrime()`.

#![forbid(unsafe_code)]

use bun_alloc::AllocError;
use bun_boringssl_sys::{ClearErrorOnReturn, OwnedBignum, PrimeKind};
use bun_crypto::{ErrorQueue, prime};
use bun_jsc::bindgen::{JsLocal, JsScope, Result, to_js};
use bun_jsc::{ErrorCode, JSValue};

use super::crypto_job::{CallbackArgs, CryptoJob};
use super::util::{
    BIGNUM_TYPES, bignum_from_js, bignum_to_big_int, crypto_error_or_operation_failed,
    error_with_code, get_option, operation_failed, take_callback, take_crypto_error_or,
    validate_options,
};

const GENERATE_FAILED: &str = "could not generate prime";

struct CheckPrimeJob {
    candidate: OwnedBignum,
    checks: i32,
}

impl CheckPrimeJob {
    fn parse_candidate<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, OwnedBignum> {
        let _clear = ClearErrorOnReturn::new();
        // https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/src/crypto/crypto_random.cc#L200
        (bignum_from_js(cx, value, "candidate")?)
            .ok_or_else(|| take_crypto_error_or(cx, "BignumPointer"))
    }

    fn from_js<'a>(
        cx: &mut JsScope<'a>,
        candidate: OwnedBignum,
        options: JsLocal<'a>,
    ) -> Result<'a, Self> {
        let options = validate_options(cx, options)?;
        let checks = get_option(cx, options, "checks")?;
        let checks = if checks.is_undefined() {
            0
        } else {
            cx.validate_int32(checks, &"options.checks", 0..)?
        };
        Ok(Self { candidate, checks })
    }
}

impl CryptoJob for CheckPrimeJob {
    type Output = Option<bool>;
    const NO_ERROR: JSValue = JSValue::UNDEFINED;

    fn run(self, should_continue: &dyn Fn() -> bool) -> Option<bool> {
        prime::check(&self.candidate, self.checks, should_continue)
    }

    fn output_into_js<'a>(
        output: Option<bool>,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, CallbackArgs<'a>> {
        let heap = &cx.heap;
        match output {
            Some(is_prime) => Ok(to_js::bool(heap, is_prime)?.into()),
            None => Err(operation_failed(heap, "could not check prime")),
        }
    }
}

pub(crate) fn check_prime<'a>(
    cx: &mut JsScope<'a>,
    candidate: JsLocal<'a>,
    mut options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, ()> {
    let candidate = CheckPrimeJob::parse_candidate(cx, candidate)?;
    let callback = take_callback(cx, &mut options, callback)?;
    CheckPrimeJob::from_js(cx, candidate, options)?.schedule(cx, callback);
    Ok(())
}

pub(crate) fn check_prime_sync<'a>(
    cx: &mut JsScope<'a>,
    candidate: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    let candidate = CheckPrimeJob::parse_candidate(cx, candidate)?;
    Ok(CheckPrimeJob::from_js(cx, candidate, options)?
        .run_sync(cx)?
        .value)
}

enum PrimeFormat {
    BigInt,
    ArrayBuffer,
}

struct GeneratePrimeJob {
    bits: i32,
    kind: PrimeKind,
    format: PrimeFormat,
    add: Option<OwnedBignum>,
    rem: Option<OwnedBignum>,
}

impl GeneratePrimeJob {
    fn from_js<'a>(cx: &mut JsScope<'a>, bits: i32, options: JsLocal<'a>) -> Result<'a, Self> {
        let options = validate_options(cx, options)?;
        let safe = get_option(cx, options, "safe")?;
        let bigint = get_option(cx, options, "bigint")?;
        let add = get_option(cx, options, "add")?;
        let rem = get_option(cx, options, "rem")?;
        let kind = if !safe.is_undefined() && cx.validate_boolean(safe, &"options.safe")? {
            PrimeKind::Safe
        } else {
            PrimeKind::Any
        };
        let format = if !bigint.is_undefined() && cx.validate_boolean(bigint, &"options.bigint")? {
            PrimeFormat::BigInt
        } else {
            PrimeFormat::ArrayBuffer
        };
        let _clear = ClearErrorOnReturn::new();
        let mut parse_optional_bignum = |value: JsLocal<'a>, name| {
            if value.is_undefined() {
                return Ok(None);
            }
            if value.as_buffer_source().is_some_and(|it| it.is_detached()) {
                return Err(cx.invalid_arg_type(&name, BIGNUM_TYPES, value));
            }
            (bignum_from_js(cx, value, name)?.map(Some))
                .ok_or_else(|| operation_failed(&cx.heap, GENERATE_FAILED))
        };
        let add = parse_optional_bignum(add, "options.add")?;
        let rem = parse_optional_bignum(rem, "options.rem")?;
        match (&add, &rem) {
            (Some(add), _) if add.num_bits() > bits as u32 => Err(error_with_code(
                &cx.heap,
                ErrorCode::OUT_OF_RANGE,
                "invalid options.add",
            )),
            (Some(add), Some(rem)) if add.cmp(rem).is_le() => Err(error_with_code(
                &cx.heap,
                ErrorCode::OUT_OF_RANGE,
                "invalid options.rem",
            )),
            _ => Ok(Self {
                bits,
                kind,
                format,
                add,
                rem,
            }),
        }
    }
}

impl CryptoJob for GeneratePrimeJob {
    type Output = core::result::Result<(OwnedBignum, PrimeFormat), ErrorQueue>;
    const NO_ERROR: JSValue = JSValue::UNDEFINED;

    fn run(self, should_continue: &dyn Fn() -> bool) -> Self::Output {
        let (add, rem) = (self.add.as_deref(), self.rem.as_deref());
        let prime = prime::generate(self.bits, self.kind, add, rem, should_continue);
        Ok((prime.ok_or_else(ErrorQueue::take)?, self.format))
    }

    fn output_into_js<'a>(
        output: Self::Output,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, CallbackArgs<'a>> {
        let heap = &cx.heap;
        match output {
            Ok((prime, PrimeFormat::BigInt)) => (bignum_to_big_int(heap, &prime)
                .map(CallbackArgs::from))
            .ok_or_else(|| operation_failed(heap, GENERATE_FAILED)),
            Ok((prime, PrimeFormat::ArrayBuffer)) => {
                let bytes = prime.to_be_bytes().ok_or(AllocError)?;
                Ok(heap.create_array_buffer_from_vec(bytes.into_vec())?.into())
            }
            Err(queue) => Err(crypto_error_or_operation_failed(
                cx,
                &queue,
                GENERATE_FAILED,
            )),
        }
    }
}

pub(crate) fn generate_prime<'a>(
    cx: &mut JsScope<'a>,
    size: JsLocal<'a>,
    mut options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, ()> {
    let bits = cx.validate_int32(size, &"size", 1..)?;
    let callback = take_callback(cx, &mut options, callback)?;
    GeneratePrimeJob::from_js(cx, bits, options)?.schedule(cx, callback);
    Ok(())
}

pub(crate) fn generate_prime_sync<'a>(
    cx: &mut JsScope<'a>,
    size: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    let bits = cx.validate_int32(size, &"size", 1..)?;
    Ok(GeneratePrimeJob::from_js(cx, bits, options)?
        .run_sync(cx)?
        .value)
}
