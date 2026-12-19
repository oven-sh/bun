//! `generatePrime()` and `checkPrime()`.

#![forbid(unsafe_code)]

use core::fmt::Display;

use bun_alloc::AllocError;
use bun_boringssl_sys::{ClearErrorOnReturn, OwnedBignum, PrimeKind};
use bun_core::SensitiveBytes;
use bun_crypto::{CryptoErrorStore, prime};
use bun_jsc::bindgen::{JsLocal, JsScope, Result};
use bun_jsc::{ErrorCode, JSBigInt, JSValue};

use super::crypto_job::{CryptoJob, JobResult};
use super::util::{
    bignum_to_big_int, crypto_error_or_operation_failed, get_named_or_undefined,
    normalize_options_and_callback, operation_failed, take_crypto_error_or,
};

const GENERATE_FAILED: &str = "could not generate prime";
const EXPECTED_BIGINT_OR_BUFFER_SOURCE: &str =
    "of type bigint or an instance of ArrayBuffer, TypedArray, Buffer, or DataView";

/// From a BigInt or a buffer. `None` if BoringSSL refuses that many bytes, with the reason in the error queue.
fn bignum_from_js<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    name: &dyn Display,
) -> Result<'a, Option<OwnedBignum>> {
    if let Some(buffer) = value.as_buffer_source() {
        return Ok(buffer.with_racy_bytes(&cx.heap, |it| OwnedBignum::from_be_bytes(it)));
    }
    let Some(big_int) = value.downcast::<JSBigInt>() else {
        return Err(cx.invalid_arg_type(name, EXPECTED_BIGINT_OR_BUFFER_SOURCE, value));
    };
    if big_int.is_negative() {
        return Err(cx.out_of_range(name, &">= 0", value));
    }
    let len = big_int.digits().len() * size_of::<u64>();
    let mut bytes = SensitiveBytes::try_with_capacity(len)?;
    bytes.append_with(len, |mut out| {
        big_int
            .digits()
            .for_each(|it| out.append(&it.to_le_bytes()));
    });
    Ok(OwnedBignum::from_le_bytes(&bytes))
}

struct CheckPrimeJob {
    candidate: OwnedBignum,
    checks: i32,
}

impl CheckPrimeJob {
    fn parse_candidate<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, OwnedBignum> {
        let _clear = ClearErrorOnReturn::new();
        // https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/src/crypto/crypto_random.cc#L200
        (bignum_from_js(cx, value, &"candidate")?)
            .ok_or_else(|| take_crypto_error_or(cx, "BignumPointer"))
    }

    fn from_options<'a>(
        cx: &mut JsScope<'a>,
        candidate: OwnedBignum,
        options: JsLocal<'a>,
    ) -> Result<'a, Self> {
        let options = cx.validate_optional_object(options, &"options")?;
        let checks = get_named_or_undefined(cx, options, "checks")?;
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
    const ERR_ON_SUCCESS: JSValue = JSValue::UNDEFINED;

    fn run(self, should_continue: &dyn Fn() -> bool) -> Option<bool> {
        prime::is_prime(&self.candidate, self.checks, should_continue)
    }

    fn encode_output<'a>(cx: &mut JsScope<'a>, output: Option<bool>) -> Result<'a, JobResult<'a>> {
        match output {
            Some(is_prime) => Ok(JsLocal::boolean(is_prime).into()),
            None => Err(operation_failed(&cx.heap, "could not check prime")),
        }
    }
}

pub(crate) fn check_prime<'a>(
    cx: &mut JsScope<'a>,
    candidate: JsLocal<'a>,
    options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, ()> {
    let candidate = CheckPrimeJob::parse_candidate(cx, candidate)?;
    let (options, callback) = normalize_options_and_callback(cx, options, callback)?;
    CheckPrimeJob::from_options(cx, candidate, options)?.schedule(cx, callback);
    Ok(())
}

