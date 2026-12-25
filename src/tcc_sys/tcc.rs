use core::cell::Cell;
use core::ffi::{c_char, c_int, c_void};
use core::marker::PhantomData;
use core::ptr::NonNull;

use bun_core::{CStrRef, ZStr};
use bun_ptr::CellExt as _;

pub use State as TCCState;

type TCCErrorFunc = extern "C" fn(messages: &ErrorMessages, msg: CStrRef<'_>);

// `libtcc.a` is only built where `cfg.tinycc` is true (`scripts/build/config.ts`):
// not Android, not FreeBSD (the vendored fork doesn't support those targets).
// On those platforms these `extern "C"` decls would be undefined at link:
// `bun_runtime::ffi::ffi_body::{Source::add,
// CompileC::compile}` are reachable from `extern "C"` JS bindings and the
// monomorphized refs land in the link regardless of any
// `if !ENABLE_TINYCC { return }` runtime guard. Swap the `extern` block for
// stub *definitions* on those targets so the link resolves; the gated Rust
// callers never reach them at runtime (they early-return with "not available
// in this build"), and the `unreachable!()` makes any future gate regression
// loud rather than silently UB.
//
// Keep this predicate in sync with `cfg.tinycc` in `scripts/build/config.ts`
// and `ENABLE_TINYCC` in `scripts/build/buildOptionsRs.ts`.
macro_rules! tcc_externs {
    ($($(#[$attr:meta])* fn $name:ident($($arg:ident: $ty:ty),* $(,)?) $(-> $ret:ty)?;)*) => {
        mod raw {
            use super::*;

            #[cfg(not(any(target_os = "android", target_os = "freebsd")))]
            unsafe extern "C" {
                $($(#[$attr])* pub(super) fn $name($($arg: $ty),*) $(-> $ret)?;)*
            }
            $(
                #[cfg(any(target_os = "android", target_os = "freebsd"))]
                #[allow(unused_variables, clippy::missing_safety_doc)]
                pub(super) unsafe extern "C" fn $name($($arg: $ty),*) $(-> $ret)? {
                    unreachable!(concat!(
                        stringify!($name),
                        " called but TinyCC is disabled on this target — keep the ",
                        "ENABLE_TINYCC early-returns in bun_runtime::ffi in sync with this stub"
                    ));
                }
            )*
        }
        $(
            unsafe fn $name($($arg: $ty),*) $(-> $ret)? {
                let _lock = LIBTCC_LOCK.lock();
                // SAFETY: same contract as the libtcc function; the caller upholds it.
                unsafe { raw::$name($($arg),*) }
            }
        )*
    };
}

/// The only lock around TinyCC's process globals: its own are compiled out
/// (`CONFIG_TCC_SEMLOCK=0`, scripts/build/deps/tinycc.ts). Held across the
/// error callback, which must not call into libtcc.
static LIBTCC_LOCK: bun_core::Mutex<()> = bun_core::Mutex::new(());

tcc_externs! {
    fn tcc_new() -> Option<OwnedState>;
    fn tcc_delete(s: *mut TCCState);
    #[expect(improper_ctypes, reason = "C only passes `error_opaque` back to `error_func`")]
    fn tcc_set_error_func(s: &TCCState, error_opaque: &ErrorMessages, error_func: TCCErrorFunc);
    // NOTE: tcc_get_error_func / tcc_get_error_opaque were removed from the libtcc public API
    // (not present in vendor/tinycc/libtcc.h). Do not declare them here —
    // referencing them would fail to link.
    fn tcc_set_options(s: &TCCState, str_: *const c_char) -> c_int;
    fn tcc_add_sysinclude_path(s: &TCCState, pathname: *const c_char) -> c_int;
    fn tcc_define_symbol(s: &TCCState, sym: *const c_char, value: *const c_char);
    fn tcc_add_file(s: &TCCState, filename: *const c_char) -> c_int;
    fn tcc_compile_string(s: &TCCState, buf: *const c_char) -> c_int;
    fn tcc_set_output_type(s: &TCCState, output_type: c_int) -> c_int;
    fn tcc_add_library_path(s: &TCCState, pathname: *const c_char) -> c_int;
    fn tcc_add_library(s: &TCCState, libraryname: *const c_char) -> c_int;
    fn tcc_add_symbol(s: &TCCState, name: *const c_char, val: *const c_void) -> c_int;
    fn tcc_relocate(s1: &TCCState) -> c_int;
    fn tcc_get_symbol(s: &TCCState, name: *const c_char) -> *mut c_void;
}

const TCC_OUTPUT_MEMORY: c_int = 1;
const TCC_OUTPUT_EXE: c_int = 2;
// NOTE: vendor/tinycc/libtcc.h defines OBJ=3, DLL=4 (Bun's fork swapped vs upstream);
// match libtcc.h here.
const TCC_OUTPUT_OBJ: c_int = 3;
const TCC_OUTPUT_DLL: c_int = 4;
const TCC_OUTPUT_PREPROCESS: c_int = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, strum::IntoStaticStr)]
pub enum Error {
    #[error("InvalidOptions")]
    InvalidOptions,
    #[error("InvalidIncludePath")]
    InvalidIncludePath,
    #[error("CompileError")]
    CompileError,
    // output
    #[error("InvalidOutputType")]
    InvalidOutputType,
    #[error("SyntaxError")]
    SyntaxError,
    #[error("InvalidLibraryPath")]
    InvalidLibraryPath,
    #[error("InvalidSymbol")]
    InvalidSymbol,
    #[error("ExecError")]
    ExecError,
    /// Could not get a symbol for some reason
    #[error("RelocationError")]
    RelocationError,
    // Returned by `output_file`.
    #[error("OutputError")]
    OutputError,
    #[error(transparent)]
    Alloc(#[from] bun_alloc::AllocError),
}

#[repr(i32)] // c_int == i32 on all Bun targets
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum OutputFormat {
    /// Output will be run in memory
    #[default]
    Memory = TCC_OUTPUT_MEMORY as _,
    /// Executable file
    Exe = TCC_OUTPUT_EXE as _,
    /// Dynamic library
    Dll = TCC_OUTPUT_DLL as _,
    /// Object file
    Obj = TCC_OUTPUT_OBJ as _,
    /// Only preprocess
    Preprocess = TCC_OUTPUT_PREPROCESS as _,
}

bun_opaque::opaque_handle! {
    /// Opaque TinyCC compilation state, owned by a [`CompilationContext`], then by [`CompiledCode`].
    pub struct State;
}

/// The errors and warnings of a [`CompilationContext`], oldest first.
pub type ErrorMessages = Cell<Vec<Box<[u8]>>>;

extern "C" fn on_tcc_error(messages: &ErrorMessages, msg: CStrRef<'_>) {
    let msg = msg.to_cstr().to_bytes();
    // TinyCC sometimes puts garbage in front of the message.
    let start = msg.iter().position(u8::is_ascii_graphic);
    messages.with_taken(|messages| messages.push(msg[start.unwrap_or(msg.len())..].into()));
}

pub struct Config<'a> {
    pub options: Option<&'a ZStr>,
    pub output_type: OutputFormat,
}

bun_opaque::owned_handle! {
    OwnedState(State) => tcc_delete;
}

/// Owns the [`State`] that holds the relocated code.
pub struct CompiledCode(OwnedState);

impl CompiledCode {
    /// Keeps the compiled code mapped for the life of the process.
    pub fn leak(self) {
        let _ = core::mem::ManuallyDrop::new(self.0);
    }
}

/// Reports to the `ErrorMessages` it borrows.
pub struct CompilationContext<'a> {
    state: OwnedState,
    _marker: PhantomData<&'a ErrorMessages>,
}

impl core::ops::Deref for CompilationContext<'_> {
    type Target = State;
    fn deref(&self) -> &State {
        &self.state
    }
}

impl<'a> CompilationContext<'a> {
    pub fn into_compiled_code(self) -> CompiledCode {
        CompiledCode(self.state)
    }

    /// Create and initialize a new TCC compilation context
    pub fn init<const VALIDATE_OPTIONS: bool>(
        config: &Config<'_>,
        messages: &'a ErrorMessages,
    ) -> Result<Self, Error> {
        // SAFETY: tcc_new has no preconditions.
        let state = unsafe { tcc_new() }.ok_or(bun_alloc::AllocError)?;

        // setOutputType has side effects that are conditional on existing
        // options, so this must be called after setOptions
        if !VALIDATE_OPTIONS {
            if let Some(options) = config.options {
                match state.set_options(options) {
                    Ok(()) => {}
                    Err(_) => {
                        if cfg!(debug_assertions) {
                            panic!("Failed to set options");
                        }
                    }
                }
            }
        }

        // register error handler first so that other methods can stick error
        // data in `messages`
        // SAFETY: only `init` and `Self`, which borrow `messages`, call what can report. `tcc_delete` reports nothing.
        unsafe { tcc_set_error_func(&state, messages, on_tcc_error) };

        if VALIDATE_OPTIONS {
            if let Some(options) = config.options {
                state.set_options(options)?;
            }
        }

        state.set_output_type(config.output_type)?;

        Ok(Self {
            state,
            _marker: PhantomData,
        })
    }
}

impl State {
    // NOTE: get_error_func / get_error_opaque wrappers removed — the underlying
    // tcc_get_error_func / tcc_get_error_opaque symbols were dropped from the vendored
    // libtcc.h and would fail to link if referenced.

    /// Set options as from command line (multiple supported)
    pub(crate) fn set_options(&self, str_: &ZStr) -> Result<(), Error> {
        // SAFETY: self is a valid *mut TCCState; str_ is NUL-terminated.
        if unsafe { tcc_set_options(self, str_.as_ptr()) } != 0 {
            return Err(Error::InvalidOptions);
        }
        Ok(())
    }

    // ======================== Preprocessor ========================

    /// Add in system include path
    pub fn add_sys_include_path(&self, pathname: &ZStr) -> Result<(), Error> {
        // SAFETY: self is a valid *mut TCCState; pathname is NUL-terminated.
        if unsafe { tcc_add_sysinclude_path(self, pathname.as_ptr()) } != 0 {
            return Err(Error::InvalidIncludePath);
        }
        Ok(())
    }

    /// Define preprocessor symbol 'sym'. value can be NULL, sym can be "sym=val"
    ///
    /// ```c
    /// #define sym value
    /// ```
    pub fn define_symbol(&self, sym: &ZStr, value: &ZStr) {
        // SAFETY: self is a valid *mut TCCState; sym/value are NUL-terminated.
        unsafe { tcc_define_symbol(self, sym.as_ptr(), value.as_ptr()) }
    }

    /// Define multiple preprocessor symbols with integer values.
    ///
    /// ## Example
    /// ```ignore
    /// state.define_symbols(&[(zstr!("foo"), 1), (zstr!("baz"), 42)]);
    /// ```
    pub fn define_symbols(&self, symbols: &[(&ZStr, i64)]) {
        let mut buf = [0u8; "-9223372036854775808\0".len()];
        for &(name, value) in symbols {
            let len = bun_core::fmt::print_int(&mut buf, value);
            self.define_symbol(name, ZStr::nul_terminate(&mut buf, len));
        }
    }

    // ======================== Compiling ========================

    /// Add a file (C file, dll, object, library, ld script).
    ///
    /// ## Errors
    /// - File not found
    /// - Syntax/formatting error
    pub fn add_file(&self, filename: &ZStr) -> Result<(), Error> {
        // SAFETY: self is a valid *mut TCCState; filename is NUL-terminated.
        if unsafe { tcc_add_file(self, filename.as_ptr()) } != 0 {
            return Err(Error::CompileError);
        }
        Ok(())
    }

    /// Compile a string containing a C source.
    pub fn compile_string(&self, buf: &ZStr) -> Result<(), Error> {
        // SAFETY: self is a valid *mut TCCState; buf is NUL-terminated.
        if unsafe { tcc_compile_string(self, buf.as_ptr()) } != 0 {
            return Err(Error::CompileError);
        }
        Ok(())
    }

    // ======================== Linking Commands ========================

    /// Set output type. MUST BE CALLED before any compilation
    pub(crate) fn set_output_type(&self, output_type: OutputFormat) -> Result<(), Error> {
        // SAFETY: self is a valid *mut TCCState.
        if unsafe { tcc_set_output_type(self, output_type as c_int) } == -1 {
            return Err(Error::InvalidOutputType);
        }
        Ok(())
    }

    /// Add a library. Equivalent to `-Lpath` option
    pub fn add_library_path(&self, pathname: &ZStr) -> Result<(), Error> {
        // SAFETY: self is a valid *mut TCCState; pathname is NUL-terminated.
        if unsafe { tcc_add_library_path(self, pathname.as_ptr()) } != 0 {
            return Err(Error::InvalidLibraryPath);
        }
        Ok(())
    }

    /// Add a library. The library name is the same as the argument of the `-l` option
    pub fn add_library(&self, libraryname: &ZStr) -> Result<(), Error> {
        // SAFETY: self is a valid *mut TCCState; libraryname is NUL-terminated.
        if unsafe { tcc_add_library(self, libraryname.as_ptr()) } != 0 {
            return Err(Error::InvalidLibraryPath);
        }
        Ok(())
    }

    /// Add a symbol to the compiled program. `val` is stored as the symbol's
    /// address and never dereferenced here; it must remain valid for any JIT'd
    /// code that calls it (same precondition as `add_symbols`).
    #[allow(clippy::not_unsafe_ptr_arg_deref)]
    pub fn add_symbol(&self, name: &ZStr, val: *const c_void) -> Result<(), Error> {
        // SAFETY: self is a valid *mut TCCState; name is NUL-terminated; val is an opaque address.
        if unsafe { tcc_add_symbol(self, name.as_ptr(), val) } != 0 {
            return Err(Error::InvalidSymbol);
        }
        Ok(())
    }

    /// Add multiple symbols to the compiled program.
    ///
    /// ## Example
    /// ```ignore
    /// state.add_symbols(&[
    ///     ("add", add as *const c_void),
    ///     ("sub", sub as *const c_void),
    /// ])?;
    /// ```
    pub fn add_symbols(&self, symbols: &[(&str, *const c_void)]) -> Result<(), Error> {
        // Copy each name into a stack buffer to NUL-terminate it for the C ABI.
        let mut buf = [0u8; 256];
        for &(name, val) in symbols {
            let len = name.len();
            debug_assert!(len < buf.len());
            buf[..len].copy_from_slice(name.as_bytes());
            self.add_symbol(ZStr::nul_terminate(&mut buf, len), val)?;
        }
        Ok(())
    }

    /// Do all relocations (needed before using `get_symbol`)
    /// Memory is allocated and managed internally by TinyCC.
    /// Returns Ok on success, error on failure.
    pub fn relocate(&self) -> Result<(), Error> {
        // SAFETY: self is a valid *mut TCCState.
        let ret = unsafe { tcc_relocate(self) };
        if ret < 0 {
            return Err(Error::RelocationError);
        }
        Ok(())
    }

    /// Return symbol value or NULL if not found
    pub fn get_symbol(&self, name: &ZStr) -> Option<NonNull<c_void>> {
        // SAFETY: self is a valid *mut TCCState; name is NUL-terminated.
        NonNull::new(unsafe { tcc_get_symbol(self, name.as_ptr()) })
    }
}
