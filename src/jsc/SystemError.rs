use core::ffi::c_int;
use core::fmt;

use bun_core::{CStrRef, EncodedSlice, String};

use crate::bindgen::{JsHeap, JsLocal};
use crate::js_object::Enumerable;
use crate::{BuiltinName, EncodedSliceJsc as _, JSGlobalObject, JSObject, JSPromise, JSValue};

#[repr(C)]
#[derive(Clone)]
#[cfg_attr(mordant, allow(stringly_error))] // The properties of the error that JavaScript sees.
pub struct SystemError {
    pub errno: c_int,
    /// label for errno
    pub code: bun_core::String,
    /// it is illegal to have an empty message
    pub message: bun_core::String,
    pub path: bun_core::String,
    pub syscall: bun_core::String,
    pub hostname: bun_core::String,
    /// MinInt = no file descriptor
    pub fd: c_int,
    pub dest: bun_core::String,
}

impl Default for SystemError {
    fn default() -> Self {
        Self {
            errno: 0,
            code: bun_core::String::default(),
            message: bun_core::String::default(),
            path: bun_core::String::default(),
            syscall: bun_core::String::default(),
            hostname: bun_core::String::default(),
            fd: c_int::MIN,
            dest: bun_core::String::default(),
        }
    }
}

/// Reshape the T1 `bun_sys::SystemError` into the `#[repr(C)]` extern layout
/// C++ reads. Data (T1) is split from the JSC bridge (T6) — this `From` is
/// the canonical layering seam.
impl From<bun_sys::SystemError> for SystemError {
    #[cold]
    #[inline(never)]
    fn from(e: bun_sys::SystemError) -> Self {
        let bun_sys::SystemError {
            errno,
            code,
            message,
            path,
            syscall,
            hostname,
            fd,
            dest,
        } = e;
        Self {
            errno: errno as c_int,
            code,
            message,
            path,
            syscall,
            hostname,
            fd: fd.unwrap_or(c_int::MIN),
            dest,
        }
    }
}

impl From<bun_sys::Error> for Box<SystemError> {
    #[cold]
    #[inline(never)]
    fn from(e: bun_sys::Error) -> Self {
        Box::new(e.to_system_error().into())
    }
}

// SAFETY (safe fn): `SystemError` is `#[repr(C)]` and read-only on the C++ side;
// `JSGlobalObject` is an opaque `UnsafeCell`-backed handle, so `&JSGlobalObject`
// is ABI-identical to a non-null `JSGlobalObject*` with write provenance.
unsafe extern "C" {
    safe fn SystemError__toErrorInstance(this: &SystemError, global: &JSGlobalObject) -> JSValue;
    safe fn SystemError__toTypeErrorInstance(
        this: &SystemError,
        global: &JSGlobalObject,
    ) -> JSValue;
    safe fn SystemError__toErrorInstanceWithInfoObject(
        this: &SystemError,
        global: &JSGlobalObject,
    ) -> JSValue;
}

impl SystemError {
    /// Converts to a JS `Error`, consuming `self`. C++ only borrows the string
    /// fields; `Drop` releases them when `self` goes out of scope. `.clone()`
    /// first when two `Error`s are genuinely wanted.
    pub fn to_error_instance(self, global: &JSGlobalObject) -> JSValue {
        SystemError__toErrorInstance(&self, global)
    }

    /// `to_error_instance` but as a JS `TypeError` (keeps `.code`/`.path`/...).
    pub fn to_type_error_instance(self, global: &JSGlobalObject) -> JSValue {
        SystemError__toTypeErrorInstance(&self, global)
    }

    /// Like `to_error_instance` but populates the error's stack trace with async
    /// frames from the given promise's await chain. Use when creating an error
    /// from native code at the top of the event loop (threadpool callback) to
    /// reject a promise — otherwise the error will have an empty stack.
    pub fn to_error_instance_with_async_stack(
        self,
        global: &JSGlobalObject,
        promise: &JSPromise,
    ) -> JSValue {
        let value = self.to_error_instance(global);
        value.attach_async_stack_from_promise(global, promise);
        value
    }

    /// This constructs the ERR_SYSTEM_ERROR error object, which has an `info`
    /// property containing the details of the system error:
    ///
    /// SystemError [ERR_SYSTEM_ERROR]: A system error occurred: {syscall} returned {errno} ({message})
    /// {
    ///     name: "ERR_SYSTEM_ERROR",
    ///     info: {
    ///         errno: -{errno},
    ///         code: {code},        // string
    ///         message: {message},  // string
    ///         syscall: {syscall},  // string
    ///     },
    ///     errno: -{errno},
    ///     syscall: {syscall},
    /// }
    ///
    /// Before using this function, consider if the Node.js API it is
    /// implementing follows this convention. It is exclusively used
    /// to match the error code that `node:os` throws.
    pub fn to_error_instance_with_info_object(self, global: &JSGlobalObject) -> JSValue {
        SystemError__toErrorInstanceWithInfoObject(&self, global)
    }
}