pub(crate) fn check_prime_sync<'a>(
    cx: &mut JsScope<'a>,
    candidate: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    let candidate = CheckPrimeJob::parse_candidate(cx, candidate)?;
    Ok(CheckPrimeJob::from_options(cx, candidate, options)?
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
    fn from_options<'a>(cx: &mut JsScope<'a>, bits: i32, options: JsLocal<'a>) -> Result<'a, Self> {
        let options = cx.validate_optional_object(options, &"options")?;
        let safe = get_named_or_undefined(cx, options, "safe")?;
        let bigint = get_named_or_undefined(cx, options, "bigint")?;
        let add = get_named_or_undefined(cx, options, "add")?;
        let rem = get_named_or_undefined(cx, options, "rem")?;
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
        let mut parse_optional_bignum = |value: JsLocal<'a>, name: &dyn Display| {
            if value.is_undefined() {
                return Ok(None);
            }
            if value.as_buffer_source().is_some_and(|it| it.is_detached()) {
                return Err(cx.invalid_arg_type(name, EXPECTED_BIGINT_OR_BUFFER_SOURCE, value));
            }
            (bignum_from_js(cx, value, name)?.map(Some))
                .ok_or_else(|| operation_failed(&cx.heap, GENERATE_FAILED))
        };
        let add = parse_optional_bignum(add, &"options.add")?;
        let rem = parse_optional_bignum(rem, &"options.rem")?;
        match (&add, &rem) {
            (Some(add), _) if add.num_bits() > bits as u32 => Err(cx
                .heap
                .error_with_code(ErrorCode::OUT_OF_RANGE, format_args!("invalid options.add"))),
            (Some(add), Some(rem)) if add.cmp(rem).is_le() => Err(cx
                .heap
                .error_with_code(ErrorCode::OUT_OF_RANGE, format_args!("invalid options.rem"))),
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
    type Output = core::result::Result<(OwnedBignum, PrimeFormat), CryptoErrorStore>;
    const ERR_ON_SUCCESS: JSValue = JSValue::UNDEFINED;

    fn run(self, should_continue: &dyn Fn() -> bool) -> Self::Output {
        let (add, rem) = (self.add.as_deref(), self.rem.as_deref());
        let generated = prime::generate(self.bits, self.kind, add, rem, should_continue);
        Ok((
            generated.ok_or_else(CryptoErrorStore::capture)?,
            self.format,
        ))
    }

    fn encode_output<'a>(cx: &mut JsScope<'a>, output: Self::Output) -> Result<'a, JobResult<'a>> {
        let heap = &cx.heap;
        match output {
            Ok((prime, PrimeFormat::BigInt)) => {
                let big_int = bignum_to_big_int(heap, &prime);
                Ok((big_int.ok_or_else(|| operation_failed(heap, GENERATE_FAILED))?).into())
            }
            Ok((prime, PrimeFormat::ArrayBuffer)) => {
                let bytes = prime.to_be_bytes().ok_or(AllocError)?;
                Ok(heap
                    .create_array_buffer_from_vec(bytes.into_vec_without_zeroing())?
                    .into())
            }
            Err(errors) => Err(crypto_error_or_operation_failed(
                cx,
                &errors,
                GENERATE_FAILED,
            )),
        }
    }
}

pub(crate) fn generate_prime<'a>(
    cx: &mut JsScope<'a>,
    size: JsLocal<'a>,
    options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, ()> {
    let bits = cx.validate_int32(size, &"size", 1..)?;
    let (options, callback) = normalize_options_and_callback(cx, options, callback)?;
    GeneratePrimeJob::from_options(cx, bits, options)?.schedule(cx, callback);
    Ok(())
}

pub(crate) fn generate_prime_sync<'a>(
    cx: &mut JsScope<'a>,
    size: JsLocal<'a>,
    options: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    let bits = cx.validate_int32(size, &"size", 1..)?;
    Ok(GeneratePrimeJob::from_options(cx, bits, options)?
        .run_sync(cx)?
        .value)
}
