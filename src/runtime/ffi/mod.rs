//! `Bun.FFI` / `bun:ffi`.
//!
//! `ABIType` (CType) enum and formatters live in `abi_type`; the `FFI`/
//! `Function` structs, dlopen data path, JSC host-fn entry
//! points, and the full TinyCC compile bodies (`CompileC`,
//! `Function::compile`, `cc`/`linkSymbols`/`callback`) live in `ffi_body`
//! on top of `bun_tcc_sys::State`.

// ─── implementation modules ──────────────────────────────────────────────────

#[path = "ffi_body.rs"]
mod ffi_body;

#[path = "FFIObject.rs"]
pub(crate) mod ffi_object_draft;

// Canonical name (re-exported by `runtime::api`
// as `FFIObject`); the module itself still lives under the draft name because
// `api/BunObject.rs` references `crate::ffi::ffi_object_draft::getter`.

// ─── DOMCall slowpath C-ABI exports ──────────────────────────────────────────
// The C++ DOMJIT side expects a `<class>__<fn>__slowpath` export with
// signature `slowpath(global, this, args_ptr, args_len)`. The bodies live in
// `ffi_object_draft::reader::*` / `ffi_object_draft::ptr`;
// these shims are the exported wrappers.
mod dom_call_slowpath {
    use super::ffi_object_draft as ffi_object;
    use crate::jsc::{JSGlobalObject, JSValue};

    macro_rules! dom_call_slowpath {
        ($( $sym:ident => $target:path ),* $(,)?) => {$(
            #[unsafe(no_mangle)]
            #[bun_jsc::host_call]
            pub(crate) fn $sym(
                global: *mut JSGlobalObject,
                this_value: JSValue,
                arguments_ptr: *const JSValue,
                arguments_len: usize,
            ) -> JSValue {
                // SAFETY: C++ DOMJIT slowpath caller passes a live global and a
                // valid `[JSValue; arguments_len]` span (ZigGeneratedCode.cpp).
                let (global, arguments) = unsafe {
                    (&*global, core::slice::from_raw_parts(arguments_ptr, arguments_len))
                };
                bun_jsc::to_js_host_call(global, move || $target(global, this_value, arguments))
            }
        )*};
    }

    dom_call_slowpath! {
        Reader__u8__slowpath     => ffi_object::reader::u8,
        Reader__u16__slowpath    => ffi_object::reader::u16,
        Reader__u32__slowpath    => ffi_object::reader::u32,
        Reader__ptr__slowpath    => ffi_object::reader::ptr,
        Reader__i8__slowpath     => ffi_object::reader::i8,
        Reader__i16__slowpath    => ffi_object::reader::i16,
        Reader__i32__slowpath    => ffi_object::reader::i32,
        Reader__i64__slowpath    => ffi_object::reader::i64,
        Reader__u64__slowpath    => ffi_object::reader::u64,
        Reader__intptr__slowpath => ffi_object::reader::intptr,
        Reader__f32__slowpath    => ffi_object::reader::f32,
        Reader__f64__slowpath    => ffi_object::reader::f64,
    }

    // `FFI.ptr` slowpath — body returns bare `JSValue` (errors are values, not
    // exceptions), so no `to_js_host_call` mapping.
    #[unsafe(no_mangle)]
    #[bun_jsc::host_call]
    fn FFI__ptr__slowpath(
        global: *mut JSGlobalObject,
        this_value: JSValue,
        arguments_ptr: *const JSValue,
        arguments_len: usize,
    ) -> JSValue {
        // SAFETY: see `dom_call_slowpath!` above.
        let (global, arguments) = unsafe {
            (
                &*global,
                core::slice::from_raw_parts(arguments_ptr, arguments_len),
            )
        };
        ffi_object::ptr(global, this_value, arguments)
    }
}

/// Why a library was not loaded.
#[derive(Debug, PartialEq, thiserror::Error)]
pub(crate) enum OpenError {
    #[error("File name too long")]
    NameTooLong,
    #[cfg(windows)]
    #[error("error code {0}")]
    Win32(u32),
    /// What `dlerror()` said.
    #[cfg(not(windows))]
    #[error("{}", bstr::BStr::new(.0))]
    Loader(Box<[u8]>),
    #[cfg(not(windows))]
    #[error("unknown error")]
    Unknown,
}

impl OpenError {
    /// Right after the `DynLib::open` that failed with `errno`.
    pub(crate) fn last(errno: bun_sys::E) -> Self {
        if errno == bun_sys::E::ENAMETOOLONG {
            return Self::NameTooLong;
        }
        #[cfg(windows)]
        {
            Self::Win32(bun_sys::windows::GetLastError() as u32)
        }
        #[cfg(not(windows))]
        {
            // SAFETY: dlerror is safe to call from any thread
            let text = unsafe { libc::dlerror() };
            if text.is_null() {
                return Self::Unknown;
            }
            // SAFETY: the text ends with NUL and lives until the next call into the loader.
            Self::Loader(unsafe { bun_core::ffi::cstr(text) }.to_bytes().into())
        }
    }
}

pub(crate) use ffi_body::FFI;

// The full `CompileC`/`Source`/`SymbolsMap`/`StringArray`/`CompilerRT` port
// lives in `ffi_body`; the draft duplicates that used to sit here were unused
// and have been removed.

// ═════════════════════════════════════════════════════════════════════════════
// ABIType — single source of truth lives in abi_type.rs
// ═════════════════════════════════════════════════════════════════════════════
mod abi_type;
