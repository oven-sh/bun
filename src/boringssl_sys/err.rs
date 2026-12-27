//! The error queue of the current thread.

use core::ffi::{c_char, c_int, c_uint};
use core::marker::PhantomData;

use bun_core::CStrRef;

use crate::ERR_clear_error;

pub const ERR_LIB_BN: c_int = 3;
pub const ERR_LIB_DH: c_int = 5;
pub const ERR_LIB_EVP: c_int = 6;
pub const ERR_LIB_PEM: c_int = 9;

pub const BN_R_BITS_TOO_SMALL: c_int = 103;
pub const DH_R_BAD_GENERATOR: c_int = 100;
pub const EVP_R_UNSUPPORTED_ALGORITHM: c_int = 128;
pub const EVP_R_NOT_XOF_OR_INVALID_LENGTH: c_int = 135;
pub const PEM_R_BAD_PASSWORD_READ: c_int = 104;
pub const PEM_R_NO_START_LINE: c_int = 110;

unsafe extern "C" {
    pub safe fn ERR_peek_error() -> u32;
    pub safe fn ERR_lib_symbol_name(packed_error: u32) -> Option<CStrRef<'static>>;
    /// SAFETY: for `ERR_LIB_SYS` this is `strerror`'s string, so `'a` ends before the next `strerror`.
    pub fn ERR_reason_error_string<'a>(packed_error: u32) -> CStrRef<'a>;
    fn ERR_error_string_n(packed_error: u32, buf: *mut c_char, len: usize) -> *mut c_char;
    safe fn ERR_set_mark() -> c_int;
    safe fn ERR_pop_to_mark() -> c_int;
    fn ERR_put_error(
        library: c_int,
        unused: c_int,
        reason: c_int,
        file: *const c_char,
        line: c_uint,
    );
}

pub const fn ERR_PACK(library: c_int, reason: c_int) -> u32 {
    (library as u32 & 0xff) << 24 | (reason as u32 & 0xfff)
}

pub fn put_error(library: c_int, reason: c_int) {
    // SAFETY: the queue keeps the pointer, which is to a static string.
    unsafe { ERR_put_error(library, 0, reason, c"".as_ptr(), 0) }
}

/// Formats `packed_error` into `buf` via `ERR_error_string_n`, cut short to fit.
pub fn error_string(packed_error: u32, buf: &mut [u8]) -> &[u8] {
    // SAFETY: BoringSSL writes at most `buf.len()` bytes.
    unsafe { ERR_error_string_n(packed_error, buf.as_mut_ptr().cast(), buf.len()) };
    bun_core::slice_to_nul(buf)
}

/// `ERR_reason_error_string`
pub fn reason_error_string(packed_error: u32) -> Vec<u8> {
    // SAFETY: it is copied at once.
    let reason = unsafe { ERR_reason_error_string(packed_error) };
    reason.to_cstr().to_bytes().to_vec()
}

#[inline]
pub fn clear_error_if_any() {
    // `ERR_clear_error` visits every slot.
    if ERR_peek_error() != 0 {
        ERR_clear_error();
    }
}

/// Clears the queue on creation and on drop.
#[must_use]
pub struct ClearErrorOnReturn(PhantomData<*const ()>);

impl ClearErrorOnReturn {
    pub fn new() -> Self {
        clear_error_if_any();
        Self(PhantomData)
    }
}

impl Drop for ClearErrorOnReturn {
    fn drop(&mut self) {
        clear_error_if_any();
    }
}

/// Pops the errors added since, or all of them if a nested guard consumed the mark.
#[must_use]
pub struct MarkPopErrorOnReturn(PhantomData<*const ()>);

impl MarkPopErrorOnReturn {
    pub fn new() -> Self {
        ERR_set_mark();
        Self(PhantomData)
    }
}

impl Drop for MarkPopErrorOnReturn {
    fn drop(&mut self) {
        ERR_pop_to_mark();
    }
}
