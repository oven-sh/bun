//! Consolidated unsafe primitives for uSockets/uWS callback trampolines.
//!
//! Every uWS callback follows the same shape: C hands us a raw handle plus a
//! `*mut c_void` user-data word, and the trampoline must (a) recover the typed
//! owner from the user-data, (b) lift any `(ptr,len)` pairs into slices, then (c) call the safe Rust handler. Before
//! this module each of `Response::on_*`, `h3::Response::on_*`,
//! and `uws_handlers::*Handler` open-coded those
//! steps with three or four `unsafe {}` blocks apiece — ~300 in total.
//!
//! Centralising here means each invariant is documented and audited **once**:
//!
//! * `zst::<H>()`         — conjure a ZST handler value (handlers are
//!   monomorphised zero-sized types, so no runtime data is needed).
//! * `c_slice`            — `(ptr,len) → &[u8]` (empty when len==0 / null).

use core::ptr::NonNull;

/// Conjure a value of a zero-sized handler type.
///
/// Replaces `// SAFETY: H is a ZST → core::mem::zeroed()` repeated at every
/// trampoline site. The ZST invariant is enforced at compile time via the
/// inline `const { assert!() }`, so a non-ZST `H` is a *compile* error at the
/// monomorphisation site — which is what lets this be a *safe* fn (S016).
/// Thin re-export of [`bun_core::ffi::conjure_zst`] kept for the shorter
/// `thunk::zst::<H>()` spelling at the uWS trampoline call sites.
#[inline(always)]
pub(crate) fn zst<H: Copy>() -> H {
    bun_core::ffi::conjure_zst::<H>()
}

/// Lift a C `(ptr,len)` pair into a borrowed slice, mapping `len == 0` (and
/// optionally null `ptr`) to `&[]` so callers needn't special-case it.
///
/// # Safety
/// When `len > 0`, `ptr` must be valid for `len` reads and the bytes must
/// outlive `'a` (uWS guarantees this for the duration of the callback).
#[inline(always)]
pub(crate) unsafe fn c_slice<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if len == 0 || ptr.is_null() {
        &[]
    } else {
        // SAFETY: per caller contract above.
        unsafe { core::slice::from_raw_parts(ptr, len) }
    }
}

// ───────────────────────── safe-surface trampoline ──────────────────────────

/// The ext of a socket that only borrows its owner.
#[repr(transparent)]
pub struct ExtSlot<T>(NonNull<T>);

impl<T> From<&'static T> for ExtSlot<T> {
    fn from(owner: &'static T) -> Self {
        Self(owner.into())
    }
}

impl<T> ExtSlot<T> {
    /// SAFETY: `owner` stays in place until this drops or, once in an ext, until the last event has returned.
    pub unsafe fn new(owner: &T) -> Self {
        Self(owner.into())
    }

    #[inline(always)]
    pub fn owner_ref(&self) -> &T {
        // SAFETY: the contract of `new`.
        unsafe { self.0.as_ref() }
    }
}
