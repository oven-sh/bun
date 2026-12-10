//! Node-compat error codes — generated from `src/jsc/bindings/ErrorCode.ts`.
//!
//! Mirrors C++ `Bun::ErrorCode` in `ErrorCode+List.h`. Discriminants MUST stay
//! index-aligned with the C++ `errors[]` table so `Bun__createErrorWithCode`
//! picks the correct ctor / name / code triple. The constants, `ERR_`-prefixed
//! aliases, `COUNT`, and `CODE_STR` table are emitted by
//! `src/codegen/generate-node-errors.ts` alongside the C++ headers, so the
//! three sides cannot drift.

#![allow(non_upper_case_globals)]

use core::fmt::Arguments;

use crate::{JSGlobalObject, JSPromise, JSValue, JsError};

type ErrorCodeInt = u16;

/// `Bun::ErrorCode` in C++.
#[repr(transparent)]
#[derive(Copy, Clone, Eq, PartialEq, Hash, Debug)]
pub struct ErrorCode(ErrorCodeInt);

// Generated from `src/jsc/bindings/ErrorCode.ts` alongside the C++
// `ErrorCode+List.h` / `ErrorCode+Data.h`. Provides:
//   impl ErrorCode { pub const <NAME>: ErrorCode; ...; pub const COUNT: u16; }
//   impl ErrorCode { pub const ERR_<NAME>: ErrorCode; ... }
//   static CODE_STR: [&str; ErrorCode::COUNT as usize]
include!(concat!(env!("BUN_CODEGEN_DIR"), "/ErrorCode.generated.rs"));

// Do NOT add constants here with discriminants ≥ Self::COUNT (e.g.
// `ERR_SYSTEM_ERROR`): `Bun__createErrorWithCode` indexes `errors[COUNT]`
// unchecked. Codes outside ErrorCode.ts go on `SystemError.code` as a literal.

impl ErrorCode {
    /// Node `error.code` string (e.g. `"ERR_INVALID_ARG_TYPE"`).
    #[inline]
    pub(crate) fn code_str(self) -> &'static str {
        CODE_STR
            .get(self.0 as usize)
            .copied()
            .unwrap_or("ERR_UNKNOWN")
    }

    /// Formats `args` into a `bun.String`, hands it to
    /// `Bun__createErrorWithCode`, and returns the constructed Error JSValue.
    /// The C++ side picks the ctor / `.name` / `.code` from `errors[self.0]`.
    #[cold]
    #[inline(never)]
    pub fn fmt(self, global: &JSGlobalObject, args: Arguments<'_>) -> JSValue {
        self.with_message(global, &bun_core::String::create_format(args))
    }

    /// As [`fmt`](Self::fmt), for a message that can hold an unpaired surrogate.
    #[cold]
    pub fn with_message(self, global: &JSGlobalObject, message: &bun_core::String) -> JSValue {
        Bun__createErrorWithCode(global, self, message)
    }

    /// `Error.throw(this, globalThis, fmt, args)` — `.fmt` then
    /// `globalThis.throwValue`.
    #[cold]
    #[inline(never)]
    pub fn throw(self, global: &JSGlobalObject, args: Arguments<'_>) -> JsError {
        global.throw_value(self.fmt(global, args))
    }
}

impl From<ErrorCode> for &'static str {
    #[inline]
    fn from(c: ErrorCode) -> &'static str {
        c.code_str()
    }
}

impl core::fmt::Display for ErrorCode {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.write_str(self.code_str())
    }
}

// safe fn: `JSGlobalObject` is an opaque `UnsafeCell`-backed ZST handle (`&` is
// ABI-identical to non-null `*mut`); `bun_core::String` is `#[repr(C)]` and
// the C++ side reads it in-place (clones the impl into a JSString); `ErrorCode`
// is a by-value `#[repr(u16)]` POD.
unsafe extern "C" {
    safe fn Bun__createErrorWithCode(
        global: &JSGlobalObject,
        code: ErrorCode,
        message: &bun_core::String,
    ) -> JSValue;
}

/// Pending error (code + format args).
/// Returned from `JSGlobalObject::err(code, args)` so callers can choose
/// `.throw()` / `.to_js()` / `.reject()` at the use site.
pub struct ErrorBuilder<'a> {
    pub global: &'a JSGlobalObject,
    pub(crate) code: ErrorCode,
    pub args: Arguments<'a>,
}

impl ErrorBuilder<'_> {
    /// Throw this error as a JS exception.
    #[inline]
    pub fn throw(self) -> JsError {
        self.code.throw(self.global, self.args)
    }

    /// Turn this into a JSValue (the constructed Error object).
    #[inline]
    pub fn to_js(self) -> JSValue {
        self.code.fmt(self.global, self.args)
    }

    /// Turn this into a `JSPromise` that is already rejected with the error.
    #[inline]
    pub fn reject(self) -> JSValue {
        let v = self.code.fmt(self.global, self.args);
        JSPromise::rejected_promise(self.global, v).to_js()
    }
}

// ported from: src/jsc/bindings/ErrorCode.ts