/// `uws.us_bun_verify_error_t.toJS` — wrap a uSockets handshake-verify error
/// as a JS `SystemError`.
///
/// LAYERING: lives here (not `bun_runtime::socket::uws_jsc`) so both
/// `bun_runtime` and `bun_sql_jsc` import the single canonical body — both
/// crates already depend on `bun_jsc` + `bun_uws`, and the body touches
/// nothing higher-tier.
pub fn verify_error_to_js(err: bun_uws::us_bun_verify_error_t, global: &JSGlobalObject) -> JSValue {
    let fallback = SystemError {
        code: String::clone_utf8(err.code_bytes()),
        message: String::create_format(format_args!("{err}")),
        ..Default::default()
    };

    let error = fallback.to_error_instance(global);
    if err.error_no == bun_uws::us_bun_verify_error_t::PROTOCOL_ERROR {
        let heap = JsHeap::from_global(global);
        let detail = JsLocal::new(heap, ssl_error_detail(err.ssl_error, global));
        if let Some(error) = JsLocal::new(heap, error).downcast::<JSObject>() {
            error.define(heap, BuiltinName::detail, detail, Enumerable::No);
        }
    }
    error
}

/// The fields of `ERR_error_string_n`, for `tlsHandshakeError` (internal/tls.ts).
fn ssl_error_detail(packed: u32, global: &JSGlobalObject) -> JSValue {
    use bun_boringssl::c;
    const ERR_LIB_SYS: u32 = 2;
    let (library, reason) = (packed >> 24, packed & 0xfff);
    let text = |text: CStrRef<'_>| EncodedSlice::utf8(text.to_cstr().to_bytes()).to_js(global);
    let number = |kind: &str, number: u32| {
        EncodedSlice::utf8(format!("{kind}({number})").as_bytes()).to_js(global)
    };
    // Number 0 has a text but no symbol, and so has an errno.
    let has_text = match library {
        ERR_LIB_SYS => reason < 127,
        _ => reason == 0 || c::ERR_reason_symbol_name(packed).is_some(),
    };
    let reason = match has_text {
        // SAFETY: `text` copies it.
        true => text(unsafe { c::ERR_reason_error_string(packed) }),
        false => number("reason", reason),
    };
    let library = match library == 0 || c::ERR_lib_symbol_name(packed).is_some() {
        true => text(c::ERR_lib_error_string(packed)),
        false => number("lib", library),
    };
    let detail = JSValue::create_empty_object(global, 3);
    detail.put(global, b"library", library);
    detail.put(global, b"function", text(c::ERR_func_error_string(packed)));
    detail.put(global, b"reason", reason);
    detail
}

impl fmt::Display for SystemError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Note: `bun_core::pretty_fmt!` expands color tags in the format
        // string at compile time for both the colored and uncolored variants;
        // the runtime ANSI-support check selects between them via if/else.
        if !self.path.is_empty() {
            // TODO: remove this hardcoding
            if bun_core::Output::enable_ansi_colors_stderr() {
                write!(
                    f,
                    // bun.Output.prettyFmt("<r><red>{f}<r><d>:<r> <b>{f}<r>: {f} <d>({f}())<r>", true)
                    bun_core::pretty_fmt!("<r><red>{}<r><d>:<r> <b>{}<r>: {} <d>({}())<r>", true),
                    self.code, self.path, self.message, self.syscall,
                )
            } else {
                write!(
                    f,
                    bun_core::pretty_fmt!("<r><red>{}<r><d>:<r> <b>{}<r>: {} <d>({}())<r>", false),
                    self.code, self.path, self.message, self.syscall,
                )
            }
        } else {
            // TODO: remove this hardcoding
            if bun_core::Output::enable_ansi_colors_stderr() {
                write!(
                    f,
                    // bun.Output.prettyFmt("<r><red>{f}<r><d>:<r> {f} <d>({f}())<r>", true)
                    bun_core::pretty_fmt!("<r><red>{}<r><d>:<r> {} <d>({}())<r>", true),
                    self.code, self.message, self.syscall,
                )
            } else {
                write!(
                    f,
                    bun_core::pretty_fmt!("<r><red>{}<r><d>:<r> {} <d>({}())<r>", false),
                    self.code, self.message, self.syscall,
                )
            }
        }
    }
}
